<?php
/**
 * FabEvent — connexion au serveur avec les comptes FabEvent (à déposer à côté de sync.php).
 *
 *   GET  ?action=status&ws=…                       → {ok, session, user?, users, setup: 'open'|'code'|null}
 *   POST ?action=login  {ws, email, password, code?} → session ouverte (cookie) + compte {user}
 *                                                    401 {error:'bad'} · 401 {error:'mfa'} (code MFA demandé) · 429 trop d'essais
 *   POST ?action=setup  {ws, user, code?}           → premier compte administrateur d'une base qui n'en a pas sur le serveur
 *   POST ?action=recover {email, code, password}   → nouveau mot de passe sans email, avec le code d'installation
 *   GET  ?action=bases                             → bases ouvertes dans ce navigateur [{ws, name, role, userId}]
 *   POST ?action=logout {ws}
 *
 * Comptes v2 (comptes séparés des bases) : un compte = un email + un mot de passe, pour toutes ses bases.
 * Les bases d'un compte sont celles où son email est utilisateur : elles s'ouvrent toutes à la connexion,
 * et une base ajoutée plus tard apparaît d'elle-même. Un compte sans base voit un accueil simple.
 *   GET  ?action=account                          → {account?, bases, superAdmin}
 *   GET  ?action=admin_bases                      → nom et identifiant de chaque base (administrateur du serveur : rien de leur contenu)
 *   POST ?action=admin_create {ws, name, email, userName}   → nouvelle base, attribuée à cet email (administrateur de la base)
 *   POST ?action=admin_member {ws, email, name, role} | {ws, userId, remove:true}   → ajouter / retirer un utilisateur, changer son rôle
 *                                                    (administrateurs de cette base, ou le super admin)
 *   GET  ?action=admin_accounts                   → super admin : tous les comptes et leurs bases (rôle dans chacune)
 *   POST ?action=delete_base {ws, confirm}        → supprime la base du serveur (définitif ; ses appareils effacent leur copie)
 *   POST ?action=password {ws, current, password} → change le mot de passe de SON compte (toutes ses bases ; autres appareils déconnectés)
 *   GET|POST ?action=my_person {ws, person}       → sa fiche technicien : coordonnées (jamais tarifs/coûts) ; non-admin : « à relire »
 *   POST ?action=logout_others {ws}               → ferme ses sessions sur les autres appareils (pas celles de ce navigateur)
 *
 * Aucune dépendance aux pages internes du site : voir _fabevent.php.
 */
ini_set('display_errors', '0');
require __DIR__ . '/_fabevent.php';

header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('X-Robots-Tag: noindex, nofollow');

try { fe_db(); } catch (Throwable $e) { fe_json(500, ['error' => 'storage', 'detail' => 'SQLite indisponible sur l\'hébergement']); }

$action = (string)($_GET['action'] ?? '');
$post = ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST';
fe_json_post();
$b = [];
if ($post) {
    $raw = (string)file_get_contents('php://input');
    $b = strlen($raw) < 100000 ? (json_decode($raw, true) ?: []) : [];
}
$acct = fe_account_session();
if ($acct && fe_super_admin($acct)) fe_learn_url();   // adresse des liens envoyés par email
/** ce que l'application garde du compte connecté */
function account_info(?array $a): ?array { return $a ? ['email' => (string)$a['email'], 'name' => (string)$a['name'], 'superAdmin' => fe_super_admin($a)] : null; }
// bases du compte (sélecteur de base de l'application) : pas besoin d'indiquer une base
if ($action === 'bases') fe_json(200, ['ok' => true, 'bases' => $acct ? fe_account_bases($acct) : fe_open_bases()]);
if ($action === 'account') fe_json(200, ['ok' => true, 'account' => account_info($acct), 'bases' => $acct ? fe_account_bases($acct) : []]);

