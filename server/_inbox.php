<?php
/**
 * FabEvent — mails reçus : lecture de la boîte dédiée (IMAP), analyse et rangement dans le bon projet.
 * Bibliothèque utilisée par inbox.php (ne s'ouvre pas dans un navigateur).
 *
 * Principe : tu mets l'adresse de la boîte (ex. projets@fabri.live) en Cc d'un mail, tu lui transfères un mail,
 * ou tu lui écris directement. Le mail devient une note dans le projet correspondant (table « mails », synchronisée),
 * ses pièces jointes vont dans les fichiers du projet.
 *
 * Projet trouvé, dans l'ordre :
 *   1. son numéro dans le sujet (ex. « 2026-014 »), ou dans l'adresse (projets+2026-014@fabri.live), ou dans le texte ;
 *   2. le client : une adresse du mail (expéditeur, destinataires, ou dans le mail transféré) est celle d'un contact
 *      (ou d'un de ses interlocuteurs) → son projet dont le nom est dans le sujet, sinon son projet en cours ou à venir
 *      le plus proche, sinon son projet le plus récent ;
 *   3. sinon le mail reste « à classer » (page Emails) : tu choisis le projet en un clic.
 * Sécurité : seuls les mails envoyés par un compte FabEvent de la base ou par un contact connu sont repris ;
 * les autres (spam…) sont ignorés.
 */

if (!defined('FE_INBOX_MAX')) define('FE_INBOX_MAX', 20);          // mails traités par passage
const FE_INBOX_MSG_MAX = 15 * 1024 * 1024;                          // taille lue d'un mail
const FE_INBOX_FILE_MAX = 10 * 1024 * 1024;                         // pièce jointe gardée au plus
const FE_INBOX_TEXT_MAX = 30000;                                    // caractères de texte gardés

/** Réglages de la boîte : clé 'inbox' de mail-config.php (null si absente ou incomplète). */
function inbox_cfg(): ?array {
    $f = getenv('FABEVENT_MAIL_CONFIG') ?: __DIR__ . '/mail-config.php';
    $c = is_file($f) ? (require $f) : [];
    $i = is_array($c) && is_array($c['inbox'] ?? null) ? $c['inbox'] : null;
    if (!$i) return null;
    // dossier de .eml à la place d'IMAP (tests)
    if (!empty($i['dir'])) return $i + ['address' => (string)($i['address'] ?? '')];
    if (empty($i['host']) || empty($i['user']) || !isset($i['pass'])) return null;
    $i['address'] = strtolower((string)($i['address'] ?? $i['user']));
    return $i;
}

/* ---------------------------------------------------------------- IMAP minimal (sans extension PHP) */

final class FeImap {
    /** @var resource */
    private $fp;
    private int $n = 0;

    public function __construct(array $c) {
        $host = (string)$c['host'];
        $port = (int)($c['port'] ?? 993);
        $secure = (string)($c['secure'] ?? ($port === 993 ? 'ssl' : 'tls'));
        $ctx = stream_context_create(['ssl' => ['peer_name' => $host, 'SNI_enabled' => true] + (!empty($c['insecure']) ? ['verify_peer' => false, 'verify_peer_name' => false] : [])]);
        // 'none' : sans chiffrement (tests sur la machine elle-même uniquement)
        if ($secure === 'none' && !in_array($host, ['127.0.0.1', 'localhost'], true)) $secure = 'tls';
        $fp = @stream_socket_client(($secure === 'ssl' ? 'ssl://' : 'tcp://') . "$host:$port", $errno, $err, 20, STREAM_CLIENT_CONNECT, $ctx);
        if (!$fp) throw new RuntimeException("connexion IMAP impossible ($host:$port) : $err");
        stream_set_timeout($fp, 30);
        $this->fp = $fp;
        $this->line();   // salutation
        if ($secure === 'tls') {
            $this->cmd('STARTTLS');
            if (!stream_socket_enable_crypto($fp, true, STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT | STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT)) throw new RuntimeException('STARTTLS refusé');
        }
        $q = fn(string $s) => '"' . addcslashes($s, "\"\\") . '"';
        $this->cmd('LOGIN ' . $q((string)$c['user']) . ' ' . $q((string)$c['pass']), 'identifiants IMAP refusés');
        $this->cmd('SELECT ' . $q((string)($c['folder'] ?? 'INBOX')));
    }

