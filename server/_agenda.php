<?php
/**
 * FabEvent — lecture d'un agenda iCalendar (.ics) : bibliothèque (ne s'ouvre pas dans un navigateur),
 * utilisée par agenda.php (« Mes prestations » : événements de l'agenda à trier) et par les tâches planifiées.
 *
 *   fe_agenda_fetch(string $url, bool $anyHost = false): string
 *       Télécharge l'agenda (adresse secrète iCal). https seulement (webcal:// est lu en https://), hôtes autorisés :
 *       calendar.google.com, outlook.office365.com, outlook.live.com, pNN-caldav.icloud.com. Protection SSRF comme
 *       _specs.php : résolution DNS, adresses privées refusées, connexion sur l'IP vérifiée, chaque redirection
 *       revérifiée (3 au plus), 5 Mo et 20 s au plus. Lève une RuntimeException (message en français, SANS l'adresse).
 *
 *   fe_ics_parse(string $ics, ?int $fromTs = null, ?int $toTs = null): array
 *       Événements entre deux instants (timestamps Unix, absents = sans limite), triés par début :
 *       [{uid, title, location, description, start, end, allDay, stamp}] — même résultat que parseIcs() de src/ics.ts.
 *       start / end : « AAAA-MM-JJTHH:MM », heure locale Europe/Brussels ; journée entière : end = dernier jour T23:59.
 *       Récurrences simples (DAILY / WEEKLY avec INTERVAL, COUNT, UNTIL, BYDAY ; MONTHLY / YEARLY sans BYxxx)
 *       étendues dans la fenêtre, uid « uid#AAAA-MM-JJ » ; EXDATE, RECURRENCE-ID ; STATUS:CANCELLED ignoré.
 *       stamp = LAST-MODIFIED (sinon DTSTAMP) . '#' . SEQUENCE . ';tz2'.
 */
if (realpath((string)($_SERVER['SCRIPT_FILENAME'] ?? '')) === realpath(__FILE__)) { http_response_code(404); exit; }
if (!function_exists('fe_public_target')) require_once __DIR__ . '/_specs.php';

const FE_AGENDA_TZ = 'Europe/Brussels';
const FE_AGENDA_MAX = 5 * 1024 * 1024;
const FE_AGENDA_MAX_OCC = 3000;

/** Hôte autorisé pour un agenda (fournisseurs d'adresses iCal secrètes). */
function fe_agenda_host_ok(string $host): bool {
    $h = strtolower($host);
    return in_array($h, ['calendar.google.com', 'outlook.office365.com', 'outlook.live.com'], true)
        || (bool)preg_match('/^p\d{1,3}-caldav\.icloud\.com$/', $h);
}

/**
 * Adresse d'agenda acceptée (https, hôte autorisé, port 443) : l'adresse normalisée, ou null.
 * `$anyHost` : agenda d'une société (outil de planning quelconque) : tout hôte public en https
 * (fe_agenda_fetch vérifie que l'adresse IP est publique à chaque saut).
 */
function fe_agenda_url(string $url, bool $anyHost = false): ?string {
    $url = trim($url);
    if (preg_match('#^webcals?://#i', $url)) $url = preg_replace('#^webcals?://#i', 'https://', $url);
    $p = parse_url($url);
    if (!$p || strtolower($p['scheme'] ?? '') !== 'https' || empty($p['host']) || isset($p['user']) || isset($p['pass'])) return null;
    if (isset($p['port']) && (int)$p['port'] !== 443) return null;
    if (!$anyHost && !fe_agenda_host_ok((string)$p['host'])) return null;
    if (strlen($url) > 2000) return null;
    return $url;
}

