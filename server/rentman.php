<?php
/**
 * FabEvent — lecture de Rentman depuis l'application (Paramètres → Importer depuis Rentman).
 *
 * La clé API Rentman est enregistrée ICI, sur le serveur, pour une base : elle n'est jamais renvoyée à
 * l'application ni synchronisée. L'application demande les collections Rentman page par page ; ce script
 * les lit avec la clé (lecture seule : rien n'est modifié dans Rentman). Réservé aux administrateurs de la base.
 *
 *   GET  ?action=status&ws=…                     → { configured, savedAt }
 *   POST ?action=key     {ws, key}               → vérifie la clé auprès de Rentman puis l'enregistre
 *   POST ?action=forget  {ws}                    → oublie la clé
 *   GET  ?action=get&ws=…&path=/contacts&offset=N → une page (300 fiches) : { status, data }
 *   GET  ?action=file&ws=…&url=…                 → un fichier Rentman (document, photo), tel quel
 */
ini_set('display_errors', '0');
require __DIR__ . '/_fabevent.php';
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('X-Robots-Tag: noindex, nofollow');

const RM_PAGE = 300;
/** chemins de l'API Rentman que l'application peut lire (rien d'autre ne passe) */
const RM_PATHS = ['statuses', 'contacts', 'contactpersons', 'folders', 'equipment', 'equipmentsetscontent', 'serialnumbers', 'stockmovements',
    'crew', 'crewmembers', 'vehicles', 'accessories', 'projecttypes', 'stocklocations', 'projects', 'subprojects', 'projectequipmentgroup',
    'projectequipment', 'projectfunctiongroups', 'projectfunctions', 'projectcrew', 'projectvehicles', 'costs', 'subrentals',
    'subrentalequipment', 'repairs', 'crewavailability', 'crewavailabilities', 'appointments', 'appointmentcrew', 'quotes', 'invoices',
    'files', 'factorgroups', 'factors', 'ledgercodes', 'tasks', 'payments'];

function rm_api(): string { return rtrim(getenv('FABEVENT_RENTMAN_API') ?: 'https://api.rentman.net', '/'); }

try { $db = fe_db(); } catch (Throwable $e) { fe_json(500, ['error' => 'storage']); }
$db->exec('CREATE TABLE IF NOT EXISTS secrets (ws TEXT NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(ws, k))');

$post = ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST';
fe_json_post();   // POST en JSON seulement : un autre site ne peut pas envoyer de formulaire ici
$b = $post ? (json_decode((string)file_get_contents('php://input'), true) ?: []) : [];
$ws = fe_ws($_GET['ws'] ?? ($b['ws'] ?? ''));
if (!$ws) fe_json(400, ['error' => 'bad_ws']);
$U = fe_session($ws);
if (!$U) fe_json(401, ['error' => 'auth']);
if (($U['role'] ?? '') !== 'admin') fe_json(403, ['error' => 'role']);

function rm_key(PDO $db, string $ws): string {
    $q = $db->prepare("SELECT v FROM secrets WHERE ws = ? AND k = 'rentman'");
    $q->execute([$ws]);
    return (string)($q->fetchColumn() ?: '');
}
/** appel GET à Rentman avec la clé ; [code http, corps] */
function rm_call(string $url, string $key, bool $auth = true): array {
    $ch = curl_init($url);
    $h = ['Accept: application/json'];
    if ($auth) $h[] = 'Authorization: Bearer ' . $key;
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 60, CURLOPT_CONNECTTIMEOUT => 10, CURLOPT_HTTPHEADER => $h,
        CURLOPT_FOLLOWLOCATION => false, CURLOPT_HEADER => false]);
    $raw = curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $type = (string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE);
    curl_close($ch);
    return [$code, $raw === false ? '' : (string)$raw, $type];
}

$action = (string)($_GET['action'] ?? '');

if ($action === 'status') {
    $q = $db->prepare("SELECT at FROM secrets WHERE ws = ? AND k = 'rentman'");
    $q->execute([$ws]);
    $at = $q->fetchColumn();
    fe_json(200, ['ok' => true, 'configured' => $at !== false, 'savedAt' => $at ?: null]);
}

