<?php
/**
 * FabEvent — tâche planifiée de l'hébergement (à déposer à côté de sync.php, ex. /fabevent/api/cron.php).
 * À lancer toutes les heures (ou plus souvent) ; chaque passage :
 *   - relève la boîte des projets (mails reçus, si le bloc 'inbox' de mail-config.php existe) ;
 *   - envoie le récap du matin des tâches (une fois par jour et par base, voir _rappels.php).
 *
 * Deux façons de le lancer :
 *   - OVH « Tâches planifiées - Cron » : fichier fabevent/api/cron.php, langage PHP (aucune clé : lancé sur le serveur) ;
 *   - par une adresse : https://…/fabevent/api/cron.php?key=… (clé 'cronKey' de mail-config.php, 16 caractères ou plus,
 *     ou celle du bloc 'inbox').
 * Réponse : JSON {inbox, digest}.
 */
ini_set('display_errors', '0');

require __DIR__ . '/_fabevent.php';
require __DIR__ . '/_envoi.php';
require __DIR__ . '/_push.php';
require __DIR__ . '/_inbox.php';
require __DIR__ . '/_rappels.php';

$cli = PHP_SAPI === 'cli';
if (!$cli) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Robots-Tag: noindex, nofollow');
    $cfg = mail_cfg();
    $keys = array_filter([(string)($cfg['cronKey'] ?? ''), (string)($cfg['inbox']['cronKey'] ?? '')], fn($k) => strlen($k) >= 16);
    $key = (string)($_GET['key'] ?? '');
    $ok = false;
    foreach ($keys as $k) if ($key !== '' && hash_equals($k, $key)) $ok = true;
    if (!$ok) fe_json(403, ['error' => 'key', 'detail' => "Clé absente ou fausse : 'cronKey' de mail-config.php (16 caractères ou plus)."]);
}

$out = ['inbox' => null, 'digest' => []];
$db = fe_db();
// dernier passage (affiché dans Paramètres → Notifications : la tâche planifiée tourne-t-elle ?)
$db->exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
$db->prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('cron_at', ?)")->execute([(string)time()]);
if ($in = inbox_cfg()) {
    try { $out['inbox'] = inbox_poll($db, $in); } catch (Throwable $e) { $out['inbox'] = ['error' => $e->getMessage()]; }
}
try {
    // tests : heure locale imposée (FABEVENT_NOW=2030-01-15T08:00)
    $now = getenv('FABEVENT_NOW') ? new DateTimeImmutable((string)getenv('FABEVENT_NOW'), new DateTimeZone(FE_TZ)) : null;
    $out['digest'] = rappels_run($db, $now);
} catch (Throwable $e) {
    $out['digest'] = ['error' => $e->getMessage()];
}
if ($cli) { echo json_encode($out, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT) . "\n"; exit; }
fe_json(200, $out);