function fe_agenda_fetch(string $url, bool $anyHost = false): string {
    $u = fe_agenda_url($url, $anyHost);
    if ($u === null) throw new RuntimeException('Adresse d\'agenda refusée : colle l\'« adresse secrète au format iCal » de Google Agenda (https://calendar.google.com/…).');
    for ($hop = 0; $hop <= 3; $hop++) {
        $t = fe_public_target($u);
        if (!$t) throw new RuntimeException('Agenda injoignable (adresse non publique).');
        $ip = strpos($t['ip'], ':') !== false ? '[' . $t['ip'] . ']' : $t['ip'];
        $ch = curl_init($u);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => false, CURLOPT_TIMEOUT => 20, CURLOPT_CONNECTTIMEOUT => 6,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
            CURLOPT_RESOLVE => [$t['host'] . ':' . $t['port'] . ':' . $ip],
            CURLOPT_USERAGENT => 'FabEvent', CURLOPT_ENCODING => '',
            CURLOPT_HTTPHEADER => ['Accept: text/calendar, text/plain;q=0.9, */*;q=0.5'],
            CURLOPT_NOPROGRESS => false,
            CURLOPT_PROGRESSFUNCTION => function ($c, $dt, $d) { return ($dt > FE_AGENDA_MAX || $d > FE_AGENDA_MAX) ? 1 : 0; },
        ]);
        $body = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $loc = (string)curl_getinfo($ch, CURLINFO_REDIRECT_URL);
        $err = curl_errno($ch);
        curl_close($ch);
        if ($code >= 300 && $code < 400 && $loc !== '') {
            $u = fe_agenda_url($loc, $anyHost);
            if ($u === null) throw new RuntimeException('Agenda : redirection vers une adresse non autorisée.');
            continue;
        }
        if ($err === CURLE_ABORTED_BY_CALLBACK || (is_string($body) && strlen($body) > FE_AGENDA_MAX)) throw new RuntimeException('Agenda trop volumineux (5 Mo au plus).');
        if ($err) throw new RuntimeException('Agenda injoignable pour l\'instant (délai dépassé ou réseau).');
        if ($code === 404 || $code === 401 || $code === 403) throw new RuntimeException('Agenda introuvable (' . $code . ') : l\'adresse secrète a peut-être été réinitialisée dans Google Agenda.');
        if ($code !== 200 || !is_string($body)) throw new RuntimeException('Agenda indisponible pour l\'instant (' . $code . ').');
        if (stripos($body, 'BEGIN:VCALENDAR') === false) throw new RuntimeException('Ce n\'est pas un agenda iCal (.ics).');
        return $body;
    }
    throw new RuntimeException('Agenda : trop de redirections.');
}

/* ---------- lecture ---------- */

/** « DTSTART;TZID="Europe/Brussels":20261212T080000 » → [nom, paramètres, valeur] */
function fe_ics_line(string $line): ?array {
    $n = strlen($line); $inQ = false; $colon = -1;
    for ($i = 0; $i < $n; $i++) {
        $c = $line[$i];
        if ($c === '"') $inQ = !$inQ;
        // « TZID=tzone://Microsoft/Utc » sans guillemets (Outlook) : ce « : » fait partie du paramètre
        elseif ($c === ':' && !$inQ && substr($line, $i + 1, 2) !== '//') { $colon = $i; break; }
    }
    if ($colon < 0) return null;
    $head = substr($line, 0, $colon); $value = substr($line, $colon + 1);
    $parts = []; $cur = ''; $inQ = false;
    for ($i = 0, $m = strlen($head); $i < $m; $i++) {
        $c = $head[$i];
        if ($c === '"') { $inQ = !$inQ; continue; }
        if ($c === ';' && !$inQ) { $parts[] = $cur; $cur = ''; } else $cur .= $c;
    }
    $parts[] = $cur;
    $params = [];
    foreach (array_slice($parts, 1) as $p) { $k = strpos($p, '='); if ($k > 0) $params[strtoupper(substr($p, 0, $k))] = substr($p, $k + 1); }
    return [strtoupper($parts[0]), $params, $value];
}

function fe_ics_unescape(string $v): string {
    return preg_replace_callback('/\\\\([\\\\;,nN])/', fn($m) => ($m[1] === 'n' || $m[1] === 'N') ? "\n" : $m[1], $v);
}

