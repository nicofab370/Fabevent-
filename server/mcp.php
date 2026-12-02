<?php
/**
 * FabEvent — serveur MCP (Model Context Protocol) : une IA (Claude, ChatGPT, tout client MCP) consulte la base
 * et, si le jeton le permet, crée des projets, des contacts, ajoute du matériel et des postes.
 *
 * Connexion de l'IA : adresse de ce fichier (ex. https://mon-site/fabevent/api/mcp.php) avec un jeton créé dans
 * FabEvent (Paramètres → Connecter une IA), envoyé en « Authorization: Bearer … » ou dans l'adresse (?key=…).
 * Un jeton = une base ; « lecture » ou « lecture et écriture » ; supprimable à tout moment.
 * Ce que l'IA écrit passe par la synchronisation (comme un appareil de plus) : chaque appareil le reçoit.
 * Les secrets (mots de passe, jetons des liens publics, comptes) ne sont jamais lus par l'IA.
 *
 * Protocole : MCP « Streamable HTTP » sans état — POST d'un message JSON-RPC 2.0, réponse JSON.
 *
 * Gestion des jetons (session FabEvent d'un administrateur de la base, depuis l'application) :
 *   GET  ?action=tokens&ws=…                     → liste (sans les jetons eux-mêmes)
 *   POST ?action=create {ws, label, write}        → crée un jeton (affiché une seule fois)
 *   POST ?action=revoke {ws, id}                  → le supprime
 */
ini_set('display_errors', '0');
require __DIR__ . '/_fabevent.php';
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('X-Robots-Tag: noindex, nofollow');

const MCP_VERSION = '2025-06-18';
const MCP_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
/** tables que l'IA peut lire (jamais : comptes, mails, liens publics des propriétaires, demandes de dispo) */
const MCP_READ = ['contacts', 'categories', 'equipment', 'projects', 'subprojects', 'lines', 'people', 'crew', 'vehicles',
    'vehicleAssignments', 'docs', 'units', 'repairs', 'subrentals', 'costs', 'unavailability', 'transfers', 'appointments',
    'tasks', 'purchaseOrders', 'files'];
const MCP_RESERVING = ['demande', 'brouillon', 'option', 'confirme', 'en_cours', 'execute'];
const MCP_STATUS = ['demande', 'brouillon', 'option', 'confirme', 'en_cours', 'execute', 'termine', 'annule'];

try { $db = fe_db(); } catch (Throwable $e) { fe_json(500, ['error' => 'storage']); }
$db->exec('CREATE TABLE IF NOT EXISTS mcp_tokens (h TEXT PRIMARY KEY, ws TEXT NOT NULL, label TEXT NOT NULL, write INTEGER NOT NULL DEFAULT 0,
    created TEXT NOT NULL, by TEXT, used TEXT)');

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$action = (string)($_GET['action'] ?? '');

/* ---------------- gestion des jetons (depuis l'application) ---------------- */

if ($action !== '') {
    fe_json_post();   // gestion des jetons : POST en JSON seulement (pas de formulaire envoyé par un autre site)
    $b = $method === 'POST' ? (json_decode((string)file_get_contents('php://input'), true) ?: []) : [];
    $ws = fe_ws($_GET['ws'] ?? ($b['ws'] ?? ''));
    if (!$ws) fe_json(400, ['error' => 'bad_ws']);
    $U = fe_session($ws);
    if (!$U) fe_json(401, ['error' => 'auth']);
    if (($U['role'] ?? '') !== 'admin') fe_json(403, ['error' => 'role']);
    if ($action === 'tokens') {
        $q = $db->prepare('SELECT h, label, write, created, by, used FROM mcp_tokens WHERE ws = ? ORDER BY created');
        $q->execute([$ws]);
        $out = [];
        foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $r) $out[] = ['id' => substr($r['h'], 0, 16), 'label' => $r['label'], 'write' => (bool)$r['write'], 'created' => $r['created'], 'by' => $r['by'], 'used' => $r['used']];
        fe_json(200, ['ok' => true, 'tokens' => $out]);
    }
    if ($action === 'create' && $method === 'POST') {
        $label = trim(preg_replace('/\s+/', ' ', (string)($b['label'] ?? '')));
        if ($label === '' || mb_strlen($label) > 60) fe_json(400, ['error' => 'bad_label', 'detail' => 'Donne un nom au jeton (60 caractères au plus).']);
        $n = $db->prepare('SELECT COUNT(*) FROM mcp_tokens WHERE ws = ?');
        $n->execute([$ws]);
        if ((int)$n->fetchColumn() >= 20) fe_json(400, ['error' => 'too_many', 'detail' => '20 jetons au plus par base : supprime ceux qui ne servent plus.']);
        $tok = 'fem_' . bin2hex(random_bytes(24));
        $db->prepare('INSERT INTO mcp_tokens (h, ws, label, write, created, by) VALUES (?, ?, ?, ?, ?, ?)')
            ->execute([hash('sha256', $tok), $ws, $label, empty($b['write']) ? 0 : 1, gmdate('c'), (string)($U['email'] ?? '')]);
        fe_json(200, ['ok' => true, 'token' => $tok]);
    }
    if ($action === 'revoke' && $method === 'POST') {
        $id = (string)($b['id'] ?? '');
        if (!preg_match('/^[a-f0-9]{16}$/', $id)) fe_json(400, ['error' => 'bad_id']);
        $db->prepare('DELETE FROM mcp_tokens WHERE ws = ? AND substr(h, 1, 16) = ?')->execute([$ws, $id]);
        fe_json(200, ['ok' => true]);
    }
    fe_json(400, ['error' => 'unknown_action']);
}

/* ---------------- point d'accès MCP ---------------- */

if ($method === 'OPTIONS') { header('Allow: POST, OPTIONS'); http_response_code(204); exit; }
// pas de flux d'événements (SSE) : le serveur ne fait que répondre
if ($method !== 'POST') { header('Allow: POST'); fe_json(405, ['error' => 'POST seulement (serveur MCP FabEvent)']); }

