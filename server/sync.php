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
    'notifications', 'mails', 'purchaseOrders', 'tasks', 'plans', 'ownerBlocks', 'ownerPortals', 'prestations'];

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
fe_json_post();
$bodyWs = ($rawBody !== '' ? (json_decode($rawBody, true) ?: []) : [])['ws'] ?? null;
$wsReq = $_GET['ws'] ?? ($bodyWs ?? '');
// une seule base par requête : celle dont la session est vérifiée est celle qui est lue ou écrite
if ($bodyWs !== null && isset($_GET['ws']) && (string)$bodyWs !== (string)$_GET['ws']) out(400, ['error' => 'ws_mismatch']);
$WSR = ws_of($wsReq);
// base supprimée du serveur : l'appareil efface sa copie (rien n'est renvoyé au serveur)
if (fe_base_deleted($WSR)) out(410, ['error' => 'deleted']);
$U = fe_require($WSR, true);
$ADMIN = ($U['role'] ?? '') === 'admin';
$SUB = ($U['role'] ?? '') === 'subcontractor';
$space = FE_SPACE;

$action = $_GET['action'] ?? '';

/** génération de la base : date de création par l'administrateur ('' pour une base plus ancienne, sans fiche) */
function base_gen(string $w): string {
    $q = fe_db()->prepare('SELECT created FROM bases WHERE ws = ?');
    $q->execute([$w]);
    return (string)($q->fetchColumn() ?: '');
}
$GEN = base_gen($WSR);

/** secrets d'un compte : jamais envoyés aux autres appareils, jamais modifiés par quelqu'un d'autre que son titulaire */
/** tables réservées à l'administrateur (le magasinier les lit mais ne les écrit pas) */
const ADMIN_ONLY = ['docs', 'costs', 'purchaseOrders', 'ownerPortals', 'people', 'crewRequests', 'prestations'];
/** réglages que le magasinier peut changer (numérotation, étiquettes) ; tout le reste garde la version enregistrée */
const STAFF_SETTINGS = ['counters', 'labelTemplates', 'labelDefault', 'labelHidden', 'qrLink'];
const USER_SECRETS = ['passHash', 'salt', 'totpSecret', 'totpOn'];
/**
 * réglages « Mes prestations » réservés à l'administrateur : jamais envoyés à un autre rôle (l'adresse iCal secrète
 * donne accès à l'agenda privé ; les abonnements push sont ceux de ses appareils). Comme ADMIN_ONLY : le magasinier
 * ne peut pas non plus les écrire (seuls STAFF_SETTINGS passent), la version du serveur est donc gardée.
 */
const ADMIN_PRESTA_SECRETS = ['agendaUrl', 'pushSubscriptions', 'companyAgendas'];
/**
 * Fiche « users » envoyée par un appareil, contrôlée avant d'être enregistrée (false = refusée) :
 *  - sa propre fiche : rôle, état, email et identifiant restent ceux du serveur (pas d'auto-promotion) ;
 *  - la fiche d'un autre : seulement par un administrateur de la base, sans toucher à son mot de passe ni à son MFA.
 */
function user_push(string $id, $d, ?array $old, array $U, bool $admin) {
    $own = $id === (string)$U['id'];
    if ($d === null) return $admin && !$own ? null : false;          // suppression : administrateur, pas sa propre fiche
    if (!is_array($d)) return false;
    $d['id'] = $id;
    if ($own) {
        if (!$old) return false;
        foreach (['role', 'active', 'email', 'customRoleId', 'personId'] as $k) { if (array_key_exists($k, $old)) $d[$k] = $old[$k]; else unset($d[$k]); }
        return $d;
    }
    if (!$admin) return false;
    if (!in_array((string)($d['role'] ?? ''), ['admin', 'warehouse', 'subcontractor'], true)) return false;
    if (isset($d['email'])) $d['email'] = strtolower(trim((string)$d['email']));
    // mot de passe et MFA d'un autre : l'administrateur les règle pour un utilisateur de SA base seulement. Si l'email
    // a déjà un compte sur le serveur ou une fiche dans une autre base, ils restent ceux de la personne (sinon un
    // administrateur prendrait le compte de quelqu'un, et ses autres bases, en lui choisissant un mot de passe).
    $email = (string)($d['email'] ?? '');
    $mine = $email !== '' && !fe_account($email);
    if ($mine) foreach (fe_memberships($email) as [$w]) if ($w !== (string)$U['ws']) { $mine = false; break; }
    if ($mine && $old && strtolower((string)($old['email'] ?? '')) !== $email && !empty($old['passHash'])) $mine = false;
    if (!$mine) foreach (USER_SECRETS as $k) { if ($old && array_key_exists($k, $old)) $d[$k] = $old[$k]; else unset($d[$k]); }
    return $d;
}

