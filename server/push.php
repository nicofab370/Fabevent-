<?php
/**
 * FabEvent — notifications push sur les appareils (à déposer à côté de sync.php, ex. /fabevent/api/push.php).
 * Accès : session FabEvent d'un ADMINISTRATEUR de la base (les rappels « Mes prestations » sont ceux du propriétaire).
 *
 * Actions :
 *   GET  ?ws=…&action=key   → {key: clé publique VAPID (base64url), dead: [abonnements expirés à retirer], cronAt}
 *   POST {ws, action:'test'} → envoie une notification de test à tous les appareils abonnés de la base
 *                              → {sent, failed, dead, total}
 */
ini_set('display_errors', '0');

require __DIR__ . '/_fabevent.php';
require __DIR__ . '/_webpush.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('X-Robots-Tag: noindex, nofollow');

$raw = ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST' ? (string)file_get_contents('php://input') : '';
fe_json_post();
$b = $raw !== '' ? (json_decode($raw, true) ?: []) : [];
$ws = fe_ws($_GET['ws'] ?? ($b['ws'] ?? ''));
if (!$ws) fe_json(400, ['error' => 'bad_ws']);
if (fe_base_deleted($ws)) fe_json(410, ['error' => 'deleted']);
$U = fe_require($ws);
if (($U['role'] ?? '') !== 'admin') fe_json(403, ['error' => 'role']);
$action = (string)($_GET['action'] ?? ($b['action'] ?? ''));

if (!function_exists('openssl_pkey_derive') || !function_exists('hash_hkdf')) fe_json(501, ['error' => 'openssl', 'detail' => 'PHP sans OpenSSL (7.3 ou plus) : notifications push indisponibles sur cet hébergement.']);

if ($action === 'key') {
    // dernière exécution de la tâche planifiée (prestations-cron.php) : l'application n'envoie alors pas les rappels par mail
    $cronAt = '';
    try { $q = fe_db()->query("SELECT v FROM meta WHERE k = 'presta_cron_at'"); $cronAt = $q ? (string)($q->fetchColumn() ?: '') : ''; } catch (Throwable $e) { /* pas encore de table */ }
    // dernier mail de rappel refusé par l'envoi du serveur (effacé au premier mail qui part)
    $mailError = null;
    try { $q = fe_db()->prepare('SELECT v FROM meta WHERE k = ?'); $q->execute(['presta_mail_error:' . $ws]); $v = $q->fetchColumn(); if ($v) $mailError = json_decode((string)$v, true); } catch (Throwable $e) { /* pas encore de table */ }
    fe_json(200, ['key' => fe_vapid()['public'], 'dead' => fe_webpush_dead($ws), 'cronAt' => $cronAt, 'mailError' => $mailError]);
}

if ($action === 'test' && ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST') {
    $settings = fe_settings_of($ws);
    $total = count(fe_webpush_subs($ws, $settings));
    [$sent, $failed, $dead] = fe_webpush_all($ws, $settings, [
        'title' => 'FabEvent', 'body' => 'Test : les rappels de prestations arriveront ici.', 'url' => '#/prestations', 'tag' => 'fabevent-test',
    ]);
    fe_json(200, ['sent' => $sent, 'failed' => $failed, 'dead' => $dead, 'total' => $total]);
}

fe_json(400, ['error' => 'unknown_action']);
