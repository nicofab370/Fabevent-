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
 *   GET  ?action=recipient&id=0208:…&credit=0|1 → { reachable } : ce client reçoit-il les factures (ou avoirs) par Peppol ?
 *   POST ?action=send    {ws, doc, recipient, xml} → envoie la facture ; { send }
 *   GET  ?action=doc&doc=…              → { send } : où en est l'envoi de cette facture (relu chez Recommand s'il attend)
 *   POST ?action=resolve {ws, doc, sent} → issue incertaine tranchée à la main : partie (true) ou pas partie (false)
 *
 * Jamais deux envois de la même facture : chaque envoi est noté dans « peppol_sends » AVANT de partir. Tant que son
 * issue n'est pas connue, un nouvel essai renvoie exactement la même requête sous la même clé d'idempotence (Recommand
 * ne transmet alors rien une deuxième fois). États : envoi (en cours), attente (confiée au réseau), livree, echec
 * (n'est pas arrivée), refusee (rien n'est parti), inconnue (réponse perdue).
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
function pp_call(array $c, string $path, ?string $body = null, array $headers = [], int $timeout = 25): array {
    $ch = curl_init(pp_api() . $path);
    if ($body !== null) { curl_setopt($ch, CURLOPT_POST, true); curl_setopt($ch, CURLOPT_POSTFIELDS, $body); $headers[] = 'Content-Type: application/json'; $headers[] = 'Expect:'; }
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $timeout, CURLOPT_CONNECTTIMEOUT => 10, CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_USERPWD => $c['key'] . ':' . $c['secret'], CURLOPT_HTTPAUTH => CURLAUTH_BASIC, CURLOPT_HTTPHEADER => array_merge(['Accept: application/json'], $headers)]);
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

/* ---------- envois ---------- */
$db->exec('CREATE TABLE IF NOT EXISTS peppol_sends (ws TEXT NOT NULL, doc TEXT NOT NULL, test INTEGER NOT NULL, number TEXT NOT NULL, recipient TEXT NOT NULL,
    company TEXT NOT NULL, idem TEXT NOT NULL, body TEXT, state TEXT NOT NULL, rid TEXT, error TEXT, at INTEGER NOT NULL, upd INTEGER NOT NULL, PRIMARY KEY(ws, doc, test))');

const PP_SEND_TIMEOUT = 90;
/** Recommand garde une clé d'idempotence 24 h au moins : au-delà, un nouvel essai pourrait envoyer deux fois */
const PP_IDEM_TTL = 23 * 3600;
const PP_FAILURES = [
    'recipient_not_found' => 'Ce client n\'est pas inscrit sur Peppol.',
    'document_not_supported' => 'Ce client est inscrit sur Peppol, mais n\'y accepte pas ce type de document.',
    'validation' => 'La facture n\'est pas conforme aux règles Peppol.',
    'transport' => 'Le réseau Peppol n\'a pas pu remettre la facture.',
    'recipient_rejected' => 'Le point d\'accès du client a refusé la facture.',
    'duplicate' => 'Cette facture a déjà été reçue.',
];