/* ---------- administration des bases ---------- */
/** administrateur de cette base (ses utilisateurs ; la supprimer) */
function is_base_admin(?array $acct, string $ws): bool {
    if (!$acct) return false;
    foreach (fe_memberships((string)$acct['email']) as [$w, $u]) if ($w === $ws && ($u['role'] ?? '') === 'admin') return true;
    return false;
}
/** utilisateurs d'une base tels que le super admin les gère (jamais le contenu de la base) */
function base_members(string $w): array {
    $out = [];
    foreach (fe_users($w) as $u) {
        if (empty($u['email'])) continue;
        $out[] = ['userId' => (string)$u['id'], 'email' => strtolower((string)$u['email']), 'name' => (string)($u['name'] ?? ''), 'role' => (string)($u['role'] ?? ''), 'active' => !empty($u['active']), 'hasAccount' => (bool)fe_account((string)$u['email'])];
    }
    usort($out, fn($x, $y) => strcmp($x['email'], $y['email']));
    return $out;
}
// super admin : les bases du serveur et leurs utilisateurs (email, nom, rôle) ; rien de leur contenu (projets, clients…)
if ($action === 'admin_bases') {
    if (!fe_super_admin($acct)) fe_json(403, ['error' => 'role']);
    $out = [];
    $q = fe_db()->prepare('SELECT created FROM bases WHERE ws = ?');
    foreach (array_keys(fe_all_bases()) as $w) {
        $q->execute([(string)$w]);
        $m = base_members((string)$w);
        $out[] = ['ws' => (string)$w, 'name' => fe_base_name((string)$w), 'created' => (string)($q->fetchColumn() ?: ''),
            'mine' => in_array(strtolower((string)$acct['email']), array_map(fn($x) => $x['active'] ? $x['email'] : '', $m), true), 'members' => $m];
    }
    fe_json(200, ['ok' => true, 'bases' => $out]);
}
// super admin : tous les comptes (une personne = un email), leurs bases et leur rôle dans chacune
if ($action === 'admin_accounts') {
    if (!fe_super_admin($acct)) fe_json(403, ['error' => 'role']);
    $people = [];
    foreach (array_keys(fe_all_bases()) as $w) foreach (base_members((string)$w) as $m) {
        $e = $m['email'];
        $people[$e] ??= ['email' => $e, 'name' => $m['name'], 'hasAccount' => $m['hasAccount'], 'mfa' => false, 'created' => '', 'bases' => []];
        if ($people[$e]['name'] === '') $people[$e]['name'] = $m['name'];
        $people[$e]['bases'][] = ['ws' => (string)$w, 'name' => fe_base_name((string)$w), 'role' => $m['role'], 'active' => $m['active'], 'userId' => $m['userId']];
    }
    foreach (fe_db()->query('SELECT email, name, totp_on, created FROM accounts')->fetchAll(PDO::FETCH_ASSOC) as $a) {
        $e = strtolower((string)$a['email']);
        $people[$e] ??= ['email' => $e, 'name' => (string)$a['name'], 'bases' => []];
        $people[$e]['hasAccount'] = true; $people[$e]['mfa'] = (bool)$a['totp_on']; $people[$e]['created'] = (string)$a['created'];
        if (($people[$e]['name'] ?? '') === '') $people[$e]['name'] = (string)$a['name'];
    }
    foreach ($people as &$p) $p['superAdmin'] = fe_super_admin(['email' => $p['email']]);
    unset($p);
    ksort($people);
    fe_json(200, ['ok' => true, 'accounts' => array_values($people)]);
}
if ($action === 'admin_create' && $post) {
    if (!fe_super_admin($acct)) fe_json(403, ['error' => 'role']);
    $w = fe_ws(strtolower((string)($b['ws'] ?? '')));
    $email = strtolower(trim((string)($b['email'] ?? '')));
    if (!$w || $w === 'demo') fe_json(400, ['error' => 'bad_ws', 'detail' => 'Identifiant de base : lettres, chiffres, tirets.']);
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) fe_json(400, ['error' => 'bad_email', 'detail' => 'Email invalide.']);
    if (isset(fe_all_bases()[$w])) fe_json(409, ['error' => 'exists', 'detail' => 'Une base porte déjà cet identifiant.']);
    $db = fe_db();
    $db->prepare('DELETE FROM deleted_bases WHERE ws = ?')->execute([$w]);
    $db->prepare('INSERT OR REPLACE INTO bases (ws, name, created, by) VALUES (?, ?, ?, ?)')->execute([$w, trim((string)($b['name'] ?? '')) ?: $w, gmdate('c'), (string)$acct['email']]);
    $t = gmdate('Y-m-d\TH:i:s') . '.000Z';
    fe_put_user($w, ['id' => bin2hex(random_bytes(10)), 'createdAt' => $t, 'name' => trim((string)($b['userName'] ?? '')), 'email' => $email, 'salt' => '', 'passHash' => '', 'role' => 'admin', 'active' => true], (string)$acct['email']);
    fe_json(200, ['ok' => true, 'ws' => $w, 'hasAccount' => (bool)fe_account($email)]);
}
if ($action === 'admin_member' && $post) {
    $w = fe_ws((string)($b['ws'] ?? ''));
    if (!$w || fe_base_deleted($w)) fe_json(400, ['error' => 'bad_ws']);
    $super = fe_super_admin($acct);
    if (!$super && !is_base_admin($acct, $w)) fe_json(403, ['error' => 'role']);
    $users = fe_users($w);
    /** il reste au moins un administrateur actif dans la base, en dehors de cet utilisateur */
    $otherAdmin = fn(string $exceptId) => (bool)array_filter($users, fn($u) => !empty($u['active']) && ($u['role'] ?? '') === 'admin' && (string)$u['id'] !== $exceptId);
    $isMe = fn(array $u) => $acct && strtolower((string)($u['email'] ?? '')) === strtolower((string)$acct['email']);
    if (!empty($b['remove'])) {
        $id = (string)($b['userId'] ?? '');
        $target = null; foreach ($users as $x) if ((string)$x['id'] === $id) $target = $x;
        if (!$target) fe_json(404, ['error' => 'not_found']);
        if ($isMe($target) && ($w === 'principal' || !$super)) fe_json(400, ['error' => 'self', 'detail' => 'Tu ne peux pas te retirer toi-même.']);
        if (($target['role'] ?? '') === 'admin' && !empty($target['active']) && !$otherAdmin($id)) fe_json(400, ['error' => 'last_admin', 'detail' => 'C\'est le dernier administrateur de cette base : nomme d\'abord un autre administrateur.']);
        fe_db()->prepare('INSERT OR REPLACE INTO changes (space, tbl, id, data, u, who) VALUES (?, ?, ?, NULL, ?, ?)')->execute([fe_key($w), 'users', $id, gmdate('Y-m-d\TH:i:s') . '.000Z', (string)$acct['email']]);
        fe_db()->prepare('DELETE FROM sessions WHERE ws = ? AND uid = ?')->execute([$w, $id]);
        fe_json(200, ['ok' => true]);
    }
    $email = strtolower(trim((string)($b['email'] ?? '')));
    $role = (string)($b['role'] ?? 'warehouse');
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) fe_json(400, ['error' => 'bad_email', 'detail' => 'Email invalide.']);
    if (!in_array($role, ['admin', 'warehouse', 'subcontractor'], true)) fe_json(400, ['error' => 'bad_role']);
    $u = null;
    foreach ($users as $x) if (strtolower((string)($x['email'] ?? '')) === $email) $u = $x;
    if ($u && ($u['role'] ?? '') === 'admin' && $role !== 'admin' && !empty($u['active'])) {
        if ($isMe($u) && $w === 'principal') fe_json(400, ['error' => 'self', 'detail' => 'Tu restes administrateur de la base principale.']);
        if (!$otherAdmin((string)$u['id'])) fe_json(400, ['error' => 'last_admin', 'detail' => 'C\'est le dernier administrateur de cette base : nomme d\'abord un autre administrateur.']);
    }
    $t = gmdate('Y-m-d\TH:i:s') . '.000Z';
    $u = array_merge($u ?: ['id' => bin2hex(random_bytes(10)), 'createdAt' => $t, 'salt' => '', 'passHash' => ''], ['name' => trim((string)($b['name'] ?? '')) ?: ($u['name'] ?? $email), 'email' => $email, 'role' => $role, 'active' => true]);
    fe_put_user($w, $u, (string)$acct['email']);
    fe_json(200, ['ok' => true, 'hasAccount' => (bool)fe_account($email)]);
}
if ($action === 'delete_base' && $post) {
    $w = fe_ws((string)($b['ws'] ?? ''));
    if (!$w) fe_json(400, ['error' => 'bad_ws']);
    // supprimer : l'administrateur de la base, ou l'administrateur du serveur (sans rien voir de son contenu)
    if (!is_base_admin($acct, $w) && !fe_super_admin($acct)) fe_json(403, ['error' => 'role']);
    if ((string)($b['confirm'] ?? '') !== $w) fe_json(400, ['error' => 'confirm', 'detail' => 'Nom de confirmation incorrect.']);
    // base par défaut : l'administrateur du serveur (son premier administrateur) est retenu avant qu'elle disparaisse
    if ($w === 'principal') fe_server_owner();
    $db = fe_db();
    $db->exec('BEGIN IMMEDIATE');
    $db->prepare('DELETE FROM changes WHERE space = ?')->execute([fe_key($w)]);
    $db->prepare('DELETE FROM counters WHERE space = ?')->execute([fe_key($w)]);
    $db->prepare('DELETE FROM sessions WHERE ws = ?')->execute([$w]);
    $db->prepare('DELETE FROM bases WHERE ws = ?')->execute([$w]);
    $db->prepare('INSERT OR REPLACE INTO deleted_bases (ws, at, by) VALUES (?, ?, ?)')->execute([$w, gmdate('c'), (string)$acct['email']]);
    try { $db->prepare('DELETE FROM secrets WHERE ws = ?')->execute([$w]); } catch (Throwable $e) { /* table créée par rentman.php ou peppol.php */ }
    try { $db->prepare('DELETE FROM peppol_sends WHERE ws = ?')->execute([$w]); } catch (Throwable $e) { /* table créée par peppol.php */ }
    try { $db->prepare('DELETE FROM reset_tokens WHERE space = ?')->execute([fe_key($w)]); } catch (Throwable $e) { /* table créée par public.php */ }
    $db->exec('COMMIT');
    fe_json(200, ['ok' => true]);
}