    private function line(): string {
        $l = fgets($this->fp, 65536);
        if ($l === false) throw new RuntimeException('IMAP : connexion coupée');
        return $l;
    }

    /** Envoie une commande ; renvoie les réponses non étiquetées (littéraux {n} inclus dans la ligne). */
    public function cmd(string $c, string $fail = ''): array {
        $tag = 'F' . (++$this->n);
        fwrite($this->fp, "$tag $c\r\n");
        $out = [];
        $cur = '';
        while (true) {
            $l = $this->line();
            // littéral : {n} en fin de ligne, suivi de n octets
            while (preg_match('/\{(\d+)\}\r?\n$/', $l, $m)) {
                $want = (int)$m[1];
                $data = '';
                while (strlen($data) < $want) {
                    $chunk = fread($this->fp, min(65536, $want - strlen($data)));
                    if ($chunk === false || $chunk === '') throw new RuntimeException('IMAP : littéral incomplet');
                    $data .= $chunk;
                }
                $cur .= $l . $data;
                $l = $this->line();
            }
            $cur .= $l;
            if (strncmp($cur, "$tag ", strlen($tag) + 1) === 0) {
                if (!preg_match('/^' . $tag . ' OK/i', $cur)) throw new RuntimeException($fail ?: 'IMAP : ' . trim(substr($cur, strlen($tag) + 1)));
                return $out;
            }
            $out[] = $cur;
            $cur = '';
        }
    }

    /** UID des mails non lus (les plus anciens d'abord). */
    public function unseen(): array {
        $uids = [];
        foreach ($this->cmd('UID SEARCH UNSEEN') as $r) if (preg_match('/^\* SEARCH ?(.*)$/i', trim($r), $m)) foreach (preg_split('/\s+/', trim($m[1])) as $u) if (ctype_digit($u)) $uids[] = (int)$u;
        sort($uids);
        return $uids;
    }

    /** Mail brut (sans le marquer lu). */
    public function fetch(int $uid): string {
        foreach ($this->cmd("UID FETCH $uid (BODY.PEEK[]<0." . FE_INBOX_MSG_MAX . '>)') as $r) {
            if (preg_match('/\{(\d+)\}\r?\n/', $r, $m, PREG_OFFSET_CAPTURE)) return substr($r, $m[0][1] + strlen($m[0][0]), (int)$m[1][0]);
        }
        return '';
    }

    public function seen(int $uid): void { $this->cmd("UID STORE $uid +FLAGS.SILENT (\\Seen)"); }

    public function close(): void { try { $this->cmd('LOGOUT'); } catch (Throwable $e) { /* déjà fermée */ } @fclose($this->fp); }
}

/* ---------------------------------------------------------------- analyse d'un mail (MIME) */

function inbox_utf8(string $s, string $charset): string {
    $cs = strtolower(trim($charset, " \"'")) ?: 'utf-8';
    if ($cs === 'utf-8' || $cs === 'us-ascii') return mb_check_encoding($s, 'UTF-8') ? $s : mb_convert_encoding($s, 'UTF-8', 'Windows-1252');
    $r = @iconv($cs, 'UTF-8//IGNORE', $s);
    if ($r === false) $r = @mb_convert_encoding($s, 'UTF-8', $cs);
    return is_string($r) ? $r : mb_convert_encoding($s, 'UTF-8', 'Windows-1252');
}

/** En-tête encodé (=?utf-8?B?…?=, =?iso-8859-1?Q?…?=) → texte. */
function inbox_hdr(string $v): string {
    $v = preg_replace('/\?=\s+=\?/', '?==?', $v);   // mots encodés consécutifs : l'espace entre eux ne compte pas
    return trim(preg_replace_callback('/=\?([^?]+)\?([BQbq])\?([^?]*)\?=/', function ($m) {
        $d = strtoupper($m[2]) === 'B' ? base64_decode($m[3]) : quoted_printable_decode(str_replace('_', ' ', $m[3]));
        return inbox_utf8((string)$d, preg_replace('/\*.*$/', '', $m[1]));
    }, $v));
}

