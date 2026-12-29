<?php
/**
 * FabEvent — envoi des factures sur le réseau Peppol, par le compte Recommand (recommand.eu) de la société.
 *
 * La clé API et son secret sont enregistrés ICI, sur le serveur, pour une base : ils ne sont jamais renvoyés à
 * l'application ni synchronisés. Réservé aux administrateurs de la base. La réception des achats n'est pas touchée :
 * la société est inscrite chez Recommand en envoi seul (une société n'a qu'un seul point de réception Peppol).
 *
 *   GET  ?action=status&ws=…            → { configured, savedAt, keyHint, test, company } (lu sur ce serveur)
 *   GET  ?action=check&ws=…             → le même, relu chez Recommand (identité vérifiée entre-temps, par exemple)
 *   POST ?action=key    {ws, key, secret} → vérifie la clé auprès de Recommand puis l'enregistre
 *   POST ?action=forget {ws}            → oublie la clé
 */
ini_set('display_errors', '0');
require __DIR__ . '/_fabevent.php';
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('X-Robots-Tag: noindex, nofollow');

/** droits de la clé Recommand dont FabEvent a besoin */
const PP_PERMS = ['exchange.documents.send' => 'Send documents', 'exchange.documents.read' => 'Read documents', 'exchange.companies.read' => 'Read companies'];

/** adresse de Recommand ; la variable d'environnement ne sert qu'aux tests (faux serveur) */
function pp_api(): string { return rtrim(getenv('FABEVENT_RECOMMAND_API') ?: 'https://app.recommand.eu', '/'); }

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

/** clé enregistrée pour cette base : { key, secret, test, company }, ou null */
function pp_load(PDO $db, string $ws): ?array {
    $q = $db->prepare("SELECT v, at FROM secrets WHERE ws = ? AND k = 'recommand'");
    $q->execute([$ws]);
    $r = $q->fetch(PDO::FETCH_ASSOC);
    $v = $r ? json_decode((string)$r['v'], true) : null;
    return is_array($v) ? $v + ['at' => $r['at']] : null;
}
function pp_save(PDO $db, string $ws, array $c): void {
    $at = $c['at'] ?? gmdate('c');
    unset($c['at']);
    $db->prepare("INSERT OR REPLACE INTO secrets (ws, k, v, at) VALUES (?, 'recommand', ?, ?)")
        ->execute([$ws, json_encode($c, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $at]);
}

/** appel à Recommand ; [code http (0 = injoignable), réponse JSON] */
function pp_call(array $c, string $path): array {
    $ch = curl_init(pp_api() . $path);
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 25, CURLOPT_CONNECTTIMEOUT => 10, CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_USERPWD => $c['key'] . ':' . $c['secret'], CURLOPT_HTTPAUTH => CURLAUTH_BASIC, CURLOPT_HTTPHEADER => ['Accept: application/json']]);
    $raw = curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    $j = is_string($raw) ? json_decode($raw, true) : null;
    return [$raw === false ? 0 : $code, is_array($j) ? $j : []];
}

/** n° d'entreprise belge (10 chiffres) d'un n° de TVA ou d'entreprise, sinon les lettres et chiffres tels quels */
function pp_number(string $v): string {
    $t = strtoupper((string)preg_replace('/[^a-z0-9]/i', '', $v));
    return preg_match('/^(?:BE)?(\d{9,10})$/', $t, $m) ? str_pad($m[1], 10, '0', STR_PAD_LEFT) : $t;
}
/** n° de la société de cette base (Paramètres → Ma société) */
function pp_own_number(PDO $db, string $ws): string {
    $q = $db->prepare("SELECT data FROM changes WHERE space = ? AND tbl = 'settings' AND id = 'main'");
    $q->execute([fe_key($ws)]);
    $s = json_decode((string)($q->fetchColumn() ?: ''), true);
    return pp_number((string)($s['company']['vatNumber'] ?? ''));
}