/* ---------- connexion : compte global (la base est facultative) ---------- */
if ($action === 'login' && $post && fe_ws($b['ws'] ?? ($_GET['ws'] ?? '')) === null) $b['ws'] = '';

$ws = fe_ws($b['ws'] ?? ($_GET['ws'] ?? ''));
if (!$ws && !in_array($action, ['login', 'logout', 'recover'], true)) fe_json(400, ['error' => 'bad_ws']);

/** Ce que l'application garde du compte (pour se connecter aussi hors ligne sur cet appareil). */
function public_user(array $u): array {
    return array_intersect_key($u, array_flip(['id', 'createdAt', 'updatedAt', 'name', 'email', 'salt', 'passHash', 'role', 'personId', 'active', 'totpSecret', 'totpOn', 'oauth']));
}
function active_users(string $ws): array { return array_values(array_filter(fe_users($ws), fn($u) => !empty($u['active']))); }
/** Création du premier compte : libre sur un serveur vierge, sinon code d'installation (ou admin connecté d'une autre base). */
function setup_mode(string $ws): ?string {
    if (active_users($ws)) return null;
    // libre seulement sur un serveur vraiment vierge : sans données, sans compte et sans base supprimée
    // (sinon, après la suppression de toutes les bases, n'importe qui pourrait recréer la base principale)
    if (!fe_has_data() && !fe_has_accounts() && !fe_db()->query('SELECT 1 FROM deleted_bases LIMIT 1')->fetchColumn()) return 'open';
    if (fe_super_admin(fe_account_session())) return 'open';
    $admin = fe_any_session();
    if ($admin && ($admin['role'] ?? '') === 'admin') return 'open';
    fe_setup_code();
    return 'code';
}

