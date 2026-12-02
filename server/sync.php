<?php
/**
 * FabEvent — serveur de synchronisation (à déposer sur l'hébergement, ex. /fabevent/api/sync.php).
 *
 * - Accès : session FabEvent (auth.php, comptes de l'application) sur la base demandée ; rôles admin / entrepôt.
 * - FabEvent est autonome : aucune dépendance aux pages internes du site (voir _fabevent.php).
 * - Stockage : une base SQLite dans un dossier privé (hors du web quand c'est possible).
 * - Chaque enregistrement garde sa dernière version ; en cas de conflit, la plus récente l'emporte.
 *
 * Actions :
 *   POST ?action=push  {ws, changes:[{t, id, d|null, u}]}  → enregistre les modifications d'un appareil
 *   GET  ?action=pull&ws=…&since=N                         → modifications reçues depuis N
 *   POST ?action=next  {ws, key, min}                      → numéro suivant (factures sans doublon)
 *   GET  ?action=ping                                       → vérifie la connexion
 *   GET  ?action=gen&ws=…                                   → génération de la base (date de sa création)
 *
 * Génération : une base supprimée puis recréée sous le même identifiant est une NOUVELLE base. Un appareil qui garde
 * une copie de l'ancienne l'efface (au lieu d'afficher ou de renvoyer ses anciennes données) ; un envoi qui porte une
 * autre génération est refusé (409).
 */
ini_set('display_errors', '0');
require __DIR__ . '/_fabevent.php';   // connexion avec les comptes FabEvent (aucune dépendance aux pages internes)

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('X-Robots-Tag: noindex, nofollow');

function out(int $status, array $data): void { fe_json($status, $data); }

const TABLES = ['contacts', 'categories', 'equipment', 'projects', 'subprojects', 'lines', 'people', 'crew', 'vehicles',
    'vehicleAssignments', 'docs', 'settings', 'units', 'repairs', 'inspections', 'subrentals', 'costs', 'unavailability',
    'files', 'transfers', 'appointments', 'checklists', 'crewRequests', 'users',
    'notifications', 'mails', 'purchaseOrders', 'tasks', 'plans', 'ownerBlocks', 'ownerPortals'];

function ws_of($v): string {
    $w = fe_ws($v);
    if (!$w) out(400, ['error' => 'bad_ws']);
    return $w;
}

try {
    $db = fe_db();
} catch (Throwable $e) {
    out(500, ['error' => 'storage', 'detail' => 'SQLite indisponible sur l\'hébergement']);
}

// la base demandée (paramètre ws, ou dans le corps JSON) : il faut une session FabEvent sur CETTE base
$rawBody = ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST' ? (string)file_get_contents('php://input') : '';
$wsReq = $_GET['ws'] ?? ((json_decode($rawBody, true) ?: [])['ws'] ?? '');
// base supprimée du serveur : l'appareil efface sa copie (rien n'est renvoyé au serveur)
if (fe_base_deleted(ws_of($wsReq))) out(410, ['error' => 'deleted']);
$U = fe_require(ws_of($wsReq));
$space = FE_SPACE;

$action = $_GET['action'] ?? '';

/** génération de la base : date de création par l'administrateur ('' pour une base plus ancienne, sans fiche) */
function base_gen(string $w): string {
    $q = fe_db()->prepare('SELECT created FROM bases WHERE ws = ?');
    $q->execute([$w]);
    return (string)($q->fetchColumn() ?: '');
}
$GEN = base_gen(ws_of($wsReq));

if ($action === 'gen') out(200, ['gen' => $GEN]);
if ($action === 'ping') out(200, ['ok' => true, 'user' => (string)($U['email'] ?? ''), 'ws' => (string)$U['ws']]);

function body(): array {
    global $rawBody;
    $raw = $rawBody;
    if (strlen($raw) > 40 * 1024 * 1024) out(413, ['error' => 'too_big']);
    $j = json_decode($raw, true);
    if (!is_array($j)) out(400, ['error' => 'bad_request']);
    return $j;
}

