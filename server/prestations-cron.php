<?php
/**
 * FabEvent — rappels « Mes prestations » envoyés par le serveur, même quand FabEvent est fermé
 * (à déposer à côté de sync.php ; tâche planifiée de l'hébergeur toutes les 5 minutes) :
 *
 *   curl -s 'https://fabri.live/fabevent/api/prestations-cron.php?key=…'
 *   ou, chez OVH (Tâches planifiées, langage PHP) : www/fabevent/api/prestations-cron.php (sans clé, voir plus bas)
 *
 * Clé : 'cronKey' (16 caractères ou plus) de mail-config.php — la même que pour inbox.php (bloc 'inbox'), ou à la
 * racine de mail-config.php, ou dans fabevent-config.php. Sans clé valable : 403.
 *
 * Pour chaque base du serveur :
 *  - prestas « planifiee », « a_completer » ou « a_trier » dont la fin prévue est passée depuis moins de 3 jours ;
 *  - événements de l'agenda (Settings.presta.agendaUrl, lu avec _agenda.php) terminés depuis moins de 3 jours et pas
 *    encore importés (UID inconnu, y compris des prestas « ignoree ») ;
 * → un rappel UNIQUE : email (Settings.presta.reminderEmail, sinon notifEmail) avec le lien direct vers le formulaire
 *   (<adresse de FabEvent>/#/prestations/<id>, ou #/prestations?agenda=<uid> pour un événement pas encore importé), et notification
 *   push sur tous les appareils abonnés (Settings.presta.pushSubscriptions).
 *  - relance unique le lendemain de la fin à 9 h (heure de Bruxelles) si la presta n'est toujours pas complétée.
 *
 * Anti-doublon : chaque rappel envoyé est noté dans la table SQLite « presta_reminders » (base + clé) ; un rappel
 * n'est jamais renvoyé, même si la tâche tourne deux fois en même temps (la clé est réservée avant l'envoi).
 * Le serveur NE MODIFIE PAS les prestas (l'application passe « planifiee » → « a_completer » elle-même).
 * Abonnements push expirés (404 / 410) : liste d'exclusion côté serveur (voir _webpush.php), jamais réécrits dans
 * les réglages.
 */
ini_set('display_errors', '0');

/*
 * Lancé directement par l'hébergeur (OVH « Tâches planifiées » : chemin du fichier, ex. www/fabevent/api/prestations-cron.php),
 * sans passer par le web : pas de clé à donner (seul l'hébergeur peut lancer un fichier ainsi). Le dossier du site
 * est retrouvé en remontant depuis ce fichier jusqu'au dossier dont le parent contient « fabevent-prive »
 * (dossier des données), pour retrouver les mêmes bases que par le web.
 */
// OVH lance les tâches avec PHP en mode CGI (pas « cli ») : on reconnaît aussi une exécution sans requête web
// (un appel par le web a toujours une adresse d'origine et une méthode HTTP).
// Sans nom de site demandé (Host) ni adresse demandée, la requête ne peut pas venir du web : un hébergement
// mutualisé n'aiguille une requête vers ce site que par son nom.
$pcCli = PHP_SAPI === 'cli'
    || (empty($_SERVER['REMOTE_ADDR']) && empty($_SERVER['REQUEST_METHOD']))
    || (empty($_SERVER['HTTP_HOST']) && empty($_SERVER['REQUEST_URI']));
if (empty($_SERVER['DOCUMENT_ROOT'])) {
    for ($d = __DIR__; $d !== dirname($d); $d = dirname($d)) {
        if (is_dir(dirname($d) . '/fabevent-prive')) { $_SERVER['DOCUMENT_ROOT'] = $d; break; }
    }
}

require __DIR__ . '/_fabevent.php';
require __DIR__ . '/_mail.php';
require __DIR__ . '/_webpush.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('X-Robots-Tag: noindex, nofollow');

const PC_WINDOW = 3 * 86400;   // rappels pour les fins passées depuis moins de 3 jours
const PC_MAX = 20;             // rappels envoyés au plus par base et par passage

/** Clé de la tâche planifiée (mail-config.php : inbox.cronKey ou cronKey ; sinon fabevent-config.php : cronKey). */
function pc_cron_key(): string {
    $m = fe_mail_cfg();
    foreach ([$m['inbox']['cronKey'] ?? null, $m['cronKey'] ?? null, fe_config()['cronKey'] ?? null] as $k) {
        if (is_string($k) && strlen($k) >= 16) return $k;
    }
    return '';
}
$cronKey = pc_cron_key();
$key = (string)($_GET['key'] ?? '');
// cron-ovh.php : lancé par la tâche planifiée d'OVH, sans clé possible (voir ce fichier) ; un passage au plus toutes les 10 minutes
$pcOvh = defined('FE_CRON_OVH');
if (!$pcCli && !$pcOvh && ($cronKey === '' || $key === '' || !hash_equals($cronKey, $key))) {
    // sans clé donnée : petit diagnostic (mode de PHP, informations de requête présentes ; jamais leur contenu)
    $diag = $key === '' ? ['sapi' => PHP_SAPI, 'vars' => array_values(array_filter(['REMOTE_ADDR', 'REQUEST_METHOD', 'HTTP_HOST', 'REQUEST_URI'], fn($k) => !empty($_SERVER[$k])))] : [];
    fe_json(403, ['error' => 'key'] + $diag);
}