/** Sépare en-têtes et corps ; en-têtes en minuscules → liste de valeurs. */
function inbox_split(string $raw): array {
    $raw = str_replace("\r\n", "\n", $raw);
    $p = strpos($raw, "\n\n");
    $head = $p === false ? $raw : substr($raw, 0, $p);
    $body = $p === false ? '' : substr($raw, $p + 2);
    $h = [];
    foreach (preg_split('/\n(?![ \t])/', $head) as $l) {
        if (!preg_match('/^([!-9;-~]+):\s*(.*)$/s', $l, $m)) continue;
        $h[strtolower($m[1])][] = trim(preg_replace('/\n[ \t]+/', ' ', $m[2]));
    }
    return [$h, $body];
}

/** Paramètre d'un en-tête (charset, boundary, filename, name — RFC 2231 compris). */
function inbox_param(string $v, string $name): string {
    if (preg_match('/(?:^|;)\s*' . $name . '\*=([^\']*)\'[^\']*\'([^;]+)/i', $v, $m)) return inbox_utf8(rawurldecode(trim($m[2], '"')), $m[1] ?: 'utf-8');
    if (preg_match('/(?:^|;)\s*' . $name . '\*0\*?=/i', $v)) {   // découpé en morceaux : name*0=…; name*1=…
        $s = ''; $cs = 'utf-8';
        preg_match_all('/' . $name . '\*(\d+)(\*?)=("([^"]*)"|[^;]*)/i', $v, $mm, PREG_SET_ORDER);
        foreach ($mm as $p) {
            $part = $p[4] !== '' ? $p[4] : trim($p[3], '"');
            if ($p[2] === '*') { if ($p[1] === '0' && preg_match("/^([^']*)'[^']*'(.*)$/", $part, $q)) { $cs = $q[1] ?: 'utf-8'; $part = $q[2]; } $part = rawurldecode($part); }
            $s .= $part;
        }
        return inbox_utf8($s, $cs);
    }
    if (preg_match('/(?:^|;)\s*' . $name . '=(?:"([^"]*)"|([^;\s]+))/i', $v, $m)) return inbox_hdr(($m[1] ?? '') !== '' ? $m[1] : ($m[2] ?? ''));
    return '';
}

function inbox_decode(string $body, string $enc): string {
    $enc = strtolower(trim($enc));
    if ($enc === 'base64') return (string)base64_decode(preg_replace('/[^A-Za-z0-9+\/=]/', '', $body));
    if ($enc === 'quoted-printable') return quoted_printable_decode($body);
    return $body;
}

/** Adresses d'un en-tête : [[email, nom], …] */
function inbox_addrs(array $values): array {
    $out = [];
    foreach ($values as $v) {
        $v = inbox_hdr($v);
        // « Nom <a@b>, c@d » : on découpe hors des guillemets
        foreach (preg_split('/,(?=(?:[^"]*"[^"]*")*[^"]*$)/', $v) as $one) {
            if (!preg_match('/[A-Za-z0-9._%+\'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/', $one, $m)) continue;
            $name = trim(preg_replace('/<[^>]*>/', '', $one), " \t\"'");
            $out[] = [strtolower($m[0]), $name !== strtolower($m[0]) ? $name : ''];
        }
    }
    return $out;
}

function inbox_html_text(string $h): string {
    $h = preg_replace('#<(script|style|head)\b.*?</\1>#is', '', $h);
    $h = preg_replace('#<br\s*/?>|</(p|div|tr|li|h\d|blockquote)>#i', "\n", $h);
    $t = html_entity_decode(strip_tags($h), ENT_QUOTES | ENT_HTML5, 'UTF-8');
    return preg_replace("/\n{3,}/", "\n\n", preg_replace('/[ \t\x{A0}]+/u', ' ', $t));
}