/** jeton de l'IA : en-tête Authorization (selon l'hébergement, il arrive sous un autre nom) ou ?key= */
function mcp_bearer(): string {
    $h = (string)($_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
    if ($h === '' && function_exists('getallheaders')) foreach (getallheaders() as $k => $v) if (strtolower($k) === 'authorization') $h = (string)$v;
    if (preg_match('/^Bearer\s+(\S+)$/i', trim($h), $m)) return $m[1];
    return (string)($_GET['key'] ?? '');
}
$tok = mcp_bearer();
$T = null;
if (preg_match('/^fem_[a-f0-9]{48}$/', $tok)) {
    $q = $db->prepare('SELECT * FROM mcp_tokens WHERE h = ?');
    $q->execute([hash('sha256', $tok)]);
    $T = $q->fetch(PDO::FETCH_ASSOC) ?: null;
}
if (!$T || fe_base_deleted((string)$T['ws'])) {
    header('WWW-Authenticate: Bearer realm="FabEvent"');
    fe_json(401, ['jsonrpc' => '2.0', 'id' => null, 'error' => ['code' => -32001, 'message' => 'Jeton FabEvent manquant ou supprimé (Paramètres → Connecter une IA).']]);
}
$WS = (string)$T['ws'];
$KEY = fe_key($WS);
$WRITE = (bool)$T['write'];
$WHO = 'IA : ' . $T['label'];
// dernière utilisation (au plus une écriture par minute)
if (substr((string)$T['used'], 0, 16) !== gmdate('Y-m-d\TH:i')) $db->prepare('UPDATE mcp_tokens SET used = ? WHERE h = ?')->execute([gmdate('Y-m-d\TH:i:s\Z'), $T['h']]);

/* ---------------- lecture et écriture des fiches ---------------- */

$CACHE = [];
/** toutes les fiches d'une table (version la plus récente, sans les supprimées) */
function rows(string $t): array {
    global $db, $KEY, $CACHE;
    if (isset($CACHE[$t])) return $CACHE[$t];
    $q = $db->prepare('SELECT data FROM changes WHERE space = ? AND tbl = ? AND data IS NOT NULL');
    $q->execute([$KEY, $t]);
    $out = [];
    foreach ($q->fetchAll(PDO::FETCH_COLUMN) as $d) { $r = json_decode((string)$d, true); if (is_array($r) && isset($r['id'])) $out[(string)$r['id']] = $r; }
    return $CACHE[$t] = $out;
}
function row(string $t, string $id): ?array { return rows($t)[$id] ?? null; }
function settings(): array { return row('settings', 'main') ?? []; }
function now_ms(): string { return gmdate('Y-m-d\TH:i:s') . sprintf('.%03dZ', (int)(fmod(microtime(true), 1) * 1000)); }
function new_id(): string {
    $b = random_bytes(16);
    $b[6] = chr((ord($b[6]) & 0x0f) | 0x40); $b[8] = chr((ord($b[8]) & 0x3f) | 0x80);
    return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4));
}
/** enregistre une fiche comme le ferait un appareil (les autres appareils la reçoivent à la prochaine synchro) */
function put(string $t, array $r): array {
    global $db, $KEY, $WHO, $CACHE;
    $now = now_ms();
    $r['id'] = $r['id'] ?? new_id();
    $r['createdAt'] = $r['createdAt'] ?? $now;
    $r['updatedAt'] = $now;
    $db->prepare('INSERT OR REPLACE INTO changes (space, tbl, id, data, u, who) VALUES (?, ?, ?, ?, ?, ?)')
        ->execute([$KEY, $t, (string)$r['id'], json_encode($r, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $now, $WHO]);
    unset($CACHE[$t]);
    return $r;
}
/** retire les secrets et les gros contenus d'une fiche avant de la montrer à l'IA */
function clean($v) {
    if (!is_array($v)) return $v;
    $out = [];
    foreach ($v as $k => $x) {
        if (is_string($k) && preg_match('/token|password|passhash|salt|secret|^blob$|^photo$|^signature|^publichtml$|dataurl/i', $k)) continue;
        $out[$k] = clean($x);
    }
    return $out;
}

/* ---------------- petits outils ---------------- */

class ToolError extends Exception {}
function fail(string $m) { throw new ToolError($m); }
function norm(string $s): string {
    $s = mb_strtolower(trim($s));
    $t = @iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $s);
    return $t !== false && $t !== '' ? $t : $s;
}
function hit(string $q, array $fields): bool {
    $hay = norm(implode(' ', array_map(fn($x) => is_scalar($x) ? (string)$x : '', $fields)));
    foreach (preg_split('/\s+/', norm($q)) as $w) if ($w !== '' && strpos($hay, $w) === false) return false;
    return true;
}
/** date « 2026-06-14 » ou « 2026-06-14T09:30 » → format de FabEvent ; $time = heure si la date est seule */
function dt($v, string $time, string $field): string {
    $s = trim((string)$v);
    if (preg_match('/^(\d{4}-\d\d-\d\d)$/', $s)) return "$s" . 'T' . $time;
    if (preg_match('/^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d)/', $s, $m)) return $m[1] . 'T' . $m[2];
    fail("$field : date attendue au format AAAA-MM-JJ ou AAAA-MM-JJTHH:MM (reçu « $s »).");
}
function overlaps(string $a1, string $a2, string $b1, string $b2): bool { return $a1 < $b2 && $b1 < $a2; }
function money($n): float { return round((float)$n, 2); }
function contact_name(?string $id): ?string { if (!$id) return null; $c = row('contacts', $id); return $c ? (string)($c['company'] ?? '') : null; }
function person_name(?string $id): ?string { if (!$id) return null; $p = row('people', $id); return $p ? (string)($p['name'] ?? '') : null; }
/** un projet par identifiant ou par numéro (P-2026-004) */
function find_project($ref): array {
    $ref = trim((string)$ref);
    if ($ref === '') fail('Indique le projet (identifiant ou numéro, ex. P-2026-004).');
    if ($p = row('projects', $ref)) return $p;
    foreach (rows('projects') as $p) if (strcasecmp((string)($p['number'] ?? ''), $ref) === 0) return $p;
    fail("Projet « $ref » introuvable. Utilise l'outil chercher pour trouver son identifiant.");
}
function subs_of(string $pid): array {
    $s = array_values(array_filter(rows('subprojects'), fn($x) => ($x['projectId'] ?? '') === $pid));
    usort($s, fn($a, $b) => ((int)($a['order'] ?? 0)) <=> ((int)($b['order'] ?? 0)));
    return $s;
}
function pick_sub(array $p, $subId): array {
    $subs = subs_of((string)$p['id']);
    if ($subId) { foreach ($subs as $s) if ($s['id'] === $subId) return $s; fail('Ce sous-projet n\'appartient pas au projet.'); }
    if (!$subs) fail('Ce projet n\'a pas de sous-projet.');
    return $subs[0];
}
function block(array $sp): array {
    $a = (string)($sp['start'] ?? ''); $b = (string)($sp['end'] ?? '');
    if (!empty($sp['prepStart']) && $sp['prepStart'] < $a) $a = (string)$sp['prepStart'];
    if (!empty($sp['returnEnd']) && $sp['returnEnd'] > $b) $b = (string)$sp['returnEnd'];
    return [$a, $b];
}
function is_vkit(?array $e): bool { return $e && !empty($e['isKit']) && ($e['kitType'] ?? '') !== 'fixe' && !empty($e['kitItems']); }

/**
 * Disponibilité d'un article sur une période (même règle que l'application, sans le détail par dépôt) :
 * stock moins le pic des réservations (projets non annulés, réparations ouvertes, blocages des propriétaires,
 * sous-locations reçues en plus). Un kit = ce que permettent ses composants.
 */