$TZ = new DateTimeZone((string)(fe_config()['timezone'] ?? 'Europe/Brussels'));

/** « AAAA-MM-JJTHH:MM » (ou « AAAA-MM-JJ » = toute la journée) en heure locale → horodatage, ou null. */
function pc_ts(string $s, DateTimeZone $tz): ?int {
    if (!preg_match('/^\d{4}-\d{2}-\d{2}/', $s)) return null;
    $v = strlen($s) <= 10 ? substr($s, 0, 10) . 'T23:59' : substr($s, 0, 16);
    $d = DateTime::createFromFormat('Y-m-d\TH:i', $v, $tz);
    return $d ? $d->getTimestamp() : null;
}
/** Fin effective d'une presta (comme prestaEnd de src/prestations.ts) : la plus tardive entre end et la fin des jours. */
function pc_presta_end(array $p): string {
    $end = (string)($p['end'] ?? '');
    $hm = fn($s) => preg_match('/^(\d{1,2}):(\d{2})/', (string)$s, $m) ? (int)$m[1] * 60 + (int)$m[2] : null;
    foreach ((array)($p['days'] ?? []) as $d) {
        if (!is_array($d) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)($d['date'] ?? ''))) continue;
        $a = $hm($d['start'] ?? null); $b = $hm($d['end'] ?? null);
        $e = $d['date'] . 'T' . ($b !== null ? substr((string)$d['end'], 0, 5) : '23:59');
        if ($a !== null && $b !== null && $b < $a) $e = date('Y-m-d', strtotime($d['date'] . ' +1 day')) . 'T' . substr((string)$d['end'], 0, 5);
        if (strcmp($e, $end) > 0) $end = $e;
    }
    return $end;
}
function pc_date(string $s): string { return preg_match('/^(\d{4})-(\d{2})-(\d{2})/', $s, $m) ? "$m[3]/$m[2]/$m[1]" : $s; }
function pc_rows(string $ws, string $tbl): array {
    $q = fe_db()->prepare('SELECT data FROM changes WHERE space = ? AND tbl = ? AND data IS NOT NULL');
    $q->execute([fe_key($ws), $tbl]);
    return array_values(array_filter(array_map(fn($d) => json_decode((string)$d, true), $q->fetchAll(PDO::FETCH_COLUMN)), 'is_array'));
}
/** Adresse de l'application (avec / final) : Paramètres → adresse de FabEvent, sinon le dossier qui contient api/. */
/** Mots d'un rendez-vous perso probable : même liste que looksPersonal() dans src/agendaSync.ts. */
function pc_looks_personal(string $title): bool {
    static $words = ['perso', 'prive', 'anniversaire', 'anniv', 'birthday', 'medecin', 'docteur', 'dentiste', 'kine', 'osteo', 'hopital',
        'vacances', 'conge', 'conges', 'ferie', 'resto', 'restaurant', 'diner', 'souper', 'dejeuner', 'apero', 'bbq', 'coiffeur', 'garage',
        'controle technique', 'banque', 'notaire', 'comptable', 'ecole', 'creche', 'reunion de parents', 'sport', 'foot', 'tennis', 'padel',
        'gym', 'fitness', 'piscine', 'mariage', 'bapteme', 'communion', 'enterrement', 'famille', 'maman', 'papa', 'parents', 'enfants', 'rappel'];
    $t = mb_strtolower($title, 'UTF-8');
    if (function_exists('transliterator_transliterate')) $t = (string)transliterator_transliterate('Any-Latin; Latin-ASCII', $t);
    else $t = strtr($t, ['é' => 'e', 'è' => 'e', 'ê' => 'e', 'ë' => 'e', 'à' => 'a', 'â' => 'a', 'î' => 'i', 'ï' => 'i', 'ô' => 'o', 'û' => 'u', 'ù' => 'u', 'ü' => 'u', 'ç' => 'c']);
    $t = ' ' . trim(preg_replace('/[^a-z0-9]+/', ' ', $t)) . ' ';
    foreach ($words as $w) if (strpos($t, " $w ") !== false) return true;
    return false;
}