/** fuseaux décrits dans le fichier (VTIMEZONE, TZID en minuscules → IANA) et fuseau par défaut (X-WR-TIMEZONE) */
$GLOBALS['fe_ics_zones'] = [];
$GLOBALS['fe_ics_default'] = FE_AGENDA_TZ;

/** « +0100 » → minutes */
function fe_ics_offset(string $v): ?int {
    return preg_match('/^([+-])(\d{2})(\d{2})/', trim($v), $m) ? ($m[1] === '-' ? -1 : 1) * ((int)$m[2] * 60 + (int)$m[3]) : null;
}

/** Fuseau IANA équivalent d'après les décalages hiver / été (Outlook : « Customized Time Zone », « (UTC+01:00) … »). */
function fe_ics_zone_from_offsets(?int $std, ?int $dst): ?string {
    if ($std === null) return null;
    $known = ['60/120' => 'Europe/Brussels', '0/60' => 'Europe/London', '0/' => 'UTC', '0/0' => 'UTC', '120/180' => 'Europe/Helsinki', '-300/-240' => 'America/New_York', '-480/-420' => 'America/Los_Angeles'];
    $k = $std . '/' . ($dst ?? '');
    if (isset($known[$k])) return $known[$k];
    if (($dst === null || $dst === $std) && $std % 60 === 0) return $std === 0 ? 'UTC' : 'Etc/GMT' . ($std > 0 ? '-' : '+') . abs(intdiv($std, 60));
    return null;
}

/** VTIMEZONE du fichier : TZID (minuscules) → IANA */
function fe_ics_read_zones(array $lines): array {
    $out = []; $in = false; $tzid = null; $part = null; $std = null; $dst = null;
    foreach ($lines as $l) {
        if ($l === 'BEGIN:VTIMEZONE') { $in = true; $tzid = null; $std = $dst = null; continue; }
        if (!$in) continue;
        if ($l === 'END:VTIMEZONE') { $in = false; $z = fe_ics_zone_from_offsets($std, $dst); if ($tzid !== null && $z !== null) $out[strtolower($tzid)] = $z; continue; }
        if ($l === 'BEGIN:STANDARD' || $l === 'BEGIN:DAYLIGHT') { $part = substr($l, 6); continue; }
        if (str_starts_with($l, 'END:')) { $part = null; continue; }
        if (!preg_match('/^([A-Z-]+)(?:;[^:]*)?:(.*)$/', $l, $m)) continue;
        if ($m[1] === 'TZID' && $part === null) $tzid = trim(ltrim(trim($m[2], '"'), '/'));
        if ($m[1] === 'TZOFFSETTO') { $o = fe_ics_offset($m[2]); if ($part === 'DAYLIGHT') $dst = $o; elseif ($part === 'STANDARD' && $std === null) $std = $o; }
    }
    return $out;
}