function availability(array $e, string $from, string $to, int $depth = 0): array {
    $eq = rows('equipment');
    if (is_vkit($e) && $depth < 4) {
        $min = PHP_INT_MAX; $by = [];
        foreach ($e['kitItems'] as $k) {
            $c = $eq[$k['equipmentId']] ?? null;
            if (!$c) return ['stock' => 0, 'available' => 0, 'uses' => []];
            $a = availability($c, $from, $to, $depth + 1);
            $min = min($min, intdiv(max(0, $a['available']), max(1, (int)$k['qty'])));
            $by = array_merge($by, $a['uses']);
        }
        return ['stock' => null, 'available' => $min === PHP_INT_MAX ? 0 : $min, 'uses' => $by, 'kit' => true];
    }
    $id = (string)$e['id'];
    $res = [];
    $subs = rows('subprojects');
    $lines = rows('lines');
    $kitLines = [];
    foreach ($lines as $l) if (!empty($l['parentLineId']) && !empty($l['kitPart'])) $kitLines[$l['parentLineId']] = true;
    $add = function (string $eqId, float $qty, array $l, array $sp, int $d) use (&$add, &$res, $eq, $id) {
        $x = $eq[$eqId] ?? null;
        if (!$x || $d > 4 || !empty($x['accessoryOnly'])) return;
        if (is_vkit($x)) { foreach ($x['kitItems'] as $k) $add((string)$k['equipmentId'], $k['qty'] * $qty, $l, $sp, $d + 1); return; }
        if ($eqId !== $id) return;
        [$a, $b] = block($sp);
        $p = row('projects', (string)$sp['projectId']);
        $res[] = ['qty' => $qty, 'start' => $a, 'end' => ($x['kind'] ?? '') === 'vente' ? '9999-12-31T23:59' : $b,
            'what' => 'projet ' . trim(($p['number'] ?? '') . ' ' . ($p['name'] ?? '')), 'projectId' => $sp['projectId'], 'status' => $sp['status'] ?? ''];
    };
    foreach ($lines as $l) {
        if (empty($l['equipmentId']) || !empty($l['optional'])) continue;
        $sp = $subs[$l['subprojectId'] ?? ''] ?? null;
        if (!$sp || !in_array($sp['status'] ?? '', MCP_RESERVING, true)) continue;
        if (!empty($l['kitPart']) && !empty($l['parentLineId'])) {
            $parent = $lines[$l['parentLineId']] ?? null;
            $pk = $parent ? ($eq[$parent['equipmentId'] ?? ''] ?? null) : null;
            if ($pk && !empty($pk['isKit']) && ($pk['kitType'] ?? '') === 'fixe') continue;
        }
        if (is_vkit($eq[$l['equipmentId']] ?? null) && isset($kitLines[$l['id']])) continue;
        if (($eq[$l['equipmentId']]['kind'] ?? '') === 'vente' && !empty($l['consumed'])) continue;
        $add((string)$l['equipmentId'], (float)$l['qty'], $l, $sp, 0);
    }
    foreach ($eq as $k) {
        if (empty($k['isKit']) || ($k['kitType'] ?? '') !== 'fixe' || !empty($k['archived'])) continue;
        foreach ($k['kitItems'] ?? [] as $it) if ($it['equipmentId'] === $id && $k['quantity'] > 0)
            $res[] = ['qty' => $it['qty'] * $k['quantity'], 'start' => '1970-01-01T00:00', 'end' => '9999-12-31T23:59', 'what' => 'monté dans le kit ' . $k['name']];
    }
    foreach (rows('repairs') as $r) if (($r['equipmentId'] ?? '') === $id && ($r['status'] ?? '') === 'ouvert')
        $res[] = ['qty' => (float)$r['qty'], 'start' => (string)$r['start'], 'end' => (string)($r['end'] ?: '9999-12-31T23:59'), 'what' => 'en réparation'];
    foreach (rows('ownerBlocks') as $b) foreach ($b['lines'] ?? [] as $l) if (($l['equipmentId'] ?? '') === $id && $l['qty'] > 0)
        $res[] = ['qty' => (float)$l['qty'], 'start' => (string)$b['start'], 'end' => (string)$b['end'], 'what' => 'bloqué par son propriétaire'];
    foreach (rows('subrentals') as $s) if (in_array($s['status'] ?? '', ['confirme', 'recu'], true)) foreach ($s['lines'] ?? [] as $l) if (($l['equipmentId'] ?? '') === $id)
        $res[] = ['qty' => -(float)$l['qty'], 'start' => (string)$s['start'], 'end' => (string)$s['end'], 'what' => 'sous-location reçue'];
    $in = array_values(array_filter($res, fn($r) => overlaps($r['start'], $r['end'], $from, $to)));
    $times = [$from];
    foreach ($in as $r) { if ($r['start'] > $from && $r['start'] < $to) $times[] = $r['start']; if ($r['qty'] < 0 && $r['end'] > $from && $r['end'] < $to) $times[] = $r['end']; }
    $peak = $in ? -INF : 0;
    foreach ($times as $t) { $n = 0; foreach ($in as $r) if ($r['start'] <= $t && $t < $r['end']) $n += $r['qty']; $peak = max($peak, $n); }
    $stock = (float)($e['quantity'] ?? 0);
    return ['stock' => $stock, 'available' => (int)floor($stock - $peak), 'uses' => $in];
}

/** numéro de projet suivant (même compteur que l'application : pas de doublon entre appareils) */
function next_project_number(): string {
    global $db, $KEY;
    $y = gmdate('Y');
    $k = "P-$y";
    $max = 0;
    foreach (rows('projects') as $p) if (preg_match('/^P-' . $y . '-(\d+)$/', (string)($p['number'] ?? ''), $m)) $max = max($max, (int)$m[1]);
    $max = max($max, (int)((settings()['counters'] ?? [])[$k] ?? 0));
    $db->exec('BEGIN IMMEDIATE');
    $g = $db->prepare('SELECT n FROM counters WHERE space = ? AND k = ?');
    $g->execute([$KEY, $k]);
    $n = max((int)($g->fetchColumn() ?: 0) + 1, $max + 1);
    $db->prepare('INSERT OR REPLACE INTO counters (space, k, n) VALUES (?, ?, ?)')->execute([$KEY, $k, $n]);
    $db->exec('COMMIT');
    return sprintf('%s-%03d', $k, $n);
}

/* ---------------- résumés renvoyés à l'IA ---------------- */

function eq_brief(array $e): array {
    $cat = !empty($e['categoryId']) ? row('categories', (string)$e['categoryId']) : null;
    return array_filter(['id' => $e['id'], 'nom' => $e['name'] ?? '', 'code' => $e['code'] ?? null, 'categorie' => $cat['name'] ?? null,
        'stock' => $e['quantity'] ?? 0, 'prix_jour' => $e['dailyPrice'] ?? 0, 'kit' => !empty($e['isKit']) ?: null,
        'vente' => ($e['kind'] ?? '') === 'vente' ?: null, 'archive' => !empty($e['archived']) ?: null], fn($v) => $v !== null);
}
function project_brief(array $p): array {
    return array_filter(['id' => $p['id'], 'numero' => $p['number'] ?? '', 'nom' => $p['name'] ?? '', 'statut' => $p['status'] ?? '',
        'debut' => $p['start'] ?? '', 'fin' => $p['end'] ?? '', 'client' => contact_name($p['clientId'] ?? null),
        'lieu' => contact_name($p['venueId'] ?? null) ?? ($p['venue'] ?? null)], fn($v) => $v !== null && $v !== '');
}
function crew_brief(array $c): array {
    $p = row('projects', (string)($c['projectId'] ?? ''));
    return array_filter(['id' => $c['id'], 'fonction' => $c['function'] ?? '', 'debut' => $c['start'] ?? '', 'fin' => $c['end'] ?? '',
        'technicien' => person_name($c['personId'] ?? null) ?? 'À POURVOIR', 'technicien_id' => $c['personId'] ?? null,
        'tarif_client' => $c['rate'] ?? 0, 'unite' => $c['rateUnit'] ?? 'jour', 'final' => !empty($c['final']),
        'projet' => $p ? trim(($p['number'] ?? '') . ' ' . ($p['name'] ?? '')) : null, 'projet_id' => $c['projectId'] ?? null,
        'sous_projet_id' => $c['subprojectId'] ?? null], fn($v) => $v !== null);
}