/** Parcourt les parties : texte (plain de préférence), pièces jointes, mails joints (transfert « en pièce jointe »). */
function inbox_walk(array $h, string $body, array &$acc, int $depth = 0): void {
    if ($depth > 6) return;
    $ct = $h['content-type'][0] ?? 'text/plain';
    $type = strtolower(trim(explode(';', $ct)[0]));
    $enc = $h['content-transfer-encoding'][0] ?? '';
    $disp = $h['content-disposition'][0] ?? '';
    if (str_starts_with($type, 'multipart/')) {
        $b = inbox_param($ct, 'boundary');
        if ($b === '') return;
        $parts = explode("\n--" . $b, "\n" . $body);
        array_shift($parts);   // préambule
        foreach ($parts as $p) {
            if (str_starts_with($p, '--')) break;   // fin
            [$ph, $pb] = inbox_split(ltrim(preg_replace('/^[ \t]*\n/', '', $p, 1), ''));
            inbox_walk($ph, $pb, $acc, $depth + 1);
        }
        return;
    }
    if ($type === 'message/rfc822') {
        [$ih, $ib] = inbox_split(inbox_decode($body, $enc));
        foreach (['from', 'to', 'cc'] as $k) foreach (inbox_addrs($ih[$k] ?? []) as $a) $acc['inner'][] = $a[0];
        $sub = inbox_hdr($ih['subject'][0] ?? '');
        $from = inbox_hdr($ih['from'][0] ?? '');
        $acc['forwarded'][] = "---------- Message transféré ----------\nDe : $from\nSujet : $sub\n";
        $inner = ['plain' => '', 'html' => '', 'files' => [], 'inner' => [], 'forwarded' => []];
        inbox_walk($ih, $ib, $inner, $depth + 1);
        $acc['forwarded'][] = trim($inner['plain'] !== '' ? $inner['plain'] : inbox_html_text($inner['html']));
        $acc['files'] = array_merge($acc['files'], $inner['files']);
        $acc['inner'] = array_merge($acc['inner'], $inner['inner']);
        return;
    }
    $name = inbox_param($disp, 'filename') ?: inbox_param($ct, 'name');
    $isAtt = $name !== '' || stripos($disp, 'attachment') === 0;
    if (!$isAtt && $type === 'text/plain') { $acc['plain'] .= ($acc['plain'] !== '' ? "\n" : '') . inbox_utf8(inbox_decode($body, $enc), inbox_param($ct, 'charset')); return; }
    if (!$isAtt && $type === 'text/html') { $acc['html'] .= inbox_utf8(inbox_decode($body, $enc), inbox_param($ct, 'charset')); return; }
    if (!$isAtt && !str_starts_with($type, 'image/') && !str_starts_with($type, 'application/')) return;
    $data = inbox_decode($body, $enc);
    // images de signature (logos insérés dans le texte) : ignorées
    if (str_starts_with($type, 'image/') && !empty($h['content-id']) && stripos($disp, 'attachment') !== 0 && strlen($data) < 60000) return;
    if ($data === '') return;
    $acc['files'][] = ['name' => $name !== '' ? $name : 'piece-jointe', 'type' => $type, 'data' => $data];
}

/**
 * Mail brut → ['id', 'subject', 'from', 'fromName', 'to', 'cc', 'date', 'text', 'files', 'all'].
 * 'all' : toutes les adresses vues (en-têtes et mail transféré), pour retrouver le client.
 */
function inbox_parse(string $raw): array {
    [$h, $body] = inbox_split($raw);
    $acc = ['plain' => '', 'html' => '', 'files' => [], 'inner' => [], 'forwarded' => []];
    inbox_walk($h, $body, $acc);
    $text = trim($acc['plain'] !== '' ? $acc['plain'] : inbox_html_text($acc['html']));
    if ($acc['forwarded']) $text = trim($text . "\n\n" . implode("\n", $acc['forwarded']));
    $text = str_replace("\r", '', $text);
    $from = inbox_addrs($h['from'] ?? [])[0] ?? ['', ''];
    $to = array_map(fn($a) => $a[0], inbox_addrs(array_merge($h['to'] ?? [], $h['delivered-to'] ?? [], $h['x-original-to'] ?? [])));
    $cc = array_map(fn($a) => $a[0], inbox_addrs($h['cc'] ?? []));
    // adresses citées dans le texte (« De : Client <client@x> » d'un transfert en ligne)
    preg_match_all('/[A-Za-z0-9._%+\'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/', mb_substr($text, 0, 20000), $mm);
    $inText = array_map('strtolower', $mm[0]);
    $ts = strtotime((string)($h['date'][0] ?? '')) ?: time();
    $mid = trim((string)($h['message-id'][0] ?? ''), " <>");
    return [
        'id' => 'in-' . substr(sha1($mid !== '' ? $mid : $raw), 0, 24),
        'subject' => inbox_hdr($h['subject'][0] ?? ''),
        'from' => $from[0], 'fromName' => $from[1],
        'to' => array_values(array_unique($to)), 'cc' => array_values(array_unique($cc)),
        'date' => gmdate('Y-m-d\TH:i:s.000\Z', $ts),
        'text' => mb_substr($text, 0, FE_INBOX_TEXT_MAX),
        'files' => $acc['files'],
        'all' => array_values(array_unique(array_merge([$from[0]], $to, $cc, $acc['inner'], $inText))),
    ];
}