if ($action === 'status') {
    if (fe_base_deleted($ws)) fe_json(200, ['ok' => true, 'deleted' => true, 'session' => false, 'users' => false, 'accounts' => fe_has_accounts(), 'setup' => null, 'account' => account_info($acct), 'bases' => $acct ? fe_account_bases($acct) : []]);
    // compte connecté : ses bases ont chacune leur session (une base ajoutée depuis apparaît)
    $bases = $acct ? fe_account_bases($acct) : null;
    $u = fe_session($ws);
    fe_json(200, ['ok' => true, 'session' => (bool)$u, 'user' => $u ? public_user($u) : null, 'users' => (bool)active_users($ws), 'accounts' => fe_has_accounts(), 'setup' => setup_mode($ws),
        'account' => account_info($acct), 'bases' => $bases ?? fe_open_bases()]);
}

if ($action === 'login' && $post) {
    $email = strtolower(trim((string)($b['email'] ?? '')));
    if (fe_too_many_fails($email)) fe_json(429, ['error' => 'too_many', 'detail' => 'Trop d\'essais : réessaie dans 15 minutes.']);
    $pass = (string)($b['password'] ?? '');
    $a = strlen($pass) <= 200 ? fe_check_login($email, $pass) : null;
    if (!$a) { fe_fail($email); fe_json(401, ['error' => 'bad']); }
    $secret = fe_account_totp($a);
    if ($secret) {
        $code = (string)($b['code'] ?? '');
        if ($code === '') fe_json(401, ['error' => 'mfa']);
        if (!fe_totp_ok($secret, $code)) { fe_fail($email); fe_json(401, ['error' => 'mfa_bad']); }
    }
    fe_open_account($a);
    // toutes les bases de ce compte s'ouvrent (sessions) ; le compte de la base demandée est renvoyé s'il y est
    $bases = fe_account_bases($a);
    $user = null;
    if ($ws) foreach (fe_memberships($email) as [$w, $u]) if ($w === $ws) $user = $u;
    // l'appareil garde le mot de passe du compte pour se connecter aussi hors ligne
    if ($user) $user = array_merge($user, ['salt' => (string)$a['salt'], 'passHash' => (string)$a['pass']]);
    fe_json(200, ['ok' => true, 'user' => $user ? public_user($user) : null, 'bases' => $bases, 'account' => account_info($a)]);
}