function pc_app_url(array $settings): string {
    $own = preg_replace('/#.*$/', '', trim((string)($settings['appUrl'] ?? '')));
    if (preg_match('#^https?://[^/\s]+#i', $own)) return rtrim($own, '/') . '/';
    // 'app_url' de fabevent-config.php (ou _site.php) : le dossier de l'application lui-même
    $cfg = trim((string)(fe_config()['app_url'] ?? ''));
    if (preg_match('#^https?://[^/\s]+#i', $cfg)) return rtrim(fe_upgrade_https($cfg), '/') . '/';
    return rtrim(dirname(fe_api_base()), '/') . '/';
}

$db = fe_db();
$db->exec('CREATE TABLE IF NOT EXISTS presta_reminders (ws TEXT NOT NULL, k TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(ws, k))');
$db->exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
if ($pcOvh && !$pcCli) {
    $last = $db->query("SELECT v FROM meta WHERE k = 'presta_cron_at'")->fetchColumn();
    if ($last && time() - (int)strtotime((string)$last) < 600) fe_json(200, ['ok' => true, 'skipped' => 'recent', 'last' => $last]);
}
$db->prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('presta_cron_at', ?)")->execute([gmdate('c')]);
$claim = $db->prepare('INSERT OR IGNORE INTO presta_reminders (ws, k, at) VALUES (?, ?, ?)');
$release = $db->prepare('DELETE FROM presta_reminders WHERE ws = ? AND k = ?');
$has = $db->prepare('SELECT 1 FROM presta_reminders WHERE ws = ? AND k = ?');
$sentBefore = function (string $ws, array $keys) use ($has): bool {
    foreach ($keys as $k) { $has->execute([$ws, $k]); if ($has->fetchColumn()) return true; }
    return false;
};

$now = isset($_GET['now']) && getenv('FABEVENT_DATA') ? (int)$_GET['now'] : time();   // tests : heure imposée
$stats = ['bases' => 0, 'reminders' => 0, 'mails' => 0, 'pushes' => 0, 'errors' => 0];