/* ---------------- outils ---------------- */

const TABLE_FR = ['contacts' => 'contacts', 'materiel' => 'equipment', 'projets' => 'projects', 'equipe' => 'people', 'vehicules' => 'vehicles',
    'categories' => 'categories', 'documents' => 'docs', 'sous_projets' => 'subprojects', 'lignes' => 'lines', 'postes' => 'crew',
    'unites' => 'units', 'reparations' => 'repairs', 'sous_locations' => 'subrentals', 'couts' => 'costs', 'indisponibilites' => 'unavailability',
    'transferts' => 'transfers', 'rendez_vous' => 'appointments', 'taches' => 'tasks', 'bons_de_commande' => 'purchaseOrders', 'fichiers' => 'files'];

function tools(): array {
    global $WRITE;
    $date = ['type' => 'string', 'description' => 'AAAA-MM-JJ ou AAAA-MM-JJTHH:MM'];
    $t = [
        ['name' => 'chercher', 'title' => 'Chercher dans FabEvent',
            'description' => 'Cherche des contacts (clients, lieux, fournisseurs), du matériel, des projets, des membres de l\'équipe ou des véhicules par mots (nom, numéro, code, ville…). Renvoie leurs identifiants, à utiliser dans les autres outils.',
            'inputSchema' => ['type' => 'object', 'properties' => [
                'texte' => ['type' => 'string', 'description' => 'mots à chercher (vide = tout)'],
                'type' => ['type' => 'string', 'enum' => ['contacts', 'materiel', 'projets', 'equipe', 'vehicules'], 'description' => 'limiter à un type'],
                'limite' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 200, 'default' => 30]]]],
        ['name' => 'projets', 'title' => 'Projets sur une période',
            'description' => 'Liste les projets qui ont lieu sur une période (par défaut : à partir d\'aujourd\'hui, 60 jours), avec numéro, statut, dates, client et lieu.',
            'inputSchema' => ['type' => 'object', 'properties' => ['du' => $date, 'au' => $date,
                'statut' => ['type' => 'string', 'enum' => MCP_STATUS], 'client_id' => ['type' => 'string']]]],
        ['name' => 'projet', 'title' => 'Détail d\'un projet',
            'description' => 'Tout un projet : client, lieu, sous-projets avec leurs horaires, lignes de matériel (quantités, prix, remises), postes de l\'équipe (pourvus ou à pourvoir), coûts, documents (devis, factures avec totaux).',
            'inputSchema' => ['type' => 'object', 'required' => ['projet'], 'properties' => ['projet' => ['type' => 'string', 'description' => 'identifiant ou numéro (P-2026-004)']]]],
        ['name' => 'disponibilite', 'title' => 'Disponibilité du matériel',
            'description' => 'Combien d\'exemplaires d\'un article sont libres sur une période, et quels projets, réparations ou blocages les occupent. Un kit : ce que permettent ses composants.',
            'inputSchema' => ['type' => 'object', 'required' => ['materiel', 'du', 'au'], 'properties' => [
                'materiel' => ['type' => 'string', 'description' => 'identifiant de l\'article (outil chercher)'], 'du' => $date, 'au' => $date]]],
        ['name' => 'planning_equipe', 'title' => 'Planning de l\'équipe',
            'description' => 'Postes de l\'équipe sur une période (fonction, horaires, technicien ou « À POURVOIR », projet), et indisponibilités des techniciens.',
            'inputSchema' => ['type' => 'object', 'properties' => ['du' => $date, 'au' => $date,
                'personne_id' => ['type' => 'string'], 'a_pourvoir' => ['type' => 'boolean', 'description' => 'seulement les postes sans technicien']]]],
        ['name' => 'fiche', 'title' => 'Lire une fiche',
            'description' => 'Une fiche complète (contact, article, technicien, véhicule, document, réparation…) par son identifiant. Les mots de passe et jetons ne sont jamais renvoyés.',
            'inputSchema' => ['type' => 'object', 'required' => ['type', 'id'], 'properties' => [
                'type' => ['type' => 'string', 'enum' => array_keys(TABLE_FR)], 'id' => ['type' => 'string']]]],
        ['name' => 'parametres', 'title' => 'Réglages utiles',
            'description' => 'Société, dépôts, fonctions de l\'équipe avec leur tarif, types de projets, taux de TVA : pour choisir les bonnes valeurs avant de créer.',
            'inputSchema' => ['type' => 'object', 'properties' => new stdClass()]],
    ];
    if ($WRITE) $t = array_merge($t, [
        ['name' => 'creer_contact', 'title' => 'Créer un contact',
            'description' => 'Crée un client, un lieu ou un fournisseur. Vérifie d\'abord avec chercher qu\'il n\'existe pas déjà.',
            'inputSchema' => ['type' => 'object', 'required' => ['societe'], 'properties' => [
                'societe' => ['type' => 'string', 'description' => 'nom de la société ou de la personne'],
                'type' => ['type' => 'string', 'enum' => ['client', 'lieu', 'fournisseur'], 'default' => 'client'],
                'prenom' => ['type' => 'string'], 'nom' => ['type' => 'string'], 'email' => ['type' => 'string'], 'telephone' => ['type' => 'string'],
                'adresse' => ['type' => 'string'], 'code_postal' => ['type' => 'string'], 'ville' => ['type' => 'string'], 'pays' => ['type' => 'string'],
                'tva' => ['type' => 'string', 'description' => 'numéro de TVA'], 'notes' => ['type' => 'string']]]],
        ['name' => 'creer_projet', 'title' => 'Créer un projet',
            'description' => 'Crée un projet (numéro attribué automatiquement) avec un premier sous-projet « Principal ». Statut « brouillon » par défaut. Sans heure : 08:00 au début, 23:00 à la fin.',
            'inputSchema' => ['type' => 'object', 'required' => ['nom', 'debut', 'fin'], 'properties' => [
                'nom' => ['type' => 'string'], 'debut' => $date, 'fin' => $date,
                'client_id' => ['type' => 'string'], 'lieu_id' => ['type' => 'string', 'description' => 'contact de type lieu'],
                'lieu' => ['type' => 'string', 'description' => 'lieu en texte libre, si ce n\'est pas un contact'],
                'statut' => ['type' => 'string', 'enum' => MCP_STATUS, 'default' => 'brouillon'], 'notes' => ['type' => 'string'],
                'type_projet' => ['type' => 'string'], 'reference_client' => ['type' => 'string', 'description' => 'ex. n° de bon de commande']]]],
        ['name' => 'ajouter_materiel', 'title' => 'Ajouter du matériel à un projet',
            'description' => 'Ajoute un article du catalogue (ou une ligne libre hors catalogue) dans un sous-projet, au prix du catalogue sauf prix donné. Vérifie la disponibilité avant : la réponse signale un manque.',
            'inputSchema' => ['type' => 'object', 'required' => ['projet', 'quantite'], 'properties' => [
                'projet' => ['type' => 'string', 'description' => 'identifiant ou numéro'], 'sous_projet_id' => ['type' => 'string', 'description' => 'sinon le premier'],
                'materiel' => ['type' => 'string', 'description' => 'identifiant de l\'article ; absent = ligne libre (donner nom)'],
                'nom' => ['type' => 'string'], 'quantite' => ['type' => 'number', 'exclusiveMinimum' => 0],
                'prix_jour' => ['type' => 'number', 'minimum' => 0], 'remise' => ['type' => 'number', 'minimum' => 0, 'maximum' => 100, 'description' => '%'],
                'remarque' => ['type' => 'string', 'description' => 'imprimée sur le devis']]]],
        ['name' => 'ajouter_poste', 'title' => 'Ajouter des postes d\'équipe',
            'description' => 'Ajoute un ou plusieurs postes (ex. 2 techniciens son) à un sous-projet, au tarif de la fonction dans les réglages sauf tarif donné. Sans technicien, le poste est « à pourvoir ». Planification provisoire.',
            'inputSchema' => ['type' => 'object', 'required' => ['projet', 'fonction'], 'properties' => [
                'projet' => ['type' => 'string'], 'sous_projet_id' => ['type' => 'string'], 'fonction' => ['type' => 'string'],
                'debut' => $date, 'fin' => $date, 'nombre' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 50, 'default' => 1],
                'technicien_id' => ['type' => 'string'], 'tarif' => ['type' => 'number', 'minimum' => 0, 'description' => 'prix client'],
                'unite' => ['type' => 'string', 'enum' => ['jour', 'heure'], 'default' => 'jour'], 'notes' => ['type' => 'string']]]],
        ['name' => 'changer_statut', 'title' => 'Changer le statut d\'un projet',
            'description' => 'Change le statut du projet et de tous ses sous-projets (demande, brouillon, option, confirme, en_cours, execute, termine, annule).',
            'inputSchema' => ['type' => 'object', 'required' => ['projet', 'statut'], 'properties' => ['projet' => ['type' => 'string'], 'statut' => ['type' => 'string', 'enum' => MCP_STATUS]]]],
        ['name' => 'ajouter_note', 'title' => 'Ajouter une note à un projet',
            'description' => 'Ajoute un paragraphe aux notes internes du projet (rien n\'est effacé).',
            'inputSchema' => ['type' => 'object', 'required' => ['projet', 'texte'], 'properties' => ['projet' => ['type' => 'string'], 'texte' => ['type' => 'string']]]],
    ]);
    foreach ($t as &$x) $x['annotations'] = ['readOnlyHint' => !preg_match('/^(creer|ajouter|changer)_/', $x['name']), 'destructiveHint' => false, 'openWorldHint' => false];
    return $t;
}