/* ---------------------------------------------------------------- rangement */

/**
 * Type d'une pièce jointe tel qu'il sera rangé : jamais un type que le navigateur exécute (HTML, SVG, XML, JavaScript) —
 * un fichier ouvert depuis FabEvent ne doit pas pouvoir lancer de script dans l'application.
 */
function inbox_safe_type(string $type): string {
    $t = strtolower(trim($type));
    if (preg_match('#^(image/(png|jpe?g|gif|webp|heic|heif|bmp|tiff)|application/pdf|text/plain|text/csv|text/calendar|application/zip|application/msword|application/vnd\.(openxmlformats-officedocument\.[a-z.]+|ms-excel|ms-powerpoint|oasis\.opendocument\.[a-z]+))$#', $t)) return $t;
    return 'application/octet-stream';
}

/** Contacts d'une base : email (et interlocuteurs) → id du contact. */
function inbox_contact_index(array $contacts): array {
    $ix = [];
    foreach ($contacts as $c) {
        if (!is_array($c) || empty($c['id'])) continue;
        foreach (array_merge([$c['email'] ?? ''], array_map(fn($p) => is_array($p) ? ($p['email'] ?? '') : '', is_array($c['persons'] ?? null) ? $c['persons'] : [])) as $e) {
            $e = strtolower(trim((string)$e));
            if ($e !== '' && !isset($ix[$e])) $ix[$e] = (string)$c['id'];
        }
    }
    return $ix;
}

/** Numéro de projet trouvé comme mot entier dans un texte. */
function inbox_has_number(string $text, string $num): bool {
    if (strlen($num) < 3) return false;
    return (bool)preg_match('/(?<![\p{L}\p{N}])' . preg_quote($num, '/') . '(?![\p{L}\p{N}]|-\d)/iu', $text);
}

/**
 * Projet d'un mail dans une base. Renvoie ['projectId' => ?string, 'contactId' => ?string, 'by' => 'numero'|'client'|''].
 * $self : adresses à ne pas prendre pour le client (la boîte elle-même, les comptes FabEvent).
 */
function inbox_match(array $m, array $projects, array $contacts, array $self, ?string $today = null): array {
    $today = $today ?? gmdate('Y-m-d');
    $live = array_values(array_filter($projects, fn($p) => is_array($p) && !empty($p['id']) && empty($p['isTemplate'])));
    // 1. numéro du projet : sujet, puis adresse « +numéro », puis texte (le plus long l'emporte : 2026-1 contre 2026-14)
    usort($live, fn($a, $b) => strlen((string)($b['number'] ?? '')) <=> strlen((string)($a['number'] ?? '')));
    $plus = implode(' ', array_map(fn($a) => preg_match('/\+([^@]+)@/', $a, $x) ? $x[1] : '', array_merge($m['to'], $m['cc'])));
    foreach ([$m['subject'], $plus, mb_substr($m['text'], 0, 8000)] as $where) {
        foreach ($live as $p) if (inbox_has_number($where, (string)($p['number'] ?? ''))) return ['projectId' => (string)$p['id'], 'contactId' => isset($p['clientId']) ? (string)$p['clientId'] : null, 'by' => 'numero'];
    }
    // 2. le client, par les adresses du mail
    $ix = inbox_contact_index($contacts);
    $clients = [];
    foreach ($m['all'] as $a) if (!in_array($a, $self, true) && isset($ix[$a])) $clients[$ix[$a]] = true;
    if (!$clients) return ['projectId' => null, 'contactId' => null, 'by' => ''];
    $mine = array_values(array_filter($live, fn($p) => isset($clients[(string)($p['clientId'] ?? '')]) && ($p['status'] ?? '') !== 'annule'));
    $firstClient = (string)array_key_first($clients);
    if (!$mine) return ['projectId' => null, 'contactId' => $firstClient, 'by' => ''];
    $subj = mb_strtolower($m['subject']);
    foreach ($mine as $p) { $n = mb_strtolower(trim((string)($p['name'] ?? ''))); if (mb_strlen($n) >= 4 && str_contains($subj, $n)) return ['projectId' => (string)$p['id'], 'contactId' => (string)$p['clientId'], 'by' => 'client']; }
    $limit = date('Y-m-d', strtotime($today . ' -3 days'));
    $soon = array_values(array_filter($mine, fn($p) => substr((string)($p['end'] ?? $p['start'] ?? ''), 0, 10) >= $limit));
    usort($soon, fn($a, $b) => strcmp((string)($a['start'] ?? ''), (string)($b['start'] ?? '')));
    if ($soon) return ['projectId' => (string)$soon[0]['id'], 'contactId' => (string)$soon[0]['clientId'], 'by' => 'client'];
    usort($mine, fn($a, $b) => strcmp((string)($b['end'] ?? ''), (string)($a['end'] ?? '')));
    return ['projectId' => (string)$mine[0]['id'], 'contactId' => (string)$mine[0]['clientId'], 'by' => 'client'];
}