function fe_ics_zone(?string $tzid): DateTimeZone {
    static $win = ['romance standard time' => 'Europe/Paris', 'w. europe standard time' => 'Europe/Berlin', 'central europe standard time' => 'Europe/Budapest',
        'central european standard time' => 'Europe/Warsaw', 'gmt standard time' => 'Europe/London', 'utc' => 'UTC', 'coordinated universal time' => 'UTC',
        'e. europe standard time' => 'Europe/Bucharest', 'fle standard time' => 'Europe/Helsinki'];
    $def = $GLOBALS['fe_ics_default'] ?? FE_AGENDA_TZ;
    if ($tzid === null || $tzid === '') return new DateTimeZone($def);
    $z = trim(ltrim(trim($tzid, '"'), '/'));
    if (isset($win[strtolower($z)])) return new DateTimeZone($win[strtolower($z)]);
    if (preg_match('/^(utc|gmt|z)$/i', $z) || preg_match('~^tzone://microsoft/utc$~i', $z)) return new DateTimeZone('UTC');
    // seulement les fuseaux IANA (pas d'abréviation ambiguë comme « CET » acceptée par PHP)
    if (in_array($z, DateTimeZone::listIdentifiers(), true)) return new DateTimeZone($z);
    $file = $GLOBALS['fe_ics_zones'][strtolower($z)] ?? null;
    if ($file !== null) return new DateTimeZone($file);
    // « (UTC+01:00) Bruxelles, Copenhague, Madrid, Paris »
    if (preg_match('/\(UTC([+-])(\d{2}):(\d{2})\)/i', $z, $m)) {
        $o = ($m[1] === '-' ? -1 : 1) * ((int)$m[2] * 60 + (int)$m[3]);
        $eu = preg_match('/brux|brus|paris|amsterdam|berlin|madrid|rome|copenh|stockholm|vienn|prague|warsaw|varsovie/i', $z);
        $iana = fe_ics_zone_from_offsets($o, $eu ? $o + 60 : null);
        return new DateTimeZone($iana ?? $def);
    }
    if (preg_match('/^\(UTC\)/i', $z)) return new DateTimeZone(preg_match('/dublin|lisbon|lisbonne|london|londres|edinburgh/i', $z) ? 'Europe/London' : 'UTC');
    return new DateTimeZone($def);
}

/** valeur de date ICS → ['date' => bool, 'dt' => DateTimeImmutable (heure murale dans son fuseau)] ou null */
function fe_ics_time(string $value, array $params): ?array {
    if (!preg_match('/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/', trim($value), $m)) return null;
    $date = empty($m[4]) || ($params['VALUE'] ?? '') === 'DATE';
    $zone = $date ? new DateTimeZone(FE_AGENDA_TZ) : (!empty($m[7]) ? new DateTimeZone('UTC') : fe_ics_zone($params['TZID'] ?? null));
    $dt = (new DateTimeImmutable('now', $zone))->setDate((int)$m[1], (int)$m[2], (int)$m[3])->setTime($date ? 0 : (int)$m[4], $date ? 0 : (int)$m[5], 0);
    return ['date' => $date, 'dt' => $dt];
}
/** date locale de Bruxelles d'une valeur (clé des occurrences, EXDATE, RECURRENCE-ID) */
function fe_ics_key(array $t): string {
    return $t['date'] ? $t['dt']->format('Y-m-d') : $t['dt']->setTimezone(new DateTimeZone(FE_AGENDA_TZ))->format('Y-m-d');
}
function fe_ics_duration(string $v): ?int {
    if (!preg_match('/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/', trim($v), $m)) return null;
    $s = (((int)($m[2] ?? 0)) * 7 + (int)($m[3] ?? 0)) * 86400 + (int)($m[4] ?? 0) * 3600 + (int)($m[5] ?? 0) * 60 + (int)($m[6] ?? 0);
    return ($m[1] ?? '') === '-' ? -$s : $s;
}