if ($action === 'setup' && $post) {
    // base supprimée : seul le super admin la recrée (Administration du serveur)
    if (fe_base_deleted($ws)) fe_json(409, ['error' => 'deleted', 'detail' => 'Cette base a été supprimée : connecte-toi avec le compte super admin pour créer une base.']);
    $mode = setup_mode($ws);
    if ($mode === null) fe_json(409, ['error' => 'exists']);
    if ($mode === 'code') {
        if (fe_too_many_fails()) fe_json(429, ['error' => 'too_many']);
        if (!hash_equals(fe_setup_code(), strtoupper(trim((string)($b['code'] ?? ''))))) { fe_fail(); fe_json(401, ['error' => 'setup_code']); }
    }
    $u = is_array($b['user'] ?? null) ? public_user($b['user']) : [];
    if (!preg_match('/^[A-Za-z0-9_-]{4,64}$/', (string)($u['id'] ?? '')) || !filter_var((string)($u['email'] ?? ''), FILTER_VALIDATE_EMAIL)
        || !preg_match('/^[a-f0-9]{64}$/', (string)($u['passHash'] ?? '')) || (string)($u['salt'] ?? '') === '') fe_json(400, ['error' => 'bad_user']);
    $u['role'] = 'admin';
    $u['active'] = true;
    $u['email'] = strtolower((string)$u['email']);
    $u['updatedAt'] = gmdate('Y-m-d\TH:i:s') . '.000Z';
    fe_db()->prepare('INSERT OR REPLACE INTO changes (space, tbl, id, data, u, who) VALUES (?, ?, ?, ?, ?, ?)')
        ->execute([fe_key($ws), 'users', $u['id'], json_encode($u, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $u['updatedAt'], (string)$u['email']]);
    if ($mode === 'code') @unlink(data_dir() . '/code-installation.txt'); // usage unique (un code de fabevent-config.php est à retirer ensuite)
    fe_open_session($ws, $u);
    // le compte global reprend ce mot de passe (s'il n'existe pas encore)
    if (!fe_account((string)$u['email'])) fe_account_save((string)$u['email'], ['name' => (string)($u['name'] ?? ''), 'salt' => (string)$u['salt'], 'pass' => (string)$u['passHash']]);
    $a = fe_account((string)$u['email']);
    if ($a && hash_equals((string)$a['pass'], (string)$u['passHash'])) fe_open_account($a);
    fe_json(200, ['ok' => true, 'user' => $u, 'bases' => $a ? fe_account_bases($a) : fe_open_bases(), 'account' => account_info($a)]);
}

// mot de passe oublié SANS email : avec le code d'installation (que seul le propriétaire lit par FTP)
if ($action === 'recover' && $post) {
    if (fe_too_many_fails()) fe_json(429, ['error' => 'too_many', 'detail' => 'Trop d\'essais : réessaie dans 15 minutes.']);
    if (!hash_equals(fe_setup_code(), strtoupper(trim((string)($b['code'] ?? ''))))) { fe_fail(); fe_json(401, ['error' => 'setup_code']); }
    $pass = (string)($b['password'] ?? '');
    if (strlen($pass) < 8 || strlen($pass) > 72) fe_json(400, ['error' => 'bad_password', 'detail' => 'Mot de passe : 8 à 72 caractères.']);
    $n = fe_set_password((string)($b['email'] ?? ''), $pass);
    if (!$n) { fe_fail(); fe_json(404, ['error' => 'no_account', 'detail' => 'Aucun compte actif avec cet email sur le serveur.']); }
    fe_json(200, ['ok' => true, 'accounts' => $n]);
}

/* ---------- mon compte (menu de l'avatar) ---------- */
// changer son mot de passe : l'actuel est demandé ; toutes ses bases le reprennent, ses autres appareils sont déconnectés
// (leurs sessions ne correspondent plus) et celui-ci reste connecté (sessions rouvertes)
if ($action === 'password' && $post) {
    if (!$acct) fe_json(401, ['error' => 'auth']);
    $email = (string)$acct['email'];
    if (fe_too_many_fails($email)) fe_json(429, ['error' => 'too_many']);
    $cur = (string)($b['current'] ?? '');
    if (strlen($cur) > 200 || !fe_check_login($email, $cur)) { fe_fail($email); fe_json(401, ['error' => 'bad_current', 'detail' => 'Mot de passe actuel incorrect.']); }
    $pass = (string)($b['password'] ?? '');
    if (strlen($pass) < 8 || strlen($pass) > 72) fe_json(400, ['error' => 'bad_password', 'detail' => 'Nouveau mot de passe : 8 à 72 caractères.']);
    if ($pass === $cur) fe_json(400, ['error' => 'bad_password', 'detail' => 'Le nouveau mot de passe est identique à l\'actuel.']);
    fe_set_password($email, $pass);
    fe_db()->prepare("DELETE FROM sessions WHERE ws = '*' AND uid = ?")->execute([$email]);
    $a = fe_account($email);
    fe_open_account($a);
    $bases = fe_account_bases($a);
    $user = null;
    foreach (fe_memberships($email) as [$w, $u]) if ($w === $ws) $user = array_merge($u, ['salt' => (string)$a['salt'], 'passHash' => (string)$a['pass']]);
    fe_json(200, ['ok' => true, 'user' => $user ? public_user($user) : null, 'bases' => $bases, 'account' => account_info($a)]);
}
// sa fiche technicien (compte relié à une personne de l'équipe) : ses coordonnées, lues et modifiées par lui-même.
// Jamais ses tarifs ni ses coûts. Un non-administrateur envoie ses changements « à relire » (comme « Ma fiche » par lien).
const MY_PERSON_FIELDS = ['name' => 120, 'phone' => 40, 'email' => 160, 'city' => 80, 'emergencyContact' => 160, 'birthDate' => 10,
    'drivingLicense' => 60, 'status' => 40, 'company' => 120, 'vatNumber' => 40, 'iban' => 40];
if ($action === 'my_person') {
    $U = fe_session($ws);
    if (!$U) fe_json(401, ['error' => 'auth']);
    $pid = (string)($U['personId'] ?? '');
    if ($pid === '') fe_json(404, ['error' => 'no_person', 'detail' => 'Ton compte n\'est relié à aucune fiche de l\'équipe.']);
    $db = fe_db();
    $q = $db->prepare("SELECT data FROM changes WHERE space = ? AND tbl = 'people' AND id = ? AND data IS NOT NULL");
    $q->execute([fe_key($ws), $pid]);
    $p = json_decode((string)$q->fetchColumn(), true);
    if (!is_array($p)) fe_json(404, ['error' => 'no_person', 'detail' => 'Ta fiche de l\'équipe est introuvable.']);
    $mine = fn(array $p) => array_intersect_key($p, MY_PERSON_FIELDS) + ['id' => $pid];
    if (!$post) fe_json(200, ['ok' => true, 'person' => $mine($p)]);
    $in = is_array($b['person'] ?? null) ? $b['person'] : [];
    $prev = [];
    foreach (MY_PERSON_FIELDS as $k => $max) {
        if (!array_key_exists($k, $in)) continue;
        $v = mb_substr(trim(preg_replace('/[\x00-\x1F\x7F]/u', '', (string)$in[$k])), 0, $max);
        if ($k === 'name' && $v === '') fe_json(400, ['error' => 'bad', 'detail' => 'Indique ton nom.']);
        if ($k === 'email' && $v !== '' && !filter_var($v, FILTER_VALIDATE_EMAIL)) fe_json(400, ['error' => 'bad', 'detail' => 'Adresse email invalide.']);
        if ($k === 'birthDate' && $v !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $v)) fe_json(400, ['error' => 'bad', 'detail' => 'Date de naissance invalide.']);
        $nv = $v === '' ? null : $v;
        if (($p[$k] ?? null) !== $nv) { $prev[$k] = $p[$k] ?? null; if ($nv === null) unset($p[$k]); else $p[$k] = $nv; }
    }
    if ($prev) {
        // l'administrateur relit les changements des autres (valeurs d'avant gardées pour annuler)
        if (($U['role'] ?? '') !== 'admin') $p['sheetReview'] = ['at' => gmdate('Y-m-d\TH:i:s') . '.000Z', 'prev' => array_merge((array)($p['sheetReview']['prev'] ?? []), $prev)];
        $t = microtime(true);
        $p['updatedAt'] = gmdate('Y-m-d\TH:i:s', (int)$t) . sprintf('.%03dZ', (int)(($t - floor($t)) * 1000));
        $db->prepare('INSERT OR REPLACE INTO changes (space, tbl, id, data, u, who) VALUES (?, ?, ?, ?, ?, ?)')
            ->execute([fe_key($ws), 'people', $pid, json_encode($p, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $p['updatedAt'], (string)($U['email'] ?? '')]);
    }
    fe_json(200, ['ok' => true, 'person' => $mine($p), 'changed' => array_keys($prev), 'review' => $prev && ($U['role'] ?? '') !== 'admin']);
}
// déconnecter ses autres appareils (navigateurs) : toutes ses sessions sauf celles de ce navigateur
if ($action === 'logout_others' && $post) {
    if (!$acct) fe_json(401, ['error' => 'auth']);
    $email = (string)$acct['email'];
    $keep = [];
    foreach ($_COOKIE as $k => $v) if (($k === 'feacct' || strncmp((string)$k, 'fe_', 3) === 0) && is_string($v) && preg_match('/^[a-f0-9]{64}$/', $v)) $keep[] = hash('sha256', $v);
    $not = $keep ? ' AND h NOT IN (' . implode(',', array_fill(0, count($keep), '?')) . ')' : '';
    $del = fe_db()->prepare('DELETE FROM sessions WHERE ws = ? AND uid = ?' . $not);
    $n = 0;
    $del->execute(array_merge(['*', $email], $keep)); $n += $del->rowCount();
    foreach (fe_memberships($email) as [$w, $u]) { $del->execute(array_merge([$w, (string)$u['id']], $keep)); $n += $del->rowCount(); }
    fe_json(200, ['ok' => true, 'closed' => $n]);
}

if ($action === 'logout' && $post) {
    // « se déconnecter » ferme toutes les bases ouvertes dans ce navigateur
    if (!empty($b['all'])) { foreach (fe_open_bases() as $x) fe_close_session($x['ws']); fe_close_account(); }
    if ($ws) fe_close_session($ws);
    fe_json(200, ['ok' => true]);
}

fe_json(400, ['error' => 'unknown_action']);