/** Enregistrements vivants d'une table d'une base. */
function inbox_rows(PDO $db, string $ws, string $tbl): array {
    $q = $db->prepare('SELECT data FROM changes WHERE space = ? AND tbl = ? AND data IS NOT NULL');
    $q->execute([fe_key($ws), $tbl]);
    return array_values(array_filter(array_map(fn($d) => json_decode((string)$d, true), $q->fetchAll(PDO::FETCH_COLUMN)), 'is_array'));
}

/** Bases où ranger : celle de mail-config.php (inbox.base), sinon toutes les bases du serveur. */
function inbox_bases(PDO $db, array $cfg): array {
    if (!empty($cfg['base'])) return array_values(array_filter((array)$cfg['base'], fn($w) => fe_ws($w) && !fe_base_deleted((string)$w)));
    $out = [];
    foreach ($db->query('SELECT ws FROM bases ORDER BY created')->fetchAll(PDO::FETCH_COLUMN) as $w) $out[] = (string)$w;
    foreach ($db->query("SELECT DISTINCT space FROM changes WHERE space LIKE '" . FE_SPACE . "/%'")->fetchAll(PDO::FETCH_COLUMN) as $sp) $out[] = substr((string)$sp, strlen(FE_SPACE) + 1);
    return array_values(array_filter(array_unique($out), fn($w) => fe_ws($w) && !fe_base_deleted($w)));
}

/**
 * Range un mail analysé : choisit la base et le projet, écrit la note (table mails) et les pièces jointes (table files).
 * Renvoie ['ws', 'projectId', 'by'] ou null (expéditeur inconnu : ignoré).
 */