function call_tool(string $name, array $a) {
    global $WRITE;
    $today = gmdate('Y-m-d');
    $write = in_array($name, ['creer_contact', 'creer_projet', 'ajouter_materiel', 'ajouter_poste', 'changer_statut', 'ajouter_note'], true);
    if ($write && !$WRITE) fail('Ce jeton est en lecture seule : crée un jeton « lecture et écriture » dans FabEvent (Paramètres → Connecter une IA).');
    switch ($name) {
        case 'chercher': {
            $q = (string)($a['texte'] ?? ''); $lim = max(1, min(200, (int)($a['limite'] ?? 30))); $type = (string)($a['type'] ?? '');
            $out = [];
            $add = function (string $k, array $r) use (&$out) { $out[$k][] = $r; };
            if (!$type || $type === 'contacts') foreach (rows('contacts') as $c) if (hit($q, [$c['company'] ?? '', $c['firstName'] ?? '', $c['lastName'] ?? '', $c['email'] ?? '', $c['city'] ?? '', $c['vatNumber'] ?? '']))
                $add('contacts', array_filter(['id' => $c['id'], 'societe' => $c['company'] ?? '', 'type' => $c['type'] ?? '', 'ville' => $c['city'] ?? null, 'email' => $c['email'] ?? null, 'telephone' => $c['phone'] ?? null]));
            if (!$type || $type === 'materiel') foreach (rows('equipment') as $e) if (empty($e['archived']) && hit($q, [$e['name'] ?? '', $e['code'] ?? '', $e['brand'] ?? '', $e['model'] ?? '', implode(' ', $e['tags'] ?? [])]))
                $add('materiel', eq_brief($e));
            if (!$type || $type === 'projets') foreach (rows('projects') as $p) if (empty($p['isTemplate']) && hit($q, [$p['number'] ?? '', $p['name'] ?? '', contact_name($p['clientId'] ?? null) ?? '', $p['venue'] ?? '', contact_name($p['venueId'] ?? null) ?? '']))
                $add('projets', project_brief($p));
            if (!$type || $type === 'equipe') foreach (rows('people') as $p) if (hit($q, [$p['name'] ?? '', $p['role'] ?? '', $p['email'] ?? '', $p['city'] ?? '', implode(' ', $p['skills'] ?? [])]))
                $add('equipe', array_filter(['id' => $p['id'], 'nom' => $p['name'] ?? '', 'role' => $p['role'] ?? null, 'externe' => !empty($p['external']), 'email' => $p['email'] ?? null, 'telephone' => $p['phone'] ?? null, 'competences' => $p['skills'] ?? null], fn($v) => $v !== null));
            if (!$type || $type === 'vehicules') foreach (rows('vehicles') as $v) if (hit($q, [$v['name'] ?? '', $v['plate'] ?? '']))
                $add('vehicules', array_filter(['id' => $v['id'], 'nom' => $v['name'] ?? '', 'plaque' => $v['plate'] ?? null]));
            foreach ($out as $k => $v) { usort($v, fn($x, $y) => strcmp((string)($y['debut'] ?? ''), (string)($x['debut'] ?? '')) ?: strcmp((string)($x['nom'] ?? $x['societe'] ?? ''), (string)($y['nom'] ?? $y['societe'] ?? ''))); $out[$k] = ['total' => count($v), 'resultats' => array_slice($v, 0, $lim)]; }
            return $out ?: ['resultats' => [], 'remarque' => 'Rien trouvé.'];
        }
        case 'projets': {
            $from = isset($a['du']) ? dt($a['du'], '00:00', 'du') : $today . 'T00:00';
            $to = isset($a['au']) ? dt($a['au'], '23:59', 'au') : gmdate('Y-m-d', strtotime('+60 days')) . 'T23:59';
            $out = [];
            foreach (rows('projects') as $p) {
                if (!empty($p['isTemplate']) || !overlaps((string)($p['start'] ?? ''), (string)($p['end'] ?? ''), $from, $to)) continue;
                if (!empty($a['statut']) && ($p['status'] ?? '') !== $a['statut']) continue;
                if (!empty($a['client_id']) && ($p['clientId'] ?? '') !== $a['client_id']) continue;
                $out[] = project_brief($p);
            }
            usort($out, fn($x, $y) => strcmp($x['debut'], $y['debut']));
            return ['du' => $from, 'au' => $to, 'nombre' => count($out), 'projets' => array_slice($out, 0, 300)];
        }
        case 'projet': {
            $p = find_project($a['projet'] ?? '');
            $pid = (string)$p['id'];
            $eq = rows('equipment');
            $subs = [];
            foreach (subs_of($pid) as $s) {
                $ls = array_values(array_filter(rows('lines'), fn($l) => ($l['subprojectId'] ?? '') === $s['id']));
                usort($ls, fn($x, $y) => ((int)($x['order'] ?? 0)) <=> ((int)($y['order'] ?? 0)));
                $cr = array_values(array_filter(rows('crew'), fn($c) => ($c['subprojectId'] ?? '') === $s['id']));
                usort($cr, fn($x, $y) => strcmp((string)$x['start'], (string)$y['start']) ?: strcmp((string)($x['function'] ?? ''), (string)($y['function'] ?? '')));
                $subs[] = array_filter(['id' => $s['id'], 'nom' => $s['name'] ?? '', 'statut' => $s['status'] ?? '', 'debut' => $s['start'] ?? '', 'fin' => $s['end'] ?? '',
                    'preparation' => $s['prepStart'] ?? null, 'retour' => $s['returnEnd'] ?? null, 'creneaux' => $s['periods'] ?? null, 'notes' => $s['notes'] ?? null,
                    'materiel' => array_map(fn($l) => array_filter(['id' => $l['id'], 'nom' => $l['name'] ?? ($eq[$l['equipmentId'] ?? '']['name'] ?? ''), 'materiel_id' => $l['equipmentId'] ?? null,
                        'quantite' => $l['qty'] ?? 0, 'prix_jour' => $l['unitPrice'] ?? 0, 'remise' => $l['discount'] ?: null, 'option' => !empty($l['optional']) ?: null,
                        'accessoire_de' => $l['parentLineId'] ?? null, 'remarque' => $l['remark'] ?? null], fn($v) => $v !== null), $ls),
                    'postes' => array_map(fn($c) => array_diff_key(crew_brief($c), ['projet' => 1, 'projet_id' => 1, 'sous_projet_id' => 1]), $cr),
                ], fn($v) => $v !== null);
            }
            $docs = array_values(array_filter(rows('docs'), fn($d) => ($d['projectId'] ?? '') === $pid));
            usort($docs, fn($x, $y) => strcmp((string)$x['createdAt'], (string)$y['createdAt']));
            $costs = array_values(array_filter(rows('costs'), fn($c) => ($c['projectId'] ?? '') === $pid));
            return project_brief($p) + array_filter([
                'client_id' => $p['clientId'] ?? null, 'lieu_id' => $p['venueId'] ?? null, 'interlocuteur' => $p['contactPerson'] ?? null,
                'type' => $p['typeName'] ?? null, 'remise_globale' => $p['discount'] ?: null, 'reference_client' => $p['externalRef'] ?? null,
                'notes' => $p['notes'] ?? null, 'sous_projets' => $subs,
                'couts' => $costs ? array_map(fn($c) => clean(array_diff_key($c, ['projectId' => 1, 'createdAt' => 1, 'updatedAt' => 1])), $costs) : null,
                'documents' => $docs ? array_map(fn($d) => array_filter(['id' => $d['id'], 'type' => $d['type'] ?? '', 'numero' => $d['number'] ?? '', 'version' => $d['version'] ?? null,
                    'statut' => $d['status'] ?? '', 'date' => substr((string)($d['createdAt'] ?? ''), 0, 10),
                    'total_htva' => isset($d['snapshot']['totalHT']) ? money($d['snapshot']['totalHT']) : null,
                    'total_tvac' => isset($d['snapshot']['totalTTC']) ? money($d['snapshot']['totalTTC']) : null], fn($v) => $v !== null), $docs) : null,
            ], fn($v) => $v !== null && $v !== '');
        }
        case 'disponibilite': {
            $e = row('equipment', (string)($a['materiel'] ?? ''));
            if (!$e) fail('Article introuvable : utilise chercher (type materiel) pour trouver son identifiant.');
            $from = dt($a['du'] ?? '', '00:00', 'du'); $to = dt($a['au'] ?? '', '23:59', 'au');
            if ($to <= $from) fail('La fin doit être après le début.');
            $r = availability($e, $from, $to);
            return array_filter(['materiel' => $e['name'] ?? '', 'du' => $from, 'au' => $to, 'stock' => $r['stock'], 'disponible' => $r['available'],
                'kit' => !empty($r['kit']) ?: null,
                'occupe_par' => array_map(fn($u) => array_filter(['quantite' => $u['qty'], 'du' => $u['start'], 'au' => $u['end'], 'par' => $u['what'], 'statut' => $u['status'] ?? null]), $r['uses']),
                'remarque' => 'Calcul sur tout le parc (tous dépôts). Les projets en demande, brouillon ou option comptent aussi : l\'application détaille les conflits.'], fn($v) => $v !== null);
        }
        case 'planning_equipe': {
            $from = isset($a['du']) ? dt($a['du'], '00:00', 'du') : $today . 'T00:00';
            $to = isset($a['au']) ? dt($a['au'], '23:59', 'au') : gmdate('Y-m-d', strtotime('+14 days')) . 'T23:59';
            $subs = rows('subprojects');
            $out = [];
            foreach (rows('crew') as $c) {
                if (!overlaps((string)($c['start'] ?? ''), (string)($c['end'] ?? ''), $from, $to)) continue;
                $sp = $subs[$c['subprojectId'] ?? ''] ?? null;
                if (!$sp || !in_array($sp['status'] ?? '', MCP_RESERVING, true)) continue;
                if (!empty($a['personne_id']) && ($c['personId'] ?? '') !== $a['personne_id']) continue;
                if (!empty($a['a_pourvoir']) && !empty($c['personId'])) continue;
                $out[] = crew_brief($c);
            }
            usort($out, fn($x, $y) => strcmp($x['debut'], $y['debut']));
            $un = [];
            foreach (rows('unavailability') as $u) if (overlaps((string)$u['start'], (string)$u['end'], $from, $to) && (empty($a['personne_id']) || $u['personId'] === $a['personne_id']))
                $un[] = ['technicien' => person_name($u['personId'] ?? null), 'du' => $u['start'], 'au' => $u['end'], 'raison' => $u['reason'] ?? ''];
            return ['du' => $from, 'au' => $to, 'postes' => array_slice($out, 0, 500), 'a_pourvoir' => count(array_filter($out, fn($x) => empty($x['technicien_id']))), 'indisponibilites' => $un];
        }
        case 'fiche': {
            $t = TABLE_FR[(string)($a['type'] ?? '')] ?? null;
            if (!$t || !in_array($t, MCP_READ, true)) fail('Type inconnu.');
            $r = row($t, (string)($a['id'] ?? ''));
            if (!$r) fail('Fiche introuvable.');
            if ($t === 'docs') { $r = clean($r); unset($r['history'], $r['views']); return $r; }
            return clean($r);
        }
        case 'parametres': {
            $s = settings();
            return array_filter([
                'societe' => clean(array_intersect_key($s['company'] ?? [], array_flip(['name', 'city', 'country', 'email', 'phone', 'vatNumber']))),
                'tva' => $s['vatRate'] ?? null,
                'depots' => array_map(fn($d) => ['id' => $d['id'], 'nom' => $d['name'] ?? ''], $s['depots'] ?? [['id' => 'main', 'name' => 'Dépôt']]),
                'fonctions_equipe' => array_map(fn($f) => array_filter(['fonction' => $f['name'] ?? '', 'tarif_jour' => $f['dayRate'] ?? null, 'tarif_heure' => $f['hourRate'] ?? null]), $s['crewFunctions'] ?? []),
                'types_de_projet' => $s['projectTypes'] ?? null,
                'categories' => array_values(array_map(fn($c) => array_filter(['id' => $c['id'], 'nom' => $c['name'] ?? '', 'parent_id' => $c['parentId'] ?? null]), rows('categories'))),
                'statuts_projet' => MCP_STATUS,
            ], fn($v) => $v !== null);
        }
        case 'creer_contact': {
            $name = trim((string)($a['societe'] ?? ''));
            if ($name === '') fail('Le nom (societe) est obligatoire.');
            $type = in_array($a['type'] ?? 'client', ['client', 'lieu', 'fournisseur'], true) ? ($a['type'] ?? 'client') : 'client';
            foreach (rows('contacts') as $c) if (norm((string)($c['company'] ?? '')) === norm($name) && ($c['type'] ?? '') === $type)
                return ['deja_existant' => true, 'id' => $c['id'], 'societe' => $c['company'], 'remarque' => 'Un contact de ce nom existe déjà : rien n\'a été créé.'];
            $map = ['prenom' => 'firstName', 'nom' => 'lastName', 'email' => 'email', 'telephone' => 'phone', 'adresse' => 'address', 'code_postal' => 'postalCode', 'ville' => 'city', 'pays' => 'country', 'tva' => 'vatNumber', 'notes' => 'notes'];
            $r = ['type' => $type, 'company' => $name];
            foreach ($map as $k => $f) if (isset($a[$k]) && trim((string)$a[$k]) !== '') $r[$f] = trim((string)$a[$k]);
            $r = put('contacts', $r);
            return ['cree' => true, 'id' => $r['id'], 'societe' => $name, 'type' => $type];
        }
        case 'creer_projet': {
            $name = trim((string)($a['nom'] ?? ''));
            if ($name === '') fail('Le nom du projet est obligatoire.');
            $start = dt($a['debut'] ?? '', '08:00', 'debut'); $end = dt($a['fin'] ?? '', '23:00', 'fin');
            if ($end <= $start) fail('La fin doit être après le début.');
            $status = in_array($a['statut'] ?? 'brouillon', MCP_STATUS, true) ? ($a['statut'] ?? 'brouillon') : 'brouillon';
            $client = null;
            if (!empty($a['client_id'])) { $client = row('contacts', (string)$a['client_id']); if (!$client) fail('Client introuvable (client_id).'); }
            if (!empty($a['lieu_id']) && !row('contacts', (string)$a['lieu_id'])) fail('Lieu introuvable (lieu_id).');
            $p = array_filter([
                'number' => next_project_number(), 'name' => $name, 'status' => $status, 'start' => $start, 'end' => $end,
                'clientId' => $client['id'] ?? null, 'venueId' => $a['lieu_id'] ?? null, 'venue' => isset($a['lieu']) ? trim((string)$a['lieu']) : null,
                'discount' => (float)($client['discounts']['total'] ?? 0), 'vatRegime' => $client['vatRegime'] ?? null,
                'notes' => trim(implode("\n\n", array_filter([trim((string)($a['notes'] ?? '')), trim((string)($client['autoProjectNote'] ?? ''))]))) ?: null,
                'typeName' => isset($a['type_projet']) ? trim((string)$a['type_projet']) : null,
                'externalRef' => isset($a['reference_client']) ? trim((string)$a['reference_client']) : ($client['purchaseNumber'] ?? null),
                'partDiscounts' => $client['partDiscounts'] ?? null, 'insurancePct' => $client['insurancePct'] ?? null,
            ], fn($v) => $v !== null && $v !== '');
            $p['discount'] = $p['discount'] ?? 0;
            $p = put('projects', $p);
            $sp = put('subprojects', array_filter(['projectId' => $p['id'], 'name' => 'Principal', 'venue' => $p['venue'] ?? null, 'status' => $status, 'start' => $start, 'end' => $end, 'order' => 0], fn($v) => $v !== null));
            return ['cree' => true, 'projet' => project_brief($p), 'sous_projet_id' => $sp['id']];
        }
        case 'ajouter_materiel': {
            $p = find_project($a['projet'] ?? '');
            $sp = pick_sub($p, $a['sous_projet_id'] ?? null);
            $qty = (float)($a['quantite'] ?? 0);
            if ($qty <= 0) fail('Quantité invalide.');
            $e = null;
            if (!empty($a['materiel'])) { $e = row('equipment', (string)$a['materiel']); if (!$e) fail('Article introuvable : utilise chercher (type materiel).'); }
            elseif (trim((string)($a['nom'] ?? '')) === '') fail('Donne un article (materiel) ou le nom d\'une ligne libre (nom).');
            $client = !empty($p['clientId']) ? row('contacts', (string)$p['clientId']) : null;
            $order = 0;
            foreach (rows('lines') as $l) if (($l['subprojectId'] ?? '') === $sp['id']) $order = max($order, (int)($l['order'] ?? 0) + 1);
            $price = isset($a['prix_jour']) ? (float)$a['prix_jour'] : (float)($e['dailyPrice'] ?? 0);
            // groupe du devis (comme l'application) : groupe par défaut de l'article, sinon sa catégorie principale
            $gid = null;
            $gname = trim((string)($e['defaultGroup'] ?? ''));
            if ($gname === '' && !empty($e['categoryId'])) {
                $c = row('categories', (string)$e['categoryId']);
                for ($i = 0; $c && !empty($c['parentId']) && $i < 20; $i++) { $up = row('categories', (string)$c['parentId']); if (!$up) break; $c = $up; }
                $gname = trim((string)($c['name'] ?? ''));
            }
            if ($gname !== '') {
                $groups = is_array($sp['groups'] ?? null) ? $sp['groups'] : [];
                foreach ($groups as $g) if (norm((string)($g['name'] ?? '')) === norm($gname)) $gid = $g['id'];
                if (!$gid) { $gid = new_id(); $groups[] = ['id' => $gid, 'name' => $gname, 'periodIds' => []]; $sp['groups'] = $groups; $sp = put('subprojects', $sp); }
            }
            $l = array_filter([
                'projectId' => $p['id'], 'subprojectId' => $sp['id'], 'equipmentId' => $e['id'] ?? null, 'groupId' => $gid,
                'name' => trim((string)($a['nom'] ?? '')) ?: (string)($e['name'] ?? ''), 'qty' => $qty, 'unitPrice' => $price,
                'discount' => isset($a['remise']) ? (float)$a['remise'] : (float)($client['discounts']['equipment'] ?? 0), 'order' => $order,
                'catalogPrice' => $e ? (float)($e['dailyPrice'] ?? 0) : null, 'remark' => isset($a['remarque']) ? trim((string)$a['remarque']) : null,
            ], fn($v) => $v !== null && $v !== '');
            $l = put('lines', $l);
            $out = ['ajoute' => true, 'ligne_id' => $l['id'], 'nom' => $l['name'], 'quantite' => $qty, 'prix_jour' => $price, 'sous_projet' => $sp['name'] ?? ''] + ($gname !== '' ? ['groupe' => $gname] : []);
            if ($e) {
                [$from, $to] = block($sp);
                $av = availability($e, $from, $to);
                $out['disponible_apres_ajout'] = $av['available'];
                if ($av['available'] < 0) $out['attention'] = 'Il manque ' . (-$av['available']) . ' exemplaire(s) sur ces dates (voir disponibilite).';
                if (!empty($e['accessories'])) $out['remarque'] = 'Cet article a des accessoires : l\'application les propose à l\'ouverture du projet ; ajoute-les ici si besoin.';
            }
            return $out;
        }
        case 'ajouter_poste': {
            $p = find_project($a['projet'] ?? '');
            $sp = pick_sub($p, $a['sous_projet_id'] ?? null);
            $fn = trim((string)($a['fonction'] ?? ''));
            if ($fn === '') fail('La fonction est obligatoire (ex. Technicien son).');
            $start = isset($a['debut']) ? dt($a['debut'], '08:00', 'debut') : (string)$sp['start'];
            $end = isset($a['fin']) ? dt($a['fin'], '23:00', 'fin') : (string)$sp['end'];
            if ($end <= $start) fail('La fin doit être après le début.');
            $person = null;
            if (!empty($a['technicien_id'])) { $person = row('people', (string)$a['technicien_id']); if (!$person) fail('Technicien introuvable.'); }
            $unit = ($a['unite'] ?? 'jour') === 'heure' ? 'heure' : 'jour';
            $rate = null;
            foreach (settings()['crewFunctions'] ?? [] as $f) if (norm((string)($f['name'] ?? '')) === norm($fn)) { $fn = (string)$f['name']; $rate = $unit === 'heure' ? ($f['hourRate'] ?? null) : ($f['dayRate'] ?? null); }
            if (isset($a['tarif'])) $rate = (float)$a['tarif'];
            $n = max(1, min(50, (int)($a['nombre'] ?? 1)));
            $ids = [];
            for ($i = 0; $i < $n; $i++) {
                $c = put('crew', array_filter(['projectId' => $p['id'], 'subprojectId' => $sp['id'], 'personId' => $i === 0 ? ($person['id'] ?? null) : null,
                    'function' => $fn, 'start' => $start, 'end' => $end, 'rate' => (float)($rate ?? 0), 'rateUnit' => $unit === 'heure' ? 'heure' : null,
                    'billable' => true, 'notes' => isset($a['notes']) ? trim((string)$a['notes']) : null], fn($v) => $v !== null && $v !== ''));
                $ids[] = $c['id'];
            }
            $out = ['ajoute' => $n, 'postes' => $ids, 'fonction' => $fn, 'debut' => $start, 'fin' => $end, 'tarif' => (float)($rate ?? 0), 'unite' => $unit];
            if ($rate === null) $out['attention'] = 'Fonction absente des réglages : tarif à 0, donne un tarif ou complète-le dans l\'application.';
            if ($person) {
                $busy = [];
                foreach (rows('crew') as $c) if (($c['personId'] ?? '') === $person['id'] && !in_array($c['id'], $ids, true) && overlaps((string)$c['start'], (string)$c['end'], $start, $end)) $busy[] = crew_brief($c);
                foreach (rows('unavailability') as $u) if (($u['personId'] ?? '') === $person['id'] && overlaps((string)$u['start'], (string)$u['end'], $start, $end)) $busy[] = ['indisponible' => $u['reason'] ?? '', 'du' => $u['start'], 'au' => $u['end']];
                if ($busy) $out['attention_technicien'] = ['message' => $person['name'] . ' est déjà pris ou indisponible sur ces horaires.', 'conflits' => $busy];
            }
            return $out;
        }
        case 'changer_statut': {
            $p = find_project($a['projet'] ?? '');
            $st = (string)($a['statut'] ?? '');
            if (!in_array($st, MCP_STATUS, true)) fail('Statut inconnu.');
            $before = $p['status'] ?? '';
            $p['status'] = $st;
            put('projects', $p);
            foreach (subs_of((string)$p['id']) as $s) { $s['status'] = $st; put('subprojects', $s); }
            return ['modifie' => true, 'projet' => trim(($p['number'] ?? '') . ' ' . ($p['name'] ?? '')), 'avant' => $before, 'apres' => $st];
        }
        case 'ajouter_note': {
            $p = find_project($a['projet'] ?? '');
            $txt = trim((string)($a['texte'] ?? ''));
            if ($txt === '') fail('Texte vide.');
            $p['notes'] = trim(((string)($p['notes'] ?? '')) . "\n\n" . $txt);
            put('projects', $p);
            return ['ajoute' => true];
        }
    }
    throw new ToolError("Outil inconnu : $name");
}