/** VEVENT du fichier (VALARM et autres composants imbriqués ignorés) */
function fe_ics_raw(string $ics): array {
    $ics = preg_replace('/\r\n|\r/', "\n", $ics);
    $ics = preg_replace('/\n[ \t]/', '', $ics);
    $out = []; $ev = null; $sub = 0;
    foreach (explode("\n", $ics) as $line) {
        if ($line === '') continue;
        $p = fe_ics_line($line);
        if (!$p) continue;
        [$name, $params, $value] = $p;
        if ($name === 'BEGIN') {
            if (strtoupper($value) === 'VEVENT' && $ev === null) $ev = ['uid' => '', 'title' => '', 'location' => '', 'description' => '', 'status' => '', 'exdates' => [], 'lm' => '', 'ds' => '', 'seq' => ''];
            elseif ($ev !== null) $sub++;
            continue;
        }
        if ($name === 'END') {
            if ($ev === null) continue;
            if ($sub > 0) { $sub--; continue; }
            if (strtoupper($value) === 'VEVENT') {
                // « ;tz2 » : lecture des fuseaux corrigée — les jobs déjà importés sont relus une fois avec la bonne heure
                $ev['stamp'] = ($ev['lm'] !== '' ? $ev['lm'] : $ev['ds']) . '#' . ($ev['seq'] !== '' ? $ev['seq'] : '0') . ';tz2';
                $out[] = $ev;
                $ev = null;
            }
            continue;
        }
        if ($ev === null || $sub > 0) continue;
        switch ($name) {
            case 'UID': $ev['uid'] = trim($value); break;
            case 'SUMMARY': $ev['title'] = trim(fe_ics_unescape($value)); break;
            case 'LOCATION': $ev['location'] = trim(fe_ics_unescape($value)); break;
            case 'DESCRIPTION': $ev['description'] = trim(fe_ics_unescape($value)); break;
            case 'STATUS': $ev['status'] = strtoupper(trim($value)); break;
            case 'DTSTART': if ($t = fe_ics_time($value, $params)) $ev['start'] = $t; break;
            case 'DTEND': if ($t = fe_ics_time($value, $params)) $ev['end'] = $t; break;
            case 'DURATION': $ev['duration'] = fe_ics_duration($value); break;
            case 'RRULE': $ev['rrule'] = trim($value); break;
            case 'EXDATE': foreach (explode(',', $value) as $v) if ($t = fe_ics_time($v, $params)) $ev['exdates'][] = $t; break;
            case 'RECURRENCE-ID': if ($t = fe_ics_time($value, $params)) $ev['rid'] = $t; break;
            case 'LAST-MODIFIED': $ev['lm'] = trim($value); break;
            case 'DTSTAMP': $ev['ds'] = trim($value); break;
            case 'SEQUENCE': $ev['seq'] = trim($value); break;
        }
    }
    return $out;
}

