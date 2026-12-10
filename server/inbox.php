<?php
/**
 * FabEvent — mails reçus rangés dans les projets (à déposer à côté de sync.php, ex. /fabevent/api/inbox.php).
 * Réglages : clé 'inbox' de mail-config.php (boîte IMAP dédiée, ex. projets@fabri.live). Voir _inbox.php.
 *
 * Actions :
 *   GET  ?action=status&ws=…  → {configured, address}   (session FabEvent)
 *   POST ?action=run&ws=…     → relève la boîte (au plus une fois par minute) → {ran, stored, ignored}
 *   GET  ?action=run&key=…    → même chose sans session, pour une tâche planifiée (clé 'cronKey' de la config)
 */
ini_set('display_errors', '0');

require __DIR__ . '/_fabevent.php';
require __DIR__ . '/_inbox.php';
require __DIR__ . '/_push.php';   // notification sur les appareils quand un mail est rangé

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('X-Robots-Tag: noindex, nofollow');

function out(int $status, array $data): void {
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

$cfg = inbox_cfg();
$action = $_GET['action'] ?? '';
$key = (string)($_GET['key'] ?? '');
$cron = $action === 'run' && $key !== '' && !empty($cfg['cronKey']) && strlen((string)$cfg['cronKey']) >= 16 && hash_equals((string)$cfg['cronKey'], $key);
if (!$cron) fe_require(fe_ws($_GET['ws'] ?? '') ?: null);

if ($action === 'status') out(200, ['configured' => (bool)$cfg, 'address' => $cfg ? (string)$cfg['address'] : '']);
if ($action !== 'run' || (!$cron && ($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST')) out(400, ['error' => 'unknown_action']);
if (!$cfg) out(200, ['configured' => false, 'ran' => false, 'stored' => 0]);

try {
    out(200, ['configured' => true] + inbox_poll(fe_db(), $cfg));
} catch (Throwable $e) {
    // le message ne contient ni mot de passe ni contenu de mail
    out(502, ['error' => 'imap', 'detail' => $e->getMessage()]);
}