function inbox_store(PDO $db, array $m, array $cfg): ?array {
    $self = array_filter([strtolower((string)($cfg['address'] ?? '')), strtolower((string)($cfg['user'] ?? ''))]);
    $best = null;
    foreach (inbox_bases($db, $cfg) as $ws) {
        $users = inbox_rows($db, $ws, 'users');
        $contacts = inbox_rows($db, $ws, 'contacts');
        $userMails = array_map(fn($u) => strtolower((string)($u['email'] ?? '')), array_filter($users, fn($u) => !empty($u['email'])));
        $known = in_array($m['from'], $userMails, true) || isset(inbox_contact_index($contacts)[$m['from']]);
        if (!$known) continue;
        $r = inbox_match($m, inbox_rows($db, $ws, 'projects'), $contacts, array_merge($self, $userMails));
        $score = $r['by'] === 'numero' ? 3 : ($r['by'] === 'client' ? 2 : 1);
        if (!$best || $score > $best['score']) $best = ['ws' => $ws, 'score' => $score] + $r;
        if ($score === 3) break;
    }
    if (!$best) return null;
    $key = fe_key($best['ws']);
    $has = $db->prepare("SELECT 1 FROM changes WHERE space = ? AND tbl = 'mails' AND id = ?");
    $has->execute([$key, $m['id']]);
    if ($has->fetchColumn()) return ['ws' => $best['ws'], 'projectId' => $best['projectId'], 'by' => 'deja'];
    $now = gmdate('Y-m-d\TH:i:s.') . sprintf('%03d', (int)(microtime(true) * 1000) % 1000) . 'Z';
    $put = $db->prepare('INSERT OR REPLACE INTO changes (space, tbl, id, data, u, who) VALUES (?, ?, ?, ?, ?, ?)');
    $j = fn($d) => json_encode($d, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    $fileIds = []; $names = [];
    foreach ($m['files'] as $i => $f) {
        $names[] = $f['name'];
        if (!$best['projectId'] || strlen($f['data']) > FE_INBOX_FILE_MAX) continue;
        $fid = $m['id'] . '-' . $i;
        $type = inbox_safe_type((string)$f['type']);
        $put->execute([$key, 'files', $fid, $j([
            'id' => $fid, 'projectId' => $best['projectId'], 'name' => $f['name'], 'type' => $type,
            'size' => strlen($f['data']), 'category' => 'Mail', 'createdAt' => $m['date'], 'updatedAt' => $now,
            'blob' => ['dataUrl' => 'data:' . $type . ';base64,' . base64_encode($f['data'])],
        ]), $now, 'inbox']);
        $fileIds[] = $fid;
    }
    $rec = array_filter([
        'id' => $m['id'], 'createdAt' => $m['date'], 'updatedAt' => $now, 'incoming' => true, 'ok' => true,
        'from' => $m['from'], 'fromName' => $m['fromName'] ?: null, 'to' => $m['to'], 'cc' => $m['cc'] ?: null,
        'subject' => $m['subject'] !== '' ? $m['subject'] : '(sans sujet)', 'text' => $m['text'],
        'projectId' => $best['projectId'], 'contactId' => $best['contactId'], 'matchedBy' => $best['by'] ?: null,
        'attachments' => $names ?: null, 'fileIds' => $fileIds ?: null,
    ], fn($v) => $v !== null);
    $put->execute([$key, 'mails', $m['id'], $j($rec), $now, 'inbox']);
    // notification sur les appareils abonnés (push.php), si la bibliothèque est chargée
    if (function_exists('push_to_base')) {
        try {
            $pname = '';
            foreach (inbox_rows($db, $best['ws'], 'projects') as $p) if (($p['id'] ?? '') === $best['projectId']) $pname = trim(($p['number'] ?? '') . ' ' . ($p['name'] ?? ''));
            push_to_base($best['ws'], ['title' => $best['projectId'] ? 'Mail reçu' : 'Mail reçu à classer', 'tag' => 'mail-' . $m['id'],
                'body' => ($m['fromName'] ?: $m['from']) . ' : « ' . $rec['subject'] . ' »' . ($pname !== '' ? ' — ' . $pname : ''),
                'link' => $best['projectId'] ? '/projets/' . $best['projectId'] . '?mail=' . rawurlencode($m['id']) : '/emails?mail=' . rawurlencode($m['id'])]);
        } catch (Throwable $e) { /* la notification n'est pas partie : le mail est rangé quand même */ }
    }
    return ['ws' => $best['ws'], 'projectId' => $best['projectId'], 'by' => $best['by']];
}

/**
 * Relève la boîte : chaque mail non lu est rangé puis marqué lu (il reste dans la boîte).
 * Au plus une relève par minute pour tout le serveur. Renvoie le nombre de mails rangés.
 */
function inbox_poll(PDO $db, array $cfg, bool $force = false): array {
    $db->exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    $last = (int)($db->query("SELECT v FROM meta WHERE k = 'inbox_at'")->fetchColumn() ?: 0);
    if (!$force && time() - $last < 60) return ['ran' => false, 'stored' => 0];
    $db->prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('inbox_at', ?)")->execute([(string)time()]);
    $stored = 0; $ignored = 0;
    if (!empty($cfg['dir'])) {   // tests : un dossier de .eml (déplacés dans lus/ une fois traités)
        $dir = rtrim((string)$cfg['dir'], '/');
        @mkdir("$dir/lus");
        foreach (array_slice(glob("$dir/*.eml") ?: [], 0, FE_INBOX_MAX) as $f) {
            inbox_store($db, inbox_parse((string)file_get_contents($f)), $cfg) ? $stored++ : $ignored++;
            rename($f, "$dir/lus/" . basename($f));
        }
        return ['ran' => true, 'stored' => $stored, 'ignored' => $ignored];
    }
    $imap = new FeImap($cfg);
    try {
        foreach (array_slice($imap->unseen(), 0, FE_INBOX_MAX) as $uid) {
            $raw = $imap->fetch($uid);
            if ($raw !== '') inbox_store($db, inbox_parse($raw), $cfg) ? $stored++ : $ignored++;
            $imap->seen($uid);
        }
    } finally {
        $imap->close();
    }
    return ['ran' => true, 'stored' => $stored, 'ignored' => $ignored];
}