/** Débuts des occurrences d'une récurrence (heure murale dans le fuseau de l'événement), ou null si règle non gérée. */
function fe_ics_expand(array $ev, int $toTs): ?array {
    $start = $ev['start'];
    $r = [];
    foreach (explode(';', $ev['rrule']) as $part) { $k = strpos($part, '='); if ($k > 0) $r[strtoupper(substr($part, 0, $k))] = strtoupper(substr($part, $k + 1)); }
    $freq = $r['FREQ'] ?? '';
    if (!in_array($freq, ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'], true)) return null;
    foreach (['BYSETPOS', 'BYMONTHDAY', 'BYYEARDAY', 'BYWEEKNO', 'BYHOUR', 'BYMINUTE', 'BYSECOND', 'BYMONTH'] as $k) if (!empty($r[$k])) return null;
    if (!empty($r['BYDAY']) && ($freq === 'MONTHLY' || $freq === 'YEARLY')) return null;
    $interval = max(1, (int)($r['INTERVAL'] ?? 1));
    $count = isset($r['COUNT']) ? max(0, (int)$r['COUNT']) : PHP_INT_MAX;
    $days = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
    $byDay = null;
    if (!empty($r['BYDAY'])) {
        $byDay = [];
        foreach (explode(',', $r['BYDAY']) as $d) { $i = array_search(preg_replace('/^[+-]?\d+/', '', $d), $days, true); if ($i === false) return null; $byDay[] = $i; }
        sort($byDay);
    }
    $untilTs = PHP_INT_MAX;
    if (!empty($r['UNTIL']) && ($u = fe_ics_time($r['UNTIL'], []))) {
        $zone = $start['dt']->getTimezone();
        $untilTs = $u['date'] ? (new DateTimeImmutable($u['dt']->format('Y-m-d') . ' 23:59', $zone))->getTimestamp()
            : (str_ends_with($r['UNTIL'], 'Z') ? $u['dt']->getTimestamp() : (new DateTimeImmutable($u['dt']->format('Y-m-d H:i'), $zone))->getTimestamp());
    }
    $w0 = $start['dt'];
    $wd0 = (int)$w0->format('N') - 1;
    $out = []; $n = 0;
    $push = function (DateTimeImmutable $w) use (&$out, &$n, $count, $untilTs, $toTs, $start) {
        $ts = $w->getTimestamp();
        if ($ts > $untilTs || $ts > $toTs || $n >= $count || $n >= FE_AGENDA_MAX_OCC) return false;
        $n++;
        $t = ['date' => $start['date'], 'dt' => $w];
        $out[] = ['start' => $t, 'key' => fe_ics_key($t)];
        return true;
    };
    // date + n jours en gardant l'heure murale (changement d'heure compris)
    $add = fn(DateTimeImmutable $w, int $d) => $w0->setDate((int)$w0->format('Y'), (int)$w0->format('m'), (int)$w0->format('d') + $d)->setTime((int)$w0->format('H'), (int)$w0->format('i'));
    if ($freq === 'DAILY') {
        for ($k = 0; $k < FE_AGENDA_MAX_OCC * 7; $k++) {
            $w = $add($w0, $k * $interval);
            if ($byDay !== null && !in_array((int)$w->format('N') - 1, $byDay, true)) continue;
            if (!$push($w)) break;
        }
    } elseif ($freq === 'WEEKLY') {
        $list = $byDay ?? [$wd0];
        for ($k = 0; $k < FE_AGENDA_MAX_OCC; $k++) {
            foreach ($list as $d) {
                $off = $k * 7 * $interval + $d - $wd0;
                if ($off < 0) continue;
                if (!$push($add($w0, $off))) break 2;
            }
        }
    } else {
        $y0 = (int)$w0->format('Y'); $m0 = (int)$w0->format('n'); $d0 = (int)$w0->format('j');
        for ($k = 0; $k < FE_AGENDA_MAX_OCC; $k++) {
            $months = $freq === 'MONTHLY' ? $k * $interval : $k * $interval * 12;
            $y = $y0 + intdiv($m0 - 1 + $months, 12); $mo = (($m0 - 1 + $months) % 12) + 1;
            if ($d0 > fe_ics_dim($y, $mo)) continue;   // 31 d'un mois plus court, 29 février : pas d'occurrence
            if (!$push($w0->setDate($y, $mo, $d0)->setTime((int)$w0->format('H'), (int)$w0->format('i')))) break;
        }
    }
    return $out;
}
function fe_ics_dim(int $y, int $m): int { return (int)(new DateTimeImmutable(sprintf('%04d-%02d-01', $y, $m)))->format('t'); }

/** événement (ou occurrence commençant à $start, même durée) → sortie, ou null hors fenêtre */
function fe_ics_finish(array $ev, array $start, string $uid, ?int $from, ?int $to): ?array {
    $bx = new DateTimeZone(FE_AGENDA_TZ);
    $s = $ev['start'];
    $base = ['uid' => $uid, 'title' => $ev['title'], 'location' => $ev['location'], 'description' => $ev['description']];
    if ($start['date']) {
        $days = 1;
        $day = fn(DateTimeImmutable $d) => (int)floor(gmmktime(0, 0, 0, (int)$d->format('n'), (int)$d->format('j'), (int)$d->format('Y')) / 86400);
        if (!empty($ev['end'])) $days = $day($ev['end']['dt']) - $day($s['dt']);
        elseif (isset($ev['duration']) && $ev['duration'] !== null) $days = (int)round($ev['duration'] / 86400);
        $days = max(1, $days);
        $d0 = $start['dt'];
        $a = (new DateTimeImmutable($d0->format('Y-m-d') . ' 00:00', $bx));
        $endTs = $a->modify('+' . $days . ' days')->getTimestamp();
        if (($from !== null && $endTs <= $from) || ($to !== null && $a->getTimestamp() >= $to)) return null;
        return $base + ['start' => $d0->format('Y-m-d') . 'T00:00', 'end' => $a->modify('+' . ($days - 1) . ' days')->format('Y-m-d') . 'T23:59', 'allDay' => true, 'stamp' => $ev['stamp']];
    }
    $a = $start['dt']->getTimestamp();
    if (!empty($ev['end'])) {
        $e = $ev['end']['date'] ? new DateTimeImmutable($ev['end']['dt']->format('Y-m-d') . ' 00:00', $bx) : $ev['end']['dt'];
        $dur = $e->getTimestamp() - $s['dt']->getTimestamp();
    } else $dur = (int)($ev['duration'] ?? 0);
    $endTs = $a + max(0, $dur);
    if (($to !== null && $a >= $to) || ($from !== null && ($endTs > $a ? $endTs <= $from : $a < $from))) return null;
    return $base + [
        'start' => (new DateTimeImmutable('@' . $a))->setTimezone($bx)->format('Y-m-d\TH:i'),
        'end' => (new DateTimeImmutable('@' . $endTs))->setTimezone($bx)->format('Y-m-d\TH:i'),
        'allDay' => false, 'stamp' => $ev['stamp'],
    ];
}

function fe_ics_parse(string $ics, ?int $fromTs = null, ?int $toTs = null): array {
    // fuseaux du fichier, avant de lire les dates des événements
    $lines = explode("\n", preg_replace('/\n[ \t]/', '', preg_replace('/\r\n|\r/', "\n", $ics)));
    $GLOBALS['fe_ics_zones'] = fe_ics_read_zones($lines);
    $GLOBALS['fe_ics_default'] = FE_AGENDA_TZ;
    foreach ($lines as $l) if (preg_match('/^X-WR-TIMEZONE(?:;[^:]*)?:(.+)$/', $l, $m)) { $GLOBALS['fe_ics_default'] = fe_ics_zone(trim($m[1]))->getName(); break; }
    $raw = array_values(array_filter(fe_ics_raw($ics), fn($e) => isset($e['start'])));
    $overrides = [];
    foreach ($raw as $e) if (isset($e['rid'])) $overrides[$e['uid']][fe_ics_key($e['rid'])] = $e;
    $out = []; $seen = []; $masters = [];
    $add = function (?array $x) use (&$out, &$seen) { if ($x && !isset($seen[$x['uid']])) { $seen[$x['uid']] = true; $out[] = $x; } };
    foreach ($raw as $e) {
        if (isset($e['rid'])) continue;
        $uid = $e['uid'] !== '' ? $e['uid'] : 'sans-uid-' . $e['start']['dt']->format('Y-m-d') . '-' . $e['title'];
        $masters[$e['uid']] = true;
        if ($e['status'] === 'CANCELLED') continue;
        $occ = !empty($e['rrule']) ? fe_ics_expand($e, $toTs ?? time() + 2 * 365 * 86400) : null;
        if ($occ === null) { $add(fe_ics_finish($e, $e['start'], $uid, $fromTs, $toTs)); continue; }
        $ex = [];
        foreach ($e['exdates'] as $x) $ex[fe_ics_key($x)] = true;
        foreach ($occ as $o) {
            if (isset($ex[$o['key']])) continue;
            $id = $uid . '#' . $o['key'];
            $mod = $overrides[$e['uid']][$o['key']] ?? null;
            if ($mod) { if ($mod['status'] !== 'CANCELLED') $add(fe_ics_finish($mod, $mod['start'], $id, $fromTs, $toTs)); continue; }
            $add(fe_ics_finish($e, $o['start'], $id, $fromTs, $toTs));
        }
    }
    // occurrence modifiée sans son événement principal dans le fichier
    foreach ($raw as $e) {
        if (!isset($e['rid']) || isset($masters[$e['uid']]) || $e['status'] === 'CANCELLED') continue;
        $add(fe_ics_finish($e, $e['start'], $e['uid'] . '#' . fe_ics_key($e['rid']), $fromTs, $toTs));
    }
    usort($out, fn($a, $b) => strcmp($a['start'], $b['start']) ?: strcmp($a['uid'], $b['uid']));
    return $out;
}