function pp_row(PDO $db, string $ws, string $doc, bool $test): ?array {
    $q = $db->prepare('SELECT * FROM peppol_sends WHERE ws = ? AND doc = ? AND test = ?');
    $q->execute([$ws, $doc, (int)$test]);
    $r = $q->fetch(PDO::FETCH_ASSOC);
    // envoi interrompu (serveur coupé au mauvais moment) : personne ne sait s'il est parti
    if ($r && $r['state'] === 'envoi' && (int)$r['upd'] < time() - PP_SEND_TIMEOUT - 30) $r['state'] = 'inconnue';
    return $r ?: null;
}
function pp_set(PDO $db, array $r, string $state, ?string $error = null, ?string $rid = null): array {
    $r = ['state' => $state, 'error' => $error, 'rid' => $rid ?? $r['rid'], 'upd' => time(), 'body' => in_array($state, ['envoi', 'inconnue'], true) ? $r['body'] : null] + $r;
    $db->prepare('UPDATE peppol_sends SET state = ?, error = ?, rid = ?, upd = ?, body = ? WHERE ws = ? AND doc = ? AND test = ?')
        ->execute([$r['state'], $r['error'], $r['rid'], $r['upd'], $r['body'], $r['ws'], $r['doc'], $r['test']]);
    return $r;
}
function pp_row_public(?array $r): ?array {
    if (!$r) return null;
    return array_filter(['state' => $r['state'], 'test' => (bool)$r['test'], 'at' => gmdate('Y-m-d\TH:i:s', (int)$r['at']) . '.000Z', 'number' => $r['number'], 'recipient' => $r['recipient'], 'error' => $r['error']], fn($v) => $v !== null);
}
/** « livree », « echec » ou « attente » d'après Recommand, avec la raison d'un échec */
function pp_delivery(array $d): array {
    $st = ['delivered' => 'livree', 'failed' => 'echec'][(string)($d['deliveryStatus'] ?? '')] ?? 'attente';
    if ($st !== 'echec') return [$st, null];
    foreach ((array)($d['deliveries'] ?? []) as $x) if (is_array($x['failure'] ?? null)) return [$st, pp_reason($x['failure'], [])];
    return [$st, null];
}
/** raison lisible : la catégorie en français, puis les détails de Recommand (règles non respectées…) */
function pp_reason(?array $failure, array $errors): string {
    $out = [];
    $cat = (string)($failure['category'] ?? '');
    if (isset(PP_FAILURES[$cat])) $out[] = PP_FAILURES[$cat];
    if (!in_array($cat, ['recipient_not_found', 'document_not_supported'], true)) {
        foreach ($errors as $list) foreach ((array)$list as $m) if (is_string($m) && $m !== '') $out[] = $m;
        if (!$errors && !empty($failure['message'])) $out[] = (string)$failure['message'];
    }
    return mb_substr(implode(' ', array_unique($out)), 0, 1500);
}
/** envoi incertain : la facture est-elle dans les documents sortants de Recommand ? */
function pp_find(array $c, array $r): ?array {
    [$code, $j] = pp_call($c, '/api/v1/documents?' . http_build_query(['companyId' => $c['company']['id'], 'direction' => 'outgoing', 'from' => gmdate('Y-m-d\TH:i:s\Z', (int)$r['at'] - 300), 'search' => $r['number'], 'limit' => 50]));
    if ($code !== 200) return null;
    foreach ((array)($j['documents'] ?? []) as $d) {
        $n = $d['parsed']['invoiceNumber'] ?? $d['parsed']['creditNoteNumber'] ?? null;
        if ($n === $r['number'] && !empty($d['id'])) return $d;
    }
    return null;
}
/** fait partir la requête notée dans cette ligne et enregistre ce qu'on en sait */
function pp_dispatch(PDO $db, array $c, array $r): array {
    [$code, $j] = pp_call($c, '/api/v1/' . rawurlencode($c['company']['id']) . '/send', (string)$r['body'], ['Idempotency-Key: "' . $r['idem'] . '"'], PP_SEND_TIMEOUT);
    if ($code === 200 && !empty($j['success']) && !empty($j['id'])) {
        [$st, $err] = pp_delivery($j);
        return pp_set($db, $r, $st, $err, (string)$j['id']);
    }
    $failure = is_array($j['deliveryFailure'] ?? null) ? $j['deliveryFailure'] : null;
    $cat = (string)($failure['category'] ?? '');
    // « rien n'est parti » seulement quand Recommand le dit ; tout le reste est incertain
    $refused = ($j['success'] ?? null) === false && (
        in_array($code, [400, 401, 403, 404, 500, 503], true)
        || ($code === 422 && empty($j['code']) && $cat !== 'duplicate' && (($j['outcomeUnknown'] ?? null) === false || in_array($cat, ['recipient_not_found', 'document_not_supported', 'validation'], true))));
    $why = pp_reason($failure, (array)($j['errors'] ?? []));
    if ($refused) return pp_set($db, $r, 'refusee', $code === 401 ? 'Recommand refuse la clé enregistrée : remplace-la dans les Paramètres.' : ($why ?: "Recommand a refusé l'envoi (erreur $code)."));
    if ($d = pp_find($c, $r)) { [$st, $err] = pp_delivery($d); return pp_set($db, $r, $st, $err, (string)$d['id']); }
    return pp_set($db, $r, 'inconnue', $why ?: 'La réponse de Recommand s\'est perdue en route.');
}
/** clé et société prêtes à envoyer, sinon message lisible */
function pp_ready(PDO $db, string $ws): array {
    $c = pp_load($db, $ws);
    $co = $c ? pp_public($db, $ws, $c)['company'] : null;
    if (!$c || !$co || (!$c['test'] && !$co['verified'])) fe_json(400, ['error' => 'not_ready', 'detail' => 'L\'envoi Peppol n\'est pas prêt : vois Paramètres → Envoi Peppol.']);
    return $c;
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

if ($action === 'recipient') {
    $c = pp_ready($db, $ws);
    $id = (string)($_GET['id'] ?? '');
    if (!preg_match('/^\d{4}:[A-Za-z0-9._~-]{1,60}$/', $id)) fe_json(400, ['error' => 'bad_recipient', 'detail' => 'Identifiant Peppol du client invalide.']);
    [$code, $j] = pp_call($c, '/api/v1/verify-document-support', json_encode(['peppolAddress' => $id, 'documentType' => empty($_GET['credit']) ? 'invoice' : 'creditNote', 'documentProfile' => 'peppol-bis-billing-3-ubl']));
    if ($code !== 200 || !isset($j['isValid'])) fe_json(502, ['error' => 'recommand', 'detail' => 'Impossible de vérifier ce client sur Peppol pour l\'instant. Réessaie dans un moment.']);
    fe_json(200, ['ok' => true, 'reachable' => (bool)$j['isValid']]);
}

if ($action === 'send' && $post) {
    @set_time_limit(PP_SEND_TIMEOUT + 60);
    ignore_user_abort(true);   // page fermée pendant l'envoi : on note quand même le résultat
    $c = pp_ready($db, $ws);
    $test = !empty($c['test']);
    $doc = (string)($b['doc'] ?? '');
    $recipient = (string)($b['recipient'] ?? '');
    $xml = (string)($b['xml'] ?? '');
    if (!preg_match('/^\d{4}:[A-Za-z0-9._~-]{1,60}$/', $recipient)) fe_json(400, ['error' => 'bad_recipient', 'detail' => 'Identifiant Peppol du client invalide.']);
    if (strlen($xml) > 30 * 1024 * 1024) fe_json(413, ['error' => 'too_big', 'detail' => 'Facture trop lourde pour Peppol.']);
    // la facture telle que le serveur la connaît : le fichier envoyé doit être le sien
    $q = $db->prepare("SELECT data FROM changes WHERE space = ? AND tbl = 'docs' AND id = ? AND data IS NOT NULL");
    $q->execute([fe_key($ws), $doc]);
    $d = json_decode((string)($q->fetchColumn() ?: ''), true);
    $q->closeCursor();   // une lecture restée ouverte empêcherait d'écrire juste après (SQLite « database is locked »)
    if (!is_array($d) || !in_array($d['type'] ?? '', ['facture', 'acompte', 'avoir'], true)) fe_json(404, ['error' => 'no_doc', 'detail' => 'Cette facture n\'est pas encore synchronisée : réessaie dans un moment.']);
    $number = (string)$d['number'];
    if (!preg_match('#<cbc:ID>([^<]*)</cbc:ID>#', $xml, $m) || html_entity_decode($m[1], ENT_QUOTES | ENT_XML1, 'UTF-8') !== $number) fe_json(409, ['error' => 'mismatch', 'detail' => 'Cette facture a changé sur un autre appareil : recharge la page.']);

    $db->exec('BEGIN IMMEDIATE');
    $real = pp_row($db, $ws, $doc, false);
    $r = $test ? pp_row($db, $ws, $doc, true) : $real;
    $stop = null;
    if ($real && in_array($real['state'], ['attente', 'livree', 'echec'], true)) $stop = $real;
    elseif ($r && $r['state'] === 'envoi') $stop = $r;
    elseif ($r && $r['state'] === 'inconnue' && ((int)$r['at'] < time() - PP_IDEM_TTL || !$r['body'] || $r['company'] !== $c['company']['id'])) $stop = $r;   // autre compte Recommand : sa clé d'idempotence n'y vaut rien
    if ($stop) { $db->exec('COMMIT'); fe_json(409, ['error' => 'already', 'detail' => $stop['state'] === 'envoi' ? 'Cette facture est déjà en train de partir.' : ($stop['state'] === 'inconnue' ? 'On ne sait pas si cette facture est partie : vérifie chez Recommand avant de la renvoyer.' : 'Cette facture a déjà été envoyée par Peppol.'), 'send' => pp_row_public($stop)]); }
    if ($r && $r['state'] === 'inconnue') $r = pp_set($db, $r, 'envoi');   // même requête, même clé
    else {
        $r = ['ws' => $ws, 'doc' => $doc, 'test' => (int)$test, 'number' => $number, 'recipient' => $recipient, 'company' => $c['company']['id'], 'idem' => bin2hex(random_bytes(16)),
            'body' => json_encode(['recipient' => $recipient, 'documentType' => 'xml', 'document' => $xml], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), 'state' => 'envoi', 'rid' => null, 'error' => null, 'at' => time(), 'upd' => time()];
        $db->prepare('INSERT OR REPLACE INTO peppol_sends (ws, doc, test, number, recipient, company, idem, body, state, rid, error, at, upd) VALUES (:ws, :doc, :test, :number, :recipient, :company, :idem, :body, :state, :rid, :error, :at, :upd)')->execute($r);
    }
    $db->exec('COMMIT');
    fe_json(200, ['ok' => true, 'send' => pp_row_public(pp_dispatch($db, $c, $r))]);
}

/** l'envoi à montrer pour cette facture : le vrai s'il a eu lieu, sinon celui du mode en cours */
function pp_current(PDO $db, string $ws, string $doc, ?array $c): ?array {
    $real = pp_row($db, $ws, $doc, false);
    if ($real && $real['state'] !== 'refusee') return $real;
    return $c && !empty($c['test']) ? pp_row($db, $ws, $doc, true) : $real;
}

if ($action === 'doc') {
    $c = pp_load($db, $ws);
    $r = pp_current($db, $ws, (string)($_GET['doc'] ?? ''), $c);
    // relu chez Recommand avec la clé du même mode (une clé de test ne voit pas les vrais envois)
    if ($r && $c && !empty($c['company']) && (bool)$r['test'] === !empty($c['test'])) {
        if ($r['state'] === 'attente' && $r['rid']) {
            [$code, $j] = pp_call($c, '/api/v1/documents/' . rawurlencode($r['rid']));
            if ($code === 200 && is_array($j['document'] ?? null)) { [$st, $err] = pp_delivery($j['document']); if ($st !== 'attente') $r = pp_set($db, $r, $st, $err); }
        } elseif ($r['state'] === 'inconnue' && ($d = pp_find($c, $r))) { [$st, $err] = pp_delivery($d); $r = pp_set($db, $r, $st, $err, (string)$d['id']); }
    }
    fe_json(200, ['ok' => true, 'send' => pp_row_public($r)]);
}

if ($action === 'resolve' && $post) {
    $r = pp_current($db, $ws, (string)($b['doc'] ?? ''), pp_load($db, $ws));
    if (!$r || !in_array($r['state'], ['inconnue', 'echec'], true)) fe_json(409, ['error' => 'state', 'detail' => 'Cet envoi n\'est plus en attente de réponse : recharge la page.', 'send' => pp_row_public($r)]);
    $r = !empty($b['sent']) ? pp_set($db, $r, 'livree') : pp_set($db, $r, 'refusee', 'Notée comme pas partie : tu peux la renvoyer.');
    fe_json(200, ['ok' => true, 'send' => pp_row_public($r)]);
}

fe_json(400, ['error' => 'unknown_action']);