if ($action === 'key' && $post) {
    $key = trim((string)($b['key'] ?? ''));
    if ($key === '' || strlen($key) > 4000 || preg_match('/\s/', $key)) fe_json(400, ['error' => 'bad_key', 'detail' => 'Clé vide ou invalide.']);
    [$code] = rm_call(rm_api() . '/statuses?limit=1', $key);
    if ($code === 401 || $code === 403) fe_json(400, ['error' => 'refused', 'detail' => 'Rentman refuse cette clé : vérifie-la (Rentman → Configuration → Extensions → API).']);
    if ($code !== 200) fe_json(502, ['error' => 'rentman', 'detail' => "Rentman ne répond pas correctement (erreur $code). Réessaie plus tard."]);
    $db->prepare("INSERT OR REPLACE INTO secrets (ws, k, v, at) VALUES (?, 'rentman', ?, ?)")->execute([$ws, $key, gmdate('c')]);
    fe_json(200, ['ok' => true]);
}

if ($action === 'forget' && $post) {
    $db->prepare("DELETE FROM secrets WHERE ws = ? AND k = 'rentman'")->execute([$ws]);
    fe_json(200, ['ok' => true]);
}

$key = rm_key($db, $ws);
if ($key === '') fe_json(400, ['error' => 'no_key', 'detail' => 'Aucune clé Rentman enregistrée pour cette base.']);

if ($action === 'get') {
    $path = trim((string)($_GET['path'] ?? ''), '/');
    if (!in_array($path, RM_PATHS, true)) fe_json(400, ['error' => 'bad_path']);
    $offset = max(0, (int)($_GET['offset'] ?? 0));
    [$code, $raw] = rm_call(rm_api() . '/' . $path . '?limit=' . RM_PAGE . '&offset=' . $offset, $key);
    $j = json_decode($raw, true);
    // la réponse de Rentman passe telle quelle (seulement ses fiches), avec son code
    fe_json(200, ['ok' => true, 'status' => $code, 'data' => is_array($j['data'] ?? null) ? $j['data'] : []]);
}

if ($action === 'file') {
    $url = (string)($_GET['url'] ?? '');
    $api = parse_url(rm_api());
    $u = parse_url(substr($url, 0, 1) === '/' ? rm_api() . $url : $url);
    $host = strtolower((string)($u['host'] ?? ''));
    // même machine ET même port que l'API (sinon un lien vers un autre service de la même adresse passerait)
    $port = fn(array $x) => (int)($x['port'] ?? ((($x['scheme'] ?? 'https') === 'http') ? 80 : 443));
    $isApi = $host === strtolower((string)($api['host'] ?? '')) && $port($u) === $port($api);
    // seulement Rentman et ses liens de stockage signés (jamais un autre site)
    $allowed = $isApi || preg_match('/(^|\.)rentman\.(net|io|nl|eu)$|\.amazonaws\.com$|\.cloudfront\.net$|\.blob\.core\.windows\.net$/', $host);
    if (!$allowed || !in_array($u['scheme'] ?? '', ['https', 'http'], true) || (($u['scheme'] ?? '') === 'http' && !getenv('FABEVENT_RENTMAN_API'))) fe_json(400, ['error' => 'bad_url']);
    $full = ($u['scheme'] ?? 'https') . '://' . $u['host'] . (isset($u['port']) ? ':' . $u['port'] : '') . ($u['path'] ?? '/') . (isset($u['query']) ? '?' . $u['query'] : '');
    [$code, $raw, $type] = rm_call($full, $key, false);
    if (($code === 401 || $code === 403) && $isApi) [$code, $raw, $type] = rm_call($full, $key, true);
    if ($code !== 200) fe_json(502, ['error' => 'file', 'status' => $code]);
    if (strlen($raw) > 25 * 1024 * 1024) fe_json(413, ['error' => 'too_big']);
    // relayé tel quel mais jamais exécutable sur l'adresse de l'appli : HTML, SVG, XML, scripts… deviennent un fichier
    // binaire, toujours en pièce jointe, et la page est isolée (CSP sandbox) même ouverte directement.
    $t = preg_match('#^[\w.+-]+/[\w.+-]+#', $type, $m) ? strtolower($m[0]) : 'application/octet-stream';
    $safe = preg_match('#^(image/(jpeg|png|gif|webp|avif|bmp|heic|heif|tiff)|application/pdf|text/plain|text/csv|video/[\w.+-]+|audio/[\w.+-]+|application/(zip|msword|vnd\.[\w.+-]+|octet-stream))$#', $t);
    header('Content-Type: ' . ($safe ? $t : 'application/octet-stream'));
    header('Content-Disposition: attachment');
    header("Content-Security-Policy: sandbox; default-src 'none'");
    header('Content-Length: ' . strlen($raw));
    echo $raw;
    exit;
}

fe_json(400, ['error' => 'unknown_action']);