/** relit la clé chez Recommand : droits, clé de test ou réelle, société ; s'arrête avec un message lisible si elle ne va pas */
function pp_check(PDO $db, string $ws, array $c): array {
    [$code, $j] = pp_call($c, '/api/core/auth/verify');
    if ($code === 401 || $code === 403) fe_json(400, ['error' => 'refused', 'detail' => 'Recommand refuse cette clé : vérifie la clé et le secret (Recommand → API keys).']);
    if ($code !== 200 || empty($j['success'])) fe_json(502, ['error' => 'recommand', 'detail' => $code ? "Recommand ne répond pas correctement (erreur $code). Réessaie plus tard." : 'Recommand est injoignable depuis ton serveur. Réessaie plus tard.']);
    $missing = array_diff_key(PP_PERMS, array_flip((array)($j['teams'][0]['permissions'] ?? [])));
    if ($missing) fe_json(400, ['error' => 'permissions', 'detail' => 'Il manque des droits à cette clé (Recommand → API keys) : ' . implode(', ', $missing) . '.']);
    // clé d'une équipe « Playground » : tout est simulé, rien ne part chez les clients ; 404 = vraie équipe.
    // Toute autre réponse : on ne devine pas (une vraie clé ne doit jamais passer pour une clé de test).
    [$code, $p] = pp_call($c, '/api/v1/playgrounds/current');
    if ($code !== 404 && !($code === 200 && isset($p['playground']['isPlayground']))) fe_json(502, ['error' => 'recommand', 'detail' => 'Recommand n\'a pas pu dire si cette clé est une clé de test. Réessaie plus tard.']);
    $c['test'] = $code === 200 && !empty($p['playground']['isPlayground']);
    [$code, $l] = pp_call($c, '/api/v1/companies');
    if ($code !== 200 || !is_array($l['companies'] ?? null)) fe_json(502, ['error' => 'recommand', 'detail' => "La liste des sociétés est illisible chez Recommand (erreur $code). Réessaie plus tard."]);
    $own = pp_own_number($db, $ws);
    $c['company'] = null;
    foreach ($l['companies'] as $x) {
        if ($own === '' || !in_array($own, [pp_number((string)($x['vatNumber'] ?? '')), pp_number((string)($x['enterpriseNumber'] ?? ''))], true)) continue;
        $c['company'] = ['id' => (string)$x['id'], 'name' => (string)($x['name'] ?? ''), 'number' => $own, 'verified' => !empty($x['isVerified']), 'receives' => !empty($x['isSmpRecipient'])];
        break;
    }
    return $c;
}

/** ce que l'application peut savoir de la clé : jamais la clé ni le secret */
function pp_public(PDO $db, string $ws, ?array $c): array {
    if (!$c) return ['ok' => true, 'configured' => false];
    $own = pp_own_number($db, $ws);
    // le n° de TVA a changé dans les Paramètres depuis : la société retenue n'est plus la bonne
    $co = ($c['company']['number'] ?? '') === $own ? $c['company'] : null;
    if ($co) unset($co['id']);
    return ['ok' => true, 'configured' => true, 'savedAt' => $c['at'] ?? null, 'keyHint' => substr($c['key'], -4), 'test' => !empty($c['test']), 'ownNumber' => $own, 'company' => $co];
}

$action = (string)($_GET['action'] ?? '');

if ($action === 'status') fe_json(200, pp_public($db, $ws, pp_load($db, $ws)));

if ($action === 'check') {
    $c = pp_load($db, $ws);
    if ($c) { $c = pp_check($db, $ws, $c); pp_save($db, $ws, $c); }
    fe_json(200, pp_public($db, $ws, $c));
}

if ($action === 'key' && $post) {
    $key = trim((string)($b['key'] ?? ''));
    $secret = trim((string)($b['secret'] ?? ''));
    // « : » sépare la clé du secret dans l'en-tête d'autorisation
    if (!preg_match('/^[\x21-\x39\x3b-\x7e]{8,500}$/', $key) || !preg_match('/^[\x21-\x7e]{8,500}$/', $secret)) fe_json(400, ['error' => 'bad_key', 'detail' => 'Colle la clé et le secret complets, sans espace.']);
    $c = pp_check($db, $ws, ['key' => $key, 'secret' => $secret]) + ['at' => gmdate('c')];
    pp_save($db, $ws, $c);
    fe_json(200, pp_public($db, $ws, $c));
}

if ($action === 'forget' && $post) {
    $db->prepare("DELETE FROM secrets WHERE ws = ? AND k = 'recommand'")->execute([$ws]);
    fe_json(200, ['ok' => true, 'configured' => false]);
}

fe_json(400, ['error' => 'unknown_action']);