foreach (array_keys(fe_all_bases()) as $ws) {
    $ws = (string)$ws;
    $settings = fe_settings_of($ws);
    $presta = is_array($settings['presta'] ?? null) ? $settings['presta'] : [];
    $to = trim((string)($presta['reminderEmail'] ?? '')) ?: trim((string)($settings['notifEmail'] ?? ''));
    $hasSubs = (bool)fe_webpush_subs($ws, $settings);
    if ($to === '' && !$hasSubs) continue;
    $stats['bases']++;
    $app = pc_app_url($settings);
    $contacts = [];
    foreach (pc_rows($ws, 'contacts') as $c) $contacts[(string)($c['id'] ?? '')] = $c;

    $items = [];   // [k, aliases, subject, text, link, tag]
    $knownUids = [];
    foreach (pc_rows($ws, 'prestations') as $p) {
        $id = (string)($p['id'] ?? '');
        if (!empty($p['agendaUid'])) $knownUids[(string)$p['agendaUid']] = true;
        $st = (string)($p['status'] ?? '');
        if ($id === '' || !empty($p['removed']) || !in_array($st, ['planifiee', 'a_completer', 'a_trier'], true)) continue;
        $endS = pc_presta_end($p);
        $end = pc_ts($endS, $TZ);
        if ($end === null || $end > $now || $now - $end > PC_WINDOW) continue;
        $c = $contacts[(string)($p['contactId'] ?? '')] ?? null;
        $who = trim((string)($c['company'] ?? '')) ?: trim((string)($c['name'] ?? '')) ?: trim((string)($p['title'] ?? '')) ?: 'Prestation';
        $title = trim((string)($p['title'] ?? '')) ?: $who;
        $date = pc_date((string)($p['start'] ?? $endS));
        $link = $app . '#/prestations/' . rawurlencode($id);
        $aliases = !empty($p['agendaUid']) ? ['agenda:' . $p['agendaUid']] : [];
        // job automatique de l'agenda (mode « tout est un job ») pas encore confirmé : rien pour un rendez-vous perso
        // probable ; sans client reconnu, « était-ce un job ? »
        $auto = !empty($p['agendaAuto']) && $st !== 'a_trier';
        if ($auto && pc_looks_personal($title)) continue;
        if ($auto && empty($p['contactId'])) {
            $items[] = ['presta:' . $id, $aliases, "Était-ce un job ? $title – $date",
                "« $title » ($date) est terminé.\nÉtait-ce un job ? Remplis-le, ou supprime-le s'il était perso :\n$link\n", $link, 'presta:' . $id];
            continue;
        }
        if ($st === 'a_trier') {
            $items[] = ['presta-tri:' . $id, $aliases, "Était-ce une presta ? $title – $date",
                "« $title » ($date) est terminé.\nÉtait-ce une presta ? Trie-la (presta ou perso) puis remplis-la :\n$link\n", $link, 'presta-tri:' . $id];
            continue;
        }
        $first = ['presta:' . $id, ...$aliases];
        $items[] = ['presta:' . $id, $aliases, "Prestation à compléter : $who – $date",
            "Ta presta « $title » ($who, $date) est terminée.\nRemplis-la maintenant (heures, trajet, frais) :\n$link\n", $link, 'presta:' . $id];
        // relance unique le lendemain de la fin à 9 h, si toujours pas complétée et si le premier rappel est parti
        $nine = (new DateTime('@' . $end))->setTimezone($TZ)->modify('+1 day')->setTime(9, 0)->getTimestamp();
        if ($now >= $nine && $sentBefore($ws, $first)) {
            $items[] = ['relance:' . $id, [], "Rappel : presta à compléter – $who – $date",
                "Ta presta « $title » ($who, $date) n'est toujours pas complétée.\nRemplis-la :\n$link\n", $link, 'presta:' . $id];
        }
    }

    // événements de l'agenda pas encore importés (l'application les importera à sa prochaine ouverture)
    $agendaUrl = trim((string)($presta['agendaUrl'] ?? ''));
    if ($agendaUrl !== '' && is_file(__DIR__ . '/_agenda.php')) {
        try {
            require_once __DIR__ . '/_agenda.php';
            if (function_exists('fe_agenda_fetch') && function_exists('fe_ics_parse')) {
                $events = fe_ics_parse(fe_agenda_fetch($agendaUrl), $now - PC_WINDOW - 86400, $now);
                foreach ($events as $e) {
                    $uid = (string)($e['uid'] ?? '');
                    if ($uid === '' || isset($knownUids[$uid])) continue;
                    $endS = (string)($e['end'] ?? '');
                    // journée entière : _agenda.php donne déjà « dernier jour T23:59 »
                    $end = pc_ts($endS, $TZ);
                    if ($end === null || $end > $now || $now - $end > PC_WINDOW) continue;
                    $title = trim((string)($e['title'] ?? '')) ?: 'Événement';
                    $date = pc_date((string)($e['start'] ?? $endS));
                    // l'appli importe l'événement à l'ouverture du lien puis ouvre directement son formulaire
                    $link = $app . '#/prestations?agenda=' . rawurlencode($uid);
                    $items[] = ['agenda:' . $uid, [], "Était-ce une presta ? $title – $date",
                        "« $title » ($date) dans ton agenda est terminé.\nÉtait-ce une presta ? Remplis-la directement ici :\n$link\n", $link, 'agenda:' . $uid];
                }
            }
        } catch (Throwable $e) {
            $stats['errors']++;   // agenda injoignable : les prestas déjà importées sont quand même rappelées
        }
    }

    $n = 0;
    foreach ($items as [$k, $aliases, $subject, $text, $link, $tag]) {
        if ($n >= PC_MAX) break;
        if ($sentBefore($ws, array_merge([$k], $aliases))) continue;
        // réservation de la clé AVANT l'envoi : deux passages simultanés n'envoient pas deux fois
        $claim->execute([$ws, $k, gmdate('c')]);
        if ($claim->rowCount() === 0) continue;
        $ok = false;
        if ($to !== '') {
            $r = fe_mail_text($to, '[FabEvent] ' . $subject, $text . "\n— FabEvent (rappel automatique « Mes prestations »)\n");
            // dernière erreur d'envoi gardée pour Paramètres → Mes prestations (lue par push.php, réservée aux connectés)
            $mailKey = 'presta_mail_error:' . $ws;
            if ($r['ok']) { $ok = true; $stats['mails']++; $db->prepare('DELETE FROM meta WHERE k = ?')->execute([$mailKey]); }
            else {
                $stats['errors']++;
                $db->prepare('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)')->execute([$mailKey, json_encode(['at' => gmdate('c'), 'to' => $to, 'error' => mb_substr((string)($r['error'] ?? 'envoi refusé'), 0, 300)], JSON_UNESCAPED_UNICODE)]);
            }
        }
        if ($hasSubs) {
            [$sent] = fe_webpush_all($ws, $settings, ['title' => $subject, 'body' => strtok($text, "\n") ?: $subject, 'url' => $link, 'tag' => $tag]);
            if ($sent > 0) { $ok = true; $stats['pushes'] += $sent; }
        }
        // rien n'est parti (SMTP en panne, réseau…) : réessayé au prochain passage
        if (!$ok) { $release->execute([$ws, $k]); continue; }
        $n++;
        $stats['reminders']++;
    }
}

fe_json(200, ['ok' => true] + $stats);
