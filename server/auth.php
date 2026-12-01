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
 *   POST ?action=admin_member {ws, email, name, role} | {ws, userId, remove:true}   → ajouter / retirer un utilisateur
 *                                                    (administrateurs de CETTE base seulement : l'administrateur du serveur n'entre pas
 *                                                    dans la base d'une autre société, ni ne voit ses utilisateurs)
 *   POST ?action=delete_base {ws, confirm}        → supprime la base du serveur (définitif ; ses appareils effacent leur copie)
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
$b = [];
if ($post) {
    $raw = (string)file_get_contents('php://input');
    $b = strlen($raw) < 100000 ? (json_decode($raw, true) ?: []) : [];
}
$acct = fe_account_session();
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
// administrateur du serveur : la liste des bases (nom, identifiant, date de création), rien de ce qui s'y passe
if ($action === 'admin_bases') {
    if (!fe_super_admin($acct)) fe_json(403, ['error' => 'role']);
    $out = [];
    $q = fe_db()->prepare('SELECT created FROM bases WHERE ws = ?');
    foreach (array_keys(fe_all_bases()) as $w) {
        $q->execute([(string)$w]);
        $out[] = ['ws' => (string)$w, 'name' => fe_base_name((string)$w), 'created' => (string)($q->fetchColumn() ?: ''), 'mine' => is_base_admin($acct, (string)$w) || in_array((string)$w, array_map(fn($x) => $x[0], fe_memberships((string)$acct['email'])), true)];
    }
    fe_json(200, ['ok' => true, 'bases' => $out]);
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
    if (!is_base_admin($acct, $w)) fe_json(403, ['error' => 'role']);
    $users = fe_users($w);
    if (!empty($b['remove'])) {
        $id = (string)($b['userId'] ?? '');
        if ($acct && in_array($id, array_map(fn($u) => (string)$u['id'], array_filter($users, fn($u) => strtolower((string)($u['email'] ?? '')) === strtolower((string)$acct['email']))), true)) fe_json(400, ['error' => 'self', 'detail' => 'Tu ne peux pas te retirer toi-même.']);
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
    $t = gmdate('Y-m-d\TH:i:s') . '.000Z';
    $u = array_merge($u ?: ['id' => bin2hex(random_bytes(10)), 'createdAt' => $t, 'salt' => '', 'passHash' => ''], ['name' => trim((string)($b['name'] ?? '')) ?: ($u['name'] ?? $email), 'email' => $email, 'role' => $role, 'active' => true]);
    fe_put_user($w, $u, (string)$acct['email']);
    fe_json(200, ['ok' => true, 'hasAccount' => (bool)fe_account($email)]);
}
if ($action === 'delete_base' && $post) {
    $w = fe_ws((string)($b['ws'] ?? ''));
    if (!$w) fe_json(400, ['error' => 'bad_ws']);
    if ($w === 'principal') fe_json(400, ['error' => 'principal', 'detail' => 'La base principale ne peut pas être supprimée.']);
    // supprimer : l'administrateur de la base, ou l'administrateur du serveur (sans rien voir de son contenu)
    if (!is_base_admin($acct, $w) && !fe_super_admin($acct)) fe_json(403, ['error' => 'role']);
    if ((string)($b['confirm'] ?? '') !== $w) fe_json(400, ['error' => 'confirm', 'detail' => 'Nom de confirmation incorrect.']);
    $db = fe_db();
    $db->exec('BEGIN IMMEDIATE');
    $db->prepare('DELETE FROM changes WHERE space = ?')->execute([fe_key($w)]);
    $db->prepare('DELETE FROM counters WHERE space = ?')->execute([fe_key($w)]);
    $db->prepare('DELETE FROM sessions WHERE ws = ?')->execute([$w]);
    $db->prepare('DELETE FROM bases WHERE ws = ?')->execute([$w]);
    $db->prepare('INSERT OR REPLACE INTO deleted_bases (ws, at, by) VALUES (?, ?, ?)')->execute([$w, gmdate('c'), (string)$acct['email']]);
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
    if (!fe_has_data()) return 'open';
    $admin = fe_any_session();
    if ($admin && ($admin['role'] ?? '') === 'admin') return 'open';
    fe_setup_code();
    return 'code';
}

if ($action === 'status') {
    if (fe_base_deleted($ws)) fe_json(200, ['ok' => true, 'deleted' => true, 'session' => false, 'users' => false, 'setup' => null, 'account' => account_info($acct), 'bases' => $acct ? fe_account_bases($acct) : []]);
    // compte connecté : ses bases ont chacune leur session (une base ajoutée depuis apparaît)
    $bases = $acct ? fe_account_bases($acct) : null;
    $u = fe_session($ws);
    fe_json(200, ['ok' => true, 'session' => (bool)$u, 'user' => $u ? public_user($u) : null, 'users' => (bool)active_users($ws), 'setup' => setup_mode($ws),
        'account' => account_info($acct), 'bases' => $bases ?? fe_open_bases()]);
}

if ($action === 'login' && $post) {
    if (fe_too_many_fails()) fe_json(429, ['error' => 'too_many', 'detail' => 'Trop d\'essais : réessaie dans 15 minutes.']);
    $email = strtolower(trim((string)($b['email'] ?? '')));
    $pass = (string)($b['password'] ?? '');
    $a = fe_check_login($email, $pass);
    if (!$a) { fe_fail(); fe_json(401, ['error' => 'bad']); }
    $secret = fe_account_totp($a);
    if ($secret) {
        $code = (string)($b['code'] ?? '');
        if ($code === '') fe_json(401, ['error' => 'mfa']);
        if (!fe_totp_ok($secret, $code)) { fe_fail(); fe_json(401, ['error' => 'mfa_bad']); }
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
    if (strlen($pass) < 6 || strlen($pass) > 72) fe_json(400, ['error' => 'bad_password', 'detail' => 'Mot de passe : 6 à 72 caractères.']);
    $n = fe_set_password((string)($b['email'] ?? ''), $pass);
    if (!$n) { fe_fail(); fe_json(404, ['error' => 'no_account', 'detail' => 'Aucun compte actif avec cet email sur le serveur.']); }
    fe_json(200, ['ok' => true, 'accounts' => $n]);
}

if ($action === 'logout' && $post) {
    // « se déconnecter » ferme toutes les bases ouvertes dans ce navigateur
    if (!empty($b['all'])) { foreach (fe_open_bases() as $x) fe_close_session($x['ws']); fe_close_account(); }
    if ($ws) fe_close_session($ws);
    fe_json(200, ['ok' => true]);
}

fe_json(400, ['error' => 'unknown_action']);