if ($action === 'push' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $b = body();
    $key = $space . '/' . ws_of($b['ws'] ?? '');
    // copie d'une ancienne base du même nom (supprimée puis recréée) : rien n'est écrit
    if (isset($b['gen']) && (string)$b['gen'] !== $GEN) out(409, ['error' => 'gen', 'gen' => $GEN]);
    $changes = is_array($b['changes'] ?? null) ? array_slice($b['changes'], 0, 500) : [];
    $get = $db->prepare('SELECT u FROM changes WHERE space = ? AND tbl = ? AND id = ?');
    $put = $db->prepare('INSERT OR REPLACE INTO changes (space, tbl, id, data, u, who) VALUES (?, ?, ?, ?, ?, ?)');
    $applied = 0; $skipped = 0; $own = null;
    $db->exec('BEGIN IMMEDIATE');
    try {
        foreach ($changes as $c) {
            $t = (string)($c['t'] ?? ''); $id = (string)($c['id'] ?? ''); $u = (string)($c['u'] ?? '');
            if (!in_array($t, TABLES, true) || $id === '' || strlen($id) > 100 || $u === '' || strlen($u) > 40) continue;
            $get->execute([$key, $t, $id]);
            $old = $get->fetchColumn();
            // la version la plus récente l'emporte
            if ($old !== false && strcmp((string)$old, $u) > 0) { $skipped++; continue; }
            $data = array_key_exists('d', $c) && $c['d'] !== null ? json_encode($c['d'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) : null;
            $put->execute([$key, $t, $id, $data, $u, (string)($U['email'] ?? '')]);
            $applied++;
            // comptes v2 : TON compte (ta propre fiche) — mot de passe ou MFA changés dans l'application → compte global.
            // La fiche de quelqu'un d'autre ne touche jamais à son compte (un administrateur de base ne prend pas un compte).
            if ($t === 'users' && $id === (string)$U['id'] && is_array($c['d'] ?? null)) $own = $c['d'];
        }
        $db->exec('COMMIT');
        if (!empty($own) && strtolower((string)($own['email'] ?? '')) === strtolower((string)($U['email'] ?? ''))) {
            $f = [];
            if (!empty($own['passHash']) && !empty($own['salt']) && (string)$own['passHash'] !== (string)(fe_account((string)$own['email'])['pass'] ?? '')) { $f['salt'] = (string)$own['salt']; $f['pass'] = (string)$own['passHash']; }
            $f['totp'] = !empty($own['totpOn']) && !empty($own['totpSecret']) ? (string)$own['totpSecret'] : null;
            $f['totp_on'] = $f['totp'] ? 1 : 0;
            fe_account_save((string)$own['email'], $f);
        }
    } catch (Throwable $e) {
        $db->exec('ROLLBACK');
        out(500, ['error' => 'write']);
    }
    out(200, ['ok' => true, 'applied' => $applied, 'skipped' => $skipped, 'gen' => $GEN]);
}

if ($action === 'pull') {
    $key = $space . '/' . ws_of($_GET['ws'] ?? '');
    $since = max(0, (int)($_GET['since'] ?? 0));
    $limit = 1000;
    $q = $db->prepare('SELECT seq, tbl, id, data, u FROM changes WHERE space = ? AND seq > ? ORDER BY seq LIMIT ' . $limit);
    $q->execute([$key, $since]);
    $rows = $q->fetchAll(PDO::FETCH_ASSOC);
    $seq = $since;
    $changes = [];
    foreach ($rows as $r) {
        $seq = (int)$r['seq'];
        $changes[] = ['t' => $r['tbl'], 'id' => $r['id'], 'd' => $r['data'] === null ? null : json_decode($r['data'], true), 'u' => $r['u']];
    }
    out(200, ['changes' => $changes, 'seq' => $seq, 'more' => count($rows) === $limit, 'gen' => $GEN]);
}

if ($action === 'next' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $b = body();
    $space_ws = $space . '/' . ws_of($b['ws'] ?? '');
    $k = (string)($b['key'] ?? '');
    if (!preg_match('/^[A-Z]{1,3}-\d{4}$/', $k)) out(400, ['error' => 'bad_key']);
    $min = max(1, (int)($b['min'] ?? 1));
    $db->exec('BEGIN IMMEDIATE');
    $g = $db->prepare('SELECT n FROM counters WHERE space = ? AND k = ?');
    $g->execute([$space_ws, $k]);
    $cur = (int)($g->fetchColumn() ?: 0);
    $n = max($cur + 1, $min);
    $db->prepare('INSERT OR REPLACE INTO counters (space, k, n) VALUES (?, ?, ?)')->execute([$space_ws, $k, $n]);
    $db->exec('COMMIT');
    out(200, ['n' => $n]);
}

out(400, ['error' => 'unknown_action']);