// sous-traitant : sa fiche (envoi), ses jobs (réception, nettoyés) ; rien d'autre
if ($SUB && !in_array($action, ['gen', 'ping', 'push', 'pull'], true)) out(403, ['error' => 'role']);

if ($action === 'gen') out(200, ['gen' => $GEN]);
// sauvegarde complète du jour (une fois par jour, au premier passage)
if ($action === 'pull' || $action === 'push') fe_daily_backup();

/*
 * Historique d'un enregistrement (administrateur) : ses versions précédentes, la plus récente d'abord.
 *   GET ?action=versions&ws=…&t=prestations&id=…   → {current, versions: [{vid, at, u, who, kind, data}]}
 *   GET ?action=deleted&ws=…&t=prestations          → enregistrements supprimés : leur dernière version connue
 */
if (($action === 'versions' || $action === 'deleted') && !$ADMIN) out(403, ['error' => 'role']);
if ($action === 'versions') {
    $t = (string)($_GET['t'] ?? ''); $id = (string)($_GET['id'] ?? '');
    if (!in_array($t, TABLES, true) || $id === '' || strlen($id) > 100) out(400, ['error' => 'bad_request']);
    $key = fe_key($WSR);
    $q = $db->prepare('SELECT data, u, who FROM changes WHERE space = ? AND tbl = ? AND id = ?');
    $q->execute([$key, $t, $id]);
    $cur = $q->fetch(PDO::FETCH_ASSOC) ?: null;
    $q = $db->prepare('SELECT vid, data, u, who, at, kind FROM versions WHERE space = ? AND tbl = ? AND id = ? ORDER BY vid DESC LIMIT 60');
    $q->execute([$key, $t, $id]);
    $list = [];
    foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $r) $list[] = ['vid' => (int)$r['vid'], 'at' => $r['at'], 'u' => $r['u'], 'who' => $r['who'], 'kind' => $r['kind'], 'data' => json_decode((string)$r['data'], true)];
    out(200, ['current' => $cur ? ['u' => $cur['u'], 'who' => $cur['who'], 'data' => $cur['data'] !== null ? json_decode((string)$cur['data'], true) : null] : null, 'versions' => $list]);
}
if ($action === 'deleted') {
    $t = (string)($_GET['t'] ?? '');
    if (!in_array($t, TABLES, true) || $t === 'files') out(400, ['error' => 'bad_request']);
    $key = fe_key($WSR);
    $q = $db->prepare("SELECT c.id, c.u AS deletedAt, c.who, v.data FROM changes c JOIN versions v ON v.vid = (SELECT MAX(vid) FROM versions WHERE space = c.space AND tbl = c.tbl AND id = c.id AND kind = 'avant')
        WHERE c.space = ? AND c.tbl = ? AND c.data IS NULL ORDER BY c.u DESC LIMIT 100");
    $q->execute([$key, $t]);
    $list = [];
    foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $r) $list[] = ['id' => $r['id'], 'deletedAt' => $r['deletedAt'], 'who' => $r['who'], 'data' => json_decode((string)$r['data'], true)];
    out(200, ['deleted' => $list]);
}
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
    $key = fe_key($WSR);
    // copie d'une ancienne base du même nom (supprimée puis recréée) : rien n'est écrit
    if (isset($b['gen']) && (string)$b['gen'] !== $GEN) out(409, ['error' => 'gen', 'gen' => $GEN]);
    $changes = is_array($b['changes'] ?? null) ? array_slice($b['changes'], 0, 500) : [];
    $get = $db->prepare('SELECT u, data FROM changes WHERE space = ? AND tbl = ? AND id = ?');
    $put = $db->prepare('INSERT OR REPLACE INTO changes (space, tbl, id, data, u, who) VALUES (?, ?, ?, ?, ?, ?)');
    $applied = 0; $skipped = 0; $own = null; $ownOld = null;
    $db->exec('BEGIN IMMEDIATE');
    try {
        foreach ($changes as $c) {
            $t = (string)($c['t'] ?? ''); $id = (string)($c['id'] ?? ''); $u = (string)($c['u'] ?? '');
            if (!in_array($t, TABLES, true) || $id === '' || strlen($id) > 100 || $u === '' || strlen($u) > 40) continue;
            $get->execute([$key, $t, $id]);
            $prev = $get->fetch(PDO::FETCH_ASSOC);
            $old = $prev ? $prev['u'] : false;
            // la version la plus récente l'emporte
            $d = array_key_exists('d', $c) ? $c['d'] : null;
            $who = (string)($U['email'] ?? '');
            // version plus ancienne que celle du serveur : pas appliquée, mais gardée dans l'historique
            if ($old !== false && strcmp((string)$old, $u) > 0) { if ($ADMIN) fe_keep_refused($db, $key, $t, $id, $d, $u, $who); $skipped++; continue; }
            // presta remplie (complétée, facturée) : une version « pas encore remplie » (copie en retard d'un appareil) ne
            // la remplace jamais — le formulaire ne permet pas de revenir en arrière, seul un retard peut l'envoyer
            if ($t === 'prestations' && $prev && $prev['data'] !== null && is_array($d)) {
                $was = json_decode((string)$prev['data'], true);
                if (is_array($was) && in_array($was['status'] ?? '', ['completee', 'facturee'], true) && in_array($d['status'] ?? '', ['a_trier', 'planifiee', 'a_completer'], true)) { fe_keep_refused($db, $key, $t, $id, $d, $u, $who); $skipped++; continue; }
            }
            // ce que chaque rôle peut écrire : le sous-traitant ne modifie que sa propre fiche ; le magasinier ni les
            // documents (factures…), ni les coûts, ni l'équipe, ni les réglages de la société (IBAN, gabarits, mails…)
            if (!$ADMIN && ($t !== 'users' && (($U['role'] ?? '') !== 'warehouse' || in_array($t, ADMIN_ONLY, true)))) { $skipped++; continue; }
            if ($t === 'settings' && !$ADMIN) {
                $oldSet = $prev && $prev['data'] !== null ? json_decode((string)$prev['data'], true) : null;
                if (!is_array($oldSet) || !is_array($d)) { $skipped++; continue; }
                $keep = $oldSet;
                foreach (STAFF_SETTINGS as $k) { if (array_key_exists($k, $d)) $keep[$k] = $d[$k]; else unset($keep[$k]); }
                $keep['updatedAt'] = $d['updatedAt'] ?? ($oldSet['updatedAt'] ?? null);
                $d = $keep;
            }
            if ($t === 'users') {
                $oldData = $prev && $prev['data'] !== null ? json_decode((string)$prev['data'], true) : null;
                $d = user_push($id, $d, is_array($oldData) ? $oldData : null, $U, $ADMIN);
                if ($d === false) { $skipped++; continue; }
                $c['d'] = $d;
            }
            $data = $d !== null ? json_encode($d, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) : null;
            $put->execute([$key, $t, $id, $data, $u, (string)($U['email'] ?? '')]);
            $applied++;
            // comptes v2 : TON compte (ta propre fiche) — mot de passe ou MFA changés dans l'application → compte global.
            // La fiche de quelqu'un d'autre ne touche jamais à son compte (un administrateur de base ne prend pas un compte).
            if ($t === 'users' && $id === (string)$U['id'] && is_array($c['d'] ?? null)) { $own = $c['d']; $ownOld = $oldData ?? null; }
        }
        $db->exec('COMMIT');
        if (!empty($own) && strtolower((string)($own['email'] ?? '')) === strtolower((string)($U['email'] ?? ''))) {
            $f = [];
            $acctPass = (string)(fe_account((string)$own['email'])['pass'] ?? '');
            if (!empty($own['passHash']) && !empty($own['salt']) && (string)$own['passHash'] !== $acctPass) { $f['salt'] = (string)$own['salt']; $f['pass'] = (string)$own['passHash']; }
            // la fiche reprend simplement le mot de passe du compte (appareil qui vient de se connecter) : ce n'est pas
            // un changement de mot de passe, les sessions de cette base restent ouvertes
            elseif ($acctPass !== '' && (string)($own['passHash'] ?? '') === $acctPass && is_array($ownOld) && fe_pv($ownOld) !== fe_pv($own)) {
                $db->prepare('UPDATE sessions SET pv = ? WHERE ws = ? AND uid = ? AND pv = ?')->execute([fe_pv($own), (string)$U['ws'], (string)$own['id'], fe_pv($ownOld)]);
            }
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

if ($action === 'pull' && $SUB) {
    require __DIR__ . '/_soustraitant.php';
    $key = fe_key($WSR);
    $since = max(0, (int)($_GET['since'] ?? 0));
    $q = $db->prepare('SELECT MAX(seq) FROM changes WHERE space = ?');
    $q->execute([$key]);
    $max = (int)($q->fetchColumn() ?: 0);
    // rien de nouveau dans la base : rien à renvoyer ; sinon, toute sa vue (elle remplace sa copie)
    if ($since >= $max && $since > 0) out(200, ['changes' => [], 'seq' => $max, 'more' => false, 'gen' => $GEN]);
    out(200, ['snapshot' => true, 'changes' => sub_snapshot($db, $key, $U), 'seq' => $max, 'more' => false, 'gen' => $GEN]);
}

if ($action === 'pull') {
    $key = fe_key($WSR);
    $since = max(0, (int)($_GET['since'] ?? 0));
    $limit = 1000;
    $q = $db->prepare('SELECT seq, tbl, id, data, u FROM changes WHERE space = ? AND seq > ? ORDER BY seq LIMIT ' . $limit);
    $q->execute([$key, $since]);
    $rows = $q->fetchAll(PDO::FETCH_ASSOC);
    $seq = $since;
    $changes = [];
    foreach ($rows as $r) {
        $seq = (int)$r['seq'];
        $d = $r['data'] === null ? null : json_decode($r['data'], true);
        // comptes : le mot de passe et le MFA d'un autre ne quittent jamais le serveur (seule ta propre fiche les garde)
        if ($r['tbl'] === 'users' && is_array($d) && (string)$r['id'] !== (string)$U['id']) foreach (USER_SECRETS as $k) unset($d[$k]);
        if ($r['tbl'] === 'settings' && !$ADMIN && is_array($d) && is_array($d['presta'] ?? null)) { foreach (ADMIN_PRESTA_SECRETS as $k) unset($d['presta'][$k]); $d['presta'] = (object)$d['presta']; }
        $changes[] = ['t' => $r['tbl'], 'id' => $r['id'], 'd' => $d, 'u' => $r['u']];
    }
    out(200, ['changes' => $changes, 'seq' => $seq, 'more' => count($rows) === $limit, 'gen' => $GEN]);
}

if ($action === 'next' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $b = body();
    $space_ws = fe_key($WSR);
    $k = (string)($b['key'] ?? '');
    if (!preg_match('/^([A-Z]{1,3}-\d{4}|S-[A-Za-z0-9_-]{1,40})$/', $k)) out(400, ['error' => 'bad_key']);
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

// changement de numéro d'une facture : la numérotation reprend après ce numéro
if ($action === 'setcounter' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $b = body();
    $k = (string)($b['key'] ?? '');
    if (!preg_match('/^([A-Z]{1,3}-\d{4}|S-[A-Za-z0-9_-]{1,40})$/', $k)) out(400, ['error' => 'bad_key']);
    if (!$ADMIN) out(403, ['error' => 'role']);
    $n = max(0, (int)($b['n'] ?? 0));
    $db->prepare('INSERT OR REPLACE INTO counters (space, k, n) VALUES (?, ?, ?)')->execute([fe_key($WSR), $k, $n]);
    out(200, ['ok' => true, 'n' => $n]);
}

out(400, ['error' => 'unknown_action']);
