<?php
/**
 * FabEvent — notifications sur l'appareil (à déposer à côté de sync.php, ex. /fabevent/api/push.php).
 * Voir _push.php. Session FabEvent (personnel) obligatoire.
 *
 * Actions :
 *   GET  ?action=key&ws=…          → {publicKey}  (clé VAPID publique, pour s'abonner dans le navigateur)
 *   GET  ?action=status&ws=…       → {cronAt, digestDay}  (dernier passage de cron.php, dernier récap envoyé)
 *   POST ?action=subscribe&ws=…    {endpoint, keys:{p256dh, auth}} → cet appareil reçoit les notifications du compte
 *   POST ?action=unsubscribe&ws=…  {endpoint}
 *   POST ?action=test&ws=…         → envoie une notification d'essai aux appareils du compte → {sent}
 */
ini_set('display_errors', '0');

require __DIR__ . '/_fabevent.php';
require __DIR__ . '/_push.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('X-Robots-Tag: noindex, nofollow');

$ws = fe_ws($_GET['ws'] ?? '');
if (!$ws) fe_json(400, ['error' => 'ws']);
$U = fe_require($ws);
$action = (string)($_GET['action'] ?? '');

try {
    if ($action === 'key') fe_json(200, ['publicKey' => push_b64u(push_vapid()['public'])]);
    if ($action === 'status') {
        // tâche planifiée (cron.php) : dernier passage, pour savoir si le récap du matin part
        $db = fe_db();
        $db->exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
        $at = (int)($db->query("SELECT v FROM meta WHERE k = 'cron_at'")->fetchColumn() ?: 0);
        $q = $db->prepare('SELECT v FROM meta WHERE k = ?');
        $q->execute(['digest:' . $ws]);
        fe_json(200, ['cronAt' => $at ? gmdate('c', $at) : null, 'digestDay' => (string)($q->fetchColumn() ?: '') ?: null]);
    }
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') fe_json(400, ['error' => 'unknown_action']);
    fe_json_post();
    $b = json_decode((string)file_get_contents('php://input'), true);
    if (!is_array($b)) $b = [];
    $db = push_db();
    if ($action === 'subscribe') {
        $ep = (string)($b['endpoint'] ?? '');
        $p = (string)($b['keys']['p256dh'] ?? '');
        $a = (string)($b['keys']['auth'] ?? '');
        if (strlen($ep) > 2000 || !push_endpoint_ok($ep) || strlen(push_unb64u($p)) !== 65 || strlen(push_unb64u($a)) !== 16) fe_json(400, ['error' => 'bad_subscription']);
        // au plus 20 appareils par compte
        $n = $db->prepare('SELECT COUNT(*) FROM push_subs WHERE ws = ? AND uid = ? AND endpoint <> ?');
        $n->execute([$ws, (string)$U['id'], $ep]);
        if ((int)$n->fetchColumn() >= 20) $db->prepare('DELETE FROM push_subs WHERE endpoint = (SELECT endpoint FROM push_subs WHERE ws = ? AND uid = ? ORDER BY created LIMIT 1)')->execute([$ws, (string)$U['id']]);
        $db->prepare('INSERT OR REPLACE INTO push_subs (endpoint, ws, uid, p256dh, auth, created) VALUES (?, ?, ?, ?, ?, ?)')->execute([$ep, $ws, (string)$U['id'], $p, $a, gmdate('c')]);
        fe_json(200, ['ok' => true]);
    }
    if ($action === 'unsubscribe') {
        $db->prepare('DELETE FROM push_subs WHERE endpoint = ? AND ws = ? AND uid = ?')->execute([(string)($b['endpoint'] ?? ''), $ws, (string)$U['id']]);
        fe_json(200, ['ok' => true]);
    }
    if ($action === 'test') {
        $sent = push_to_base($ws, ['title' => 'FabEvent', 'body' => 'Les notifications marchent sur cet appareil.', 'link' => '/'], fn($u) => (string)$u['id'] === (string)$U['id']);
        fe_json(200, ['sent' => $sent]);
    }
    fe_json(400, ['error' => 'unknown_action']);
} catch (Throwable $e) {
    fe_json(500, ['error' => 'push', 'detail' => $e->getMessage()]);
}