/* ---------------- JSON-RPC ---------------- */

function rpc(array $m): ?array {
    $id = $m['id'] ?? null;
    $method = (string)($m['method'] ?? '');
    $ok = fn($r) => ['jsonrpc' => '2.0', 'id' => $id, 'result' => $r];
    $err = fn(int $c, string $msg) => ['jsonrpc' => '2.0', 'id' => $id, 'error' => ['code' => $c, 'message' => $msg]];
    if (!array_key_exists('id', $m)) return null; // notification (initialized, cancelled…) : pas de réponse
    global $WS, $WRITE;
    switch ($method) {
        case 'initialize':
            $v = (string)($m['params']['protocolVersion'] ?? '');
            return $ok(['protocolVersion' => in_array($v, MCP_VERSIONS, true) ? $v : MCP_VERSION,
                'capabilities' => ['tools' => ['listChanged' => false]],
                'serverInfo' => ['name' => 'fabevent', 'title' => 'FabEvent — ' . fe_base_name($WS), 'version' => '1'],
                'instructions' => "FabEvent : gestion de location de matériel événementiel (projets, devis, matériel, équipe). Base : " . fe_base_name($WS) . '. '
                    . ($WRITE ? 'Tu peux lire et créer (projets, contacts, matériel et postes dans un projet). ' : 'Accès en lecture seule. ')
                    . 'Cherche d\'abord les identifiants avec « chercher ». Vérifie la disponibilité du matériel avant de l\'ajouter. Dates : AAAA-MM-JJ ou AAAA-MM-JJTHH:MM (heure locale). Montants HTVA en euros.']);
        case 'ping': return $ok(new stdClass());
        case 'tools/list': return $ok(['tools' => tools()]);
        case 'tools/call':
            $name = (string)($m['params']['name'] ?? '');
            $args = $m['params']['arguments'] ?? [];
            if (!is_array($args)) $args = [];
            if (!in_array($name, array_column(tools(), 'name'), true) && !in_array($name, ['creer_contact', 'creer_projet', 'ajouter_materiel', 'ajouter_poste', 'changer_statut', 'ajouter_note'], true))
                return $err(-32602, "Outil inconnu : $name");
            try {
                $r = call_tool($name, $args);
                return $ok(['content' => [['type' => 'text', 'text' => json_encode($r, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT)]], 'isError' => false]);
            } catch (ToolError $e) {
                return $ok(['content' => [['type' => 'text', 'text' => $e->getMessage()]], 'isError' => true]);
            } catch (Throwable $e) {
                return $ok(['content' => [['type' => 'text', 'text' => 'Erreur du serveur FabEvent.']], 'isError' => true]);
            }
        case 'resources/list': return $ok(['resources' => []]);
        case 'prompts/list': return $ok(['prompts' => []]);
    }
    return $err(-32601, "Méthode inconnue : $method");
}

$raw = (string)file_get_contents('php://input');
if (strlen($raw) > 2 * 1024 * 1024) fe_json(413, ['jsonrpc' => '2.0', 'id' => null, 'error' => ['code' => -32600, 'message' => 'Message trop grand']]);
$msg = json_decode($raw, true);
if (!is_array($msg)) fe_json(400, ['jsonrpc' => '2.0', 'id' => null, 'error' => ['code' => -32700, 'message' => 'JSON invalide']]);
$batch = $msg && array_keys($msg) === range(0, count($msg) - 1);
$out = [];
foreach ($batch ? $msg : [$msg] as $m) { if (is_array($m) && ($r = rpc($m)) !== null) $out[] = $r; }
if (!$out) { http_response_code(202); exit; }
fe_json(200, $batch ? $out : $out[0]);
