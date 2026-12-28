<?php
/**
 * FabEvent — bibliothèque commune des scripts serveur (sync.php, mail.php, public.php, oauth.php, auth.php).
 *
 * FabEvent est AUTONOME : aucune dépendance aux pages internes du site. La connexion se fait avec les
 * comptes FabEvent eux-mêmes (ceux de l'écran de connexion de l'application, table « users » synchronisée) :
 *   - mot de passe vérifié ici (même hachage que l'application : SHA-256 de « sel:motdepasse ») ;
 *   - code MFA (TOTP) exigé si le compte l'a activé ;
 *   - session = cookie « fe_<base> » (HttpOnly, limité au dossier de FabEvent), 60 jours, prolongé à l'usage ;
 *   - un changement de mot de passe ou la désactivation du compte ferme ses sessions.
 *
 * Données : une base SQLite dans un dossier privé, hors du web si possible :
 *   1. variable d'environnement FABEVENT_DATA (tests) ;
 *   2. 'data_dir' de fabevent-config.php (à côté de ce fichier, facultatif) ;
 *   3. <dossier parent du site>/fabevent-prive (hors du web) ;
 *   4. sinon api/_donnees (protégé par .htaccess).
 */

// la version de PHP n'est pas annoncée aux visiteurs
if (!headers_sent()) header_remove('X-Powered-By');
if (realpath((string)($_SERVER['SCRIPT_FILENAME'] ?? '')) === realpath(__FILE__)) { http_response_code(404); exit; }

const FE_SESSION_DAYS = 60;
const FE_SPACE = 'commun';            // espace des données (le même qu'avant : rien n'est déplacé)
const FE_STAFF = ['admin', 'warehouse']; // rôles qui synchronisent (un sous-traitant ne reçoit pas toute la base)

function fe_config(): array {
    static $c = null;
    if ($c !== null) return $c;
    $f = getenv('FABEVENT_CONFIG') ?: __DIR__ . '/fabevent-config.php';
    $v = is_file($f) ? (require $f) : [];
    // _site.php : écrit par la mise en ligne (adresse publique) ; fabevent-config.php l'emporte toujours
    $site = !getenv('FABEVENT_CONFIG') && is_file(__DIR__ . '/_site.php') ? (require __DIR__ . '/_site.php') : [];
    return $c = array_merge(is_array($site) ? $site : [], is_array($v) ? $v : []);
}

function fe_https(): bool {
    $v = fn(string $k) => strtolower(trim((string)($_SERVER[$k] ?? '')));
    // HTTPS direct, ou derrière un proxy / CDN (OVH, Cloudflare…) qui le signale autrement
    return ($v('HTTPS') !== '' && $v('HTTPS') !== 'off') || $v('REQUEST_SCHEME') === 'https'
        || str_starts_with($v('HTTP_X_FORWARDED_PROTO'), 'https') || $v('HTTP_X_FORWARDED_SSL') === 'on'
        || $v('HTTP_X_FORWARDED_PORT') === '443' || str_contains($v('HTTP_CF_VISITOR'), 'https') || $v('SERVER_PORT') === '443';
}

/** Adresse retenue en http:// alors que la requête arrive en HTTPS sur le même hôte : on garde HTTPS (liens « sécurisés »). */
function fe_upgrade_https(string $url): string {
    if (!fe_https() || !preg_match('#^http://([^/:]+)(:80)?(/.*)?$#i', $url, $m)) return $url;
    $host = strtolower(preg_replace('/:\d+$/', '', (string)($_SERVER['HTTP_HOST'] ?? '')));
    return strtolower($m[1]) === $host ? 'https://' . $m[1] . ($m[3] ?? '') : $url;
}

function fe_protect(string $dir): void {
    if (!is_file($dir . '/.htaccess')) @file_put_contents($dir . '/.htaccess', "Require all denied\nDeny from all\n");
    if (!is_file($dir . '/index.html')) @file_put_contents($dir . '/index.html', '');
}

/** Dossier privé des données de FabEvent (créé au besoin). */
function data_dir(): string {
    static $d = null;
    if ($d !== null) return $d;
    $env = getenv('FABEVENT_DATA');
    if ($env) { if (!is_dir($env)) @mkdir($env, 0700, true); return $d = $env; }
    $cfg = (string)(fe_config()['data_dir'] ?? '');
    if ($cfg !== '') { if (!is_dir($cfg)) @mkdir($cfg, 0700, true); return $d = $cfg; }
    $root = rtrim((string)($_SERVER['DOCUMENT_ROOT'] ?? ''), '/');
    if ($root !== '') {
        $out = dirname($root) . '/fabevent-prive';
        if (is_dir($out) || (is_writable(dirname($root)) && @mkdir($out, 0700, true))) {
            if (is_writable($out)) return $d = $out;
        }
    }
    $in = __DIR__ . '/_donnees';
    if (!is_dir($in)) @mkdir($in, 0700, true);
    fe_protect($in);
    return $d = $in;
}

/**
 * Première ouverture du nouveau dossier : reprise UNE fois de la base de synchro existante
 * (ancien emplacement : dossier privé des pages internes). Simple copie de fichier, aucune dépendance ensuite.
 */
function fe_migrate(string $file): void {
    if (is_file($file) || getenv('FABEVENT_DATA')) return;
    $root = rtrim((string)($_SERVER['DOCUMENT_ROOT'] ?? ''), '/');
    $old = [];
    foreach ((array)(fe_config()['old_data_files'] ?? []) as $f) $old[] = (string)$f;
    if ($root !== '') { $old[] = dirname($root) . '/fabri-prive/fabevent-sync.sqlite'; $old[] = $root . '/interne/_data/fabevent-sync.sqlite'; }
    foreach ($old as $f) {
        if (!is_file($f)) continue;
        try {
            // VACUUM INTO : copie cohérente, journal WAL compris
            $src = new PDO('sqlite:' . $f, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
            $src->exec('VACUUM INTO ' . $src->quote($file));
        } catch (Throwable $e) {
            @copy($f, $file);
        }
        if (is_file($file)) { @chmod($file, 0600); @file_put_contents(dirname($file) . '/reprise.txt', 'Base reprise de ' . $f . ' le ' . gmdate('c') . "\n"); }
        return;
    }
}

/** Base SQLite de FabEvent (tables créées au besoin). */
function fe_db(): PDO {
    static $db = null;
    if ($db) return $db;
    $file = data_dir() . '/fabevent-sync.sqlite';
    fe_migrate($file);
    $db = new PDO('sqlite:' . $file, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    $db->exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
    $db->exec('CREATE TABLE IF NOT EXISTS changes (seq INTEGER PRIMARY KEY AUTOINCREMENT, space TEXT NOT NULL, tbl TEXT NOT NULL, id TEXT NOT NULL,
        data TEXT, u TEXT NOT NULL, who TEXT, UNIQUE(space, tbl, id))');
    $db->exec('CREATE INDEX IF NOT EXISTS changes_space_seq ON changes(space, seq)');
    $db->exec('CREATE TABLE IF NOT EXISTS counters (space TEXT NOT NULL, k TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(space, k))');
    $db->exec('CREATE TABLE IF NOT EXISTS sessions (h TEXT PRIMARY KEY, ws TEXT NOT NULL, uid TEXT NOT NULL, pv TEXT NOT NULL, exp INTEGER NOT NULL)');
    $db->exec('CREATE TABLE IF NOT EXISTS login_fails (ip TEXT NOT NULL, t INTEGER NOT NULL)');
    // comptes v2 : un compte (email + mot de passe) par personne, valable pour toutes ses bases ;
    // les bases d'un compte = les bases où son email est un utilisateur actif (table « users » de chaque base)
    $db->exec('CREATE TABLE IF NOT EXISTS accounts (email TEXT PRIMARY KEY, name TEXT, salt TEXT, pass TEXT, totp TEXT, totp_on INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL)');
    $db->exec('CREATE TABLE IF NOT EXISTS bases (ws TEXT PRIMARY KEY, name TEXT, created TEXT NOT NULL, by TEXT)');
    $db->exec('CREATE TABLE IF NOT EXISTS deleted_bases (ws TEXT PRIMARY KEY, at TEXT NOT NULL, by TEXT)');
    fe_versions_schema($db);
    @chmod($file, 0600);
    return $db;
}

/**
 * Historique des versions : RIEN n'est jamais perdu.
 * Chaque fois qu'un enregistrement est remplacé ou supprimé (par n'importe quel script : synchro, boîte mail, page
 * publique, MCP…), sa version précédente est copiée dans « versions » par un déclencheur SQLite. Une version envoyée
 * par un appareil mais refusée (plus ancienne, ou qui ferait revenir une presta remplie en arrière) y est gardée aussi
 * (kind « refusee »). 50 versions par enregistrement (3 pour les fichiers joints, lourds).
 */
function fe_versions_schema(PDO $db): void {
    $db->exec('CREATE TABLE IF NOT EXISTS versions (vid INTEGER PRIMARY KEY AUTOINCREMENT, space TEXT NOT NULL, tbl TEXT NOT NULL, id TEXT NOT NULL,
        data TEXT, u TEXT, who TEXT, at TEXT NOT NULL, kind TEXT NOT NULL)');
    $db->exec('CREATE INDEX IF NOT EXISTS versions_rec ON versions(space, tbl, id, vid)');
    $db->exec("CREATE TRIGGER IF NOT EXISTS changes_keep_version BEFORE INSERT ON changes BEGIN
        INSERT INTO versions (space, tbl, id, data, u, who, at, kind)
            SELECT space, tbl, id, data, u, who, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'avant' FROM changes
            WHERE space = NEW.space AND tbl = NEW.tbl AND id = NEW.id AND data IS NOT NULL AND data IS NOT NEW.data;
    END");
    $db->exec("CREATE TRIGGER IF NOT EXISTS versions_prune AFTER INSERT ON versions BEGIN
        DELETE FROM versions WHERE space = NEW.space AND tbl = NEW.tbl AND id = NEW.id AND vid NOT IN
            (SELECT vid FROM versions WHERE space = NEW.space AND tbl = NEW.tbl AND id = NEW.id ORDER BY vid DESC
             LIMIT (CASE WHEN NEW.tbl = 'files' THEN 3 ELSE 50 END));
    END");
}

/** Version envoyée par un appareil mais pas appliquée : gardée quand même (récupérable dans l'historique). */
function fe_keep_refused(PDO $db, string $space, string $tbl, string $id, $data, string $u, string $who): void {
    if ($tbl === 'files' || $data === null) return;
    $db->prepare("INSERT INTO versions (space, tbl, id, data, u, who, at, kind) VALUES (?, ?, ?, ?, ?, ?, ?, 'refusee')")
        ->execute([$space, $tbl, $id, json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $u, $who, gmdate('Y-m-d\TH:i:s') . '.000Z']);
}

/**
 * Sauvegarde complète du serveur, une fois par jour (au premier passage de la journée) : copie cohérente de la base
 * (VACUUM INTO) dans <dossier des données>/sauvegardes/fabevent-AAAA-MM-JJ.sqlite ; les 30 dernières sont gardées.
 * Ne bloque jamais l'appel en cours : la moindre erreur est ignorée.
 */
function fe_daily_backup(): void {
    try {
        $dir = data_dir() . '/sauvegardes';
        $file = $dir . '/fabevent-' . gmdate('Y-m-d') . '.sqlite';
        if (is_file($file)) return;
        if (!is_dir($dir)) @mkdir($dir, 0700, true);
        if (function_exists('fe_protect')) fe_protect($dir);
        $lock = @fopen($dir . '/.verrou', 'c');
        if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) return;
        if (!is_file($file)) {
            $tmp = $file . '.tmp';
            @unlink($tmp);
            fe_db()->exec('VACUUM INTO ' . fe_db()->quote($tmp));
            if (is_file($tmp)) { @chmod($tmp, 0600); @rename($tmp, $file); }
        }
        $all = glob($dir . '/fabevent-*.sqlite') ?: [];
        sort($all);
        foreach (array_slice($all, 0, max(0, count($all) - 30)) as $old) @unlink($old);
        flock($lock, LOCK_UN); fclose($lock);
    } catch (Throwable $e) { /* sauvegarde ratée : réessayée au prochain appel */ }
}

function fe_ws($v): ?string {
    $w = (string)$v;
    return preg_match('/^[a-z0-9_-]{1,40}$/i', $w) ? $w : null;
}
/** Clé d'espace d'une base dans la table changes. */
function fe_key(string $ws): string { return FE_SPACE . '/' . $ws; }

/** Comptes FabEvent d'une base (enregistrements de la table users). */
function fe_users(string $ws): array {
    $q = fe_db()->prepare("SELECT data FROM changes WHERE space = ? AND tbl = 'users' AND data IS NOT NULL");
    $q->execute([fe_key($ws)]);
    $out = [];
    foreach ($q->fetchAll(PDO::FETCH_COLUMN) as $raw) { $u = json_decode((string)$raw, true); if (is_array($u) && !empty($u['id'])) $out[] = $u; }
    return $out;
}
function fe_user_by_id(string $ws, string $id): ?array {
    $q = fe_db()->prepare("SELECT data FROM changes WHERE space = ? AND tbl = 'users' AND id = ?");
    $q->execute([fe_key($ws), $id]);
    $u = json_decode((string)($q->fetchColumn() ?: ''), true);
    return is_array($u) ? $u : null;
}
/** Empreinte du mot de passe : si elle change, les sessions du compte sont fermées. */
function fe_pv(array $u): string { return substr((string)($u['passHash'] ?? ''), 0, 16); }

function fe_cookie_name(string $ws): string { return 'fe_' . $ws; }
/** Chemin du cookie : le dossier de l'application (ex. /fabevent/), jamais tout le site. */
function fe_cookie_path(): string {
    $p = str_replace('\\', '/', dirname(dirname((string)($_SERVER['SCRIPT_NAME'] ?? '/api/x.php'))));
    return rtrim($p, '/') . '/';
}
function fe_set_cookie(string $ws, string $val, int $exp): void {
    setcookie(fe_cookie_name($ws), $val, ['expires' => $exp, 'path' => fe_cookie_path(), 'secure' => fe_https(), 'httponly' => true, 'samesite' => 'Lax']);
}

/** Ouvre une session pour ce compte (cookie). */
function fe_open_session(string $ws, array $u): void {
    $tok = bin2hex(random_bytes(32));
    $exp = time() + FE_SESSION_DAYS * 86400;
    $db = fe_db();
    $db->prepare('DELETE FROM sessions WHERE exp < ?')->execute([time()]);
    $db->prepare('INSERT INTO sessions (h, ws, uid, pv, exp) VALUES (?, ?, ?, ?, ?)')->execute([hash('sha256', $tok), $ws, (string)$u['id'], fe_pv($u), $exp]);
    fe_set_cookie($ws, $tok, $exp);
    $_COOKIE[fe_cookie_name($ws)] = $tok;
}
function fe_close_session(string $ws): void {
    $tok = (string)($_COOKIE[fe_cookie_name($ws)] ?? '');
    if ($tok !== '') fe_db()->prepare('DELETE FROM sessions WHERE h = ?')->execute([hash('sha256', $tok)]);
    fe_set_cookie($ws, '', time() - 3600);
}

/** Compte connecté sur cette base, ou null. La session est prolongée à l'usage (une fois par jour). */
function fe_session(string $ws): ?array {
    $tok = (string)($_COOKIE[fe_cookie_name($ws)] ?? '');
    if (!preg_match('/^[a-f0-9]{64}$/', $tok)) return null;
    $db = fe_db();
    $h = hash('sha256', $tok);
    $q = $db->prepare('SELECT * FROM sessions WHERE h = ? AND ws = ?');
    $q->execute([$h, $ws]);
    $s = $q->fetch(PDO::FETCH_ASSOC);
    if (!$s || (int)$s['exp'] < time()) return null;
    $u = fe_user_by_id($ws, (string)$s['uid']);
    if (!$u || empty($u['active']) || fe_pv($u) !== (string)$s['pv']) {
        $db->prepare('DELETE FROM sessions WHERE h = ?')->execute([$h]);
        return null;
    }
    if ((int)$s['exp'] < time() + (FE_SESSION_DAYS - 1) * 86400) {
        $exp = time() + FE_SESSION_DAYS * 86400;
        $db->prepare('UPDATE sessions SET exp = ? WHERE h = ?')->execute([$exp, $h]);
        fe_set_cookie($ws, $tok, $exp);
    }
    return $u + ['ws' => $ws];
}

/** Toutes les bases où ce navigateur a une session (cookies fe_*). */
function fe_any_session(): ?array {
    foreach ($_COOKIE as $k => $v) {
        if (strncmp((string)$k, 'fe_', 3) !== 0) continue;
        $ws = fe_ws(substr((string)$k, 3));
        if ($ws && ($u = fe_session($ws)) && in_array((string)($u['role'] ?? ''), FE_STAFF, true)) return $u;
    }
    return null;
}

function fe_json(int $status, array $data): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

/** API : compte connecté (personnel : admin ou entrepôt) sur cette base, sinon 401 / 403 en JSON. */
function fe_require(?string $ws, bool $subcontractor = false): array {
    $u = $ws ? fe_session($ws) : fe_any_session();
    if (!$u) fe_json(401, ['error' => 'auth']);
    // sous-traitant : seulement là où c'est prévu (sync.php lui sert ses jobs, nettoyés)
    $ok = in_array((string)($u['role'] ?? ''), FE_STAFF, true) || ($subcontractor && $ws && ($u['role'] ?? '') === 'subcontractor');
    if (!$ok) fe_json(403, ['error' => 'role']);
    return $u;
}

/* ---------- MFA (TOTP, RFC 6238 : HMAC-SHA-1, 30 s, 6 chiffres — comme src/totp.ts) ---------- */
function fe_b32(string $s): string {
    $abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    $s = strtoupper(preg_replace('/[^A-Z2-7]/i', '', $s));
    $bits = ''; $out = '';
    for ($i = 0; $i < strlen($s); $i++) $bits .= str_pad(decbin(strpos($abc, $s[$i])), 5, '0', STR_PAD_LEFT);
    for ($i = 0; $i + 8 <= strlen($bits); $i += 8) $out .= chr(bindec(substr($bits, $i, 8)));
    return $out;
}
function fe_totp_ok(string $secret, string $code): bool {
    $code = preg_replace('/\s/', '', $code);
    if (!preg_match('/^\d{6}$/', $code)) return false;
    $key = fe_b32($secret);
    $t = (int)floor(time() / 30);
    for ($w = -1; $w <= 1; $w++) {
        $h = hash_hmac('sha1', pack('J', $t + $w), $key, true);
        $o = ord($h[19]) & 15;
        $n = ((ord($h[$o]) & 127) << 24) | (ord($h[$o + 1]) << 16) | (ord($h[$o + 2]) << 8) | ord($h[$o + 3]);
        if (hash_equals(str_pad((string)($n % 1000000), 6, '0', STR_PAD_LEFT), $code)) return true;
    }
    return false;
}

/* ---------- limite des essais ratés (par adresse IP, et par compte visé) ---------- */
function fe_ip(): string { return hash('sha256', (string)($_SERVER['REMOTE_ADDR'] ?? '')); }
/** clé d'un compte visé (email) : 10 essais ratés par quart d'heure, quelle que soit l'adresse IP de l'attaquant */
function fe_who(string $email): string { return hash('sha256', 'compte:' . strtolower(trim($email))); }
function fe_too_many_fails(string $email = ''): bool {
    $q = fe_db()->prepare('SELECT COUNT(*) FROM login_fails WHERE ip = ? AND t > ?');
    $q->execute([fe_ip(), time() - 900]);
    if ((int)$q->fetchColumn() >= 10) return true;
    if ($email === '') return false;
    $q->execute([fe_who($email), time() - 900]);
    return (int)$q->fetchColumn() >= 10;
}
function fe_fail(string $email = ''): void {
    $db = fe_db();
    $db->prepare('DELETE FROM login_fails WHERE t < ?')->execute([time() - 3600]);
    $db->prepare('INSERT INTO login_fails (ip, t) VALUES (?, ?)')->execute([fe_ip(), time()]);
    if ($email !== '') $db->prepare('INSERT INTO login_fails (ip, t) VALUES (?, ?)')->execute([fe_who($email), time()]);
}
/**
 * Limite d'usage (envoi d'emails, formulaires publics…) : au plus $max fois par $window secondes pour cette clé.
 * Renvoie false quand la limite est atteinte ; sinon compte cet usage.
 */
function fe_rate(string $kind, string $key, int $max, int $window): bool {
    $db = fe_db();
    $k = hash('sha256', 'usage:' . $kind . ':' . $key);
    $q = $db->prepare('SELECT COUNT(*) FROM login_fails WHERE ip = ? AND t > ?');
    $q->execute([$k, time() - $window]);
    if ((int)$q->fetchColumn() >= $max) return false;
    $db->prepare('DELETE FROM login_fails WHERE t < ?')->execute([time() - 86400]);
    $db->prepare('INSERT INTO login_fails (ip, t) VALUES (?, ?)')->execute([$k, time()]);
    return true;
}

/**
 * Requêtes qui modifient quelque chose : JSON seulement. Un formulaire d'un autre site ne peut pas envoyer de JSON
 * sans l'accord du serveur (CORS) : protège contre les requêtes forgées (CSRF), en plus des cookies SameSite.
 */
function fe_json_post(): void {
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'POST') return;
    $ct = strtolower((string)($_SERVER['CONTENT_TYPE'] ?? $_SERVER['HTTP_CONTENT_TYPE'] ?? ''));
    if (strpos($ct, 'application/json') !== 0) fe_json(415, ['error' => 'json_only']);
}

/**
 * Adresse publique de l'API (pour les liens envoyés par email) : jamais l'en-tête Host d'une requête, qu'un attaquant
 * choisit (il détournerait les liens de réinitialisation vers son site). 'app_url' de fabevent-config.php
 * (ex. https://mon-site/fabevent/), sinon le nom du serveur configuré chez l'hébergeur.
 */
function fe_api_base(): string {
    $own = rtrim((string)(fe_config()['app_url'] ?? ''), '/');
    $dir = rtrim(str_replace('\\', '/', dirname((string)($_SERVER['SCRIPT_NAME'] ?? '/api/x.php'))), '/');
    $sub = basename($dir) !== '' ? '/' . basename($dir) : '';
    if ($own !== '' && preg_match('#^https?://[^/\s]+#i', $own)) return fe_upgrade_https($own) . $sub;
    // adresse retenue quand le super admin s'est servi de FabEvent (voir fe_learn_url)
    try {
        $q = fe_db()->query("SELECT v FROM meta WHERE k = 'app_url'");
        $seen = $q ? (string)($q->fetchColumn() ?: '') : '';
        if ($seen !== '') return fe_upgrade_https($seen) . $sub;
    } catch (Throwable $e) { /* table pas encore créée */ }
    $name = (string)($_SERVER['SERVER_NAME'] ?? 'localhost');
    if (!preg_match('/^[a-z0-9.-]+$/i', $name) && !filter_var(trim($name, '[]'), FILTER_VALIDATE_IP)) $name = 'localhost';
    $port = (int)($_SERVER['SERVER_PORT'] ?? 0);
    $https = fe_https();
    $hostPort = $name . (($port && $port !== ($https ? 443 : 80)) ? ':' . $port : '');
    return ($https ? 'https' : 'http') . '://' . $hostPort . $dir;
}

/**
 * Retient l'adresse de FabEvent telle que le super admin connecté l'utilise (une fois, sans 'app_url' configurée) :
 * les liens envoyés par email ne dépendent alors jamais d'une requête anonyme, même si le serveur web reprend
 * l'en-tête Host du navigateur pour son propre nom.
 */
function fe_learn_url(): void {
    if (trim((string)(fe_config()['app_url'] ?? '')) !== '') return;
    $host = (string)($_SERVER['HTTP_HOST'] ?? '');
    if (!preg_match('/^[a-z0-9.-]+(:\d{1,5})?$/i', $host) && !preg_match('/^\[[0-9a-f:]+\](:\d{1,5})?$/i', $host)) return;
    $db = fe_db();
    $db->exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    $q = $db->query("SELECT v FROM meta WHERE k = 'app_url'");
    $old = (string)($q->fetchColumn() ?: '');
    // retenue en http:// : remplacée dès que le super admin passe en HTTPS sur le même hôte
    if ($old !== '' && fe_upgrade_https($old) === $old) return;
    $dir = rtrim(str_replace('\\', '/', dirname(dirname((string)($_SERVER['SCRIPT_NAME'] ?? '/api/x.php')))), '/');
    $db->prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('app_url', ?)")->execute([(fe_https() ? 'https' : 'http') . '://' . strtolower($host) . $dir]);
}

/* ---------- première installation ---------- */
/** Code d'installation (fichier dans le dossier privé, à lire par FTP) : exigé pour créer le premier compte d'un serveur qui a déjà des données. */
function fe_setup_code(): string {
    // code choisi dans fabevent-config.php (dossier api/, accessible par FTP) : 'setup_code' => '…' (8 caractères min.)
    $own = strtoupper(trim((string)(fe_config()['setup_code'] ?? '')));
    if (strlen($own) >= 8) return $own;
    $f = data_dir() . '/code-installation.txt';
    $c = is_file($f) ? trim((string)file_get_contents($f)) : '';
    if (!preg_match('/^[A-Z0-9]{10}$/', $c)) {
        $abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; $c = '';
        for ($i = 0; $i < 10; $i++) $c .= $abc[random_int(0, strlen($abc) - 1)];
        @file_put_contents($f, $c . "\n");
        @chmod($f, 0600);
    }
    return $c;
}
/** Le serveur a-t-il déjà des données (n'importe quelle base) ? */
function fe_has_data(): bool {
    return (bool)fe_db()->query('SELECT 1 FROM changes LIMIT 1')->fetchColumn();
}

/**
 * Nouveau mot de passe pour tous les comptes actifs de cet email, dans toutes les bases (une même personne
 * peut avoir un compte dans « principal » et dans une base de société). Même hachage que l'application.
 * Renvoie le nombre de comptes modifiés. Les sessions ouvertes avec l'ancien mot de passe sont fermées.
 */
function fe_set_password(string $email, string $pass): int {
    $email = strtolower(trim($email));
    if ($email === '') return 0;
    // compte global (créé s'il n'existe pas encore : invitation)
    // pas de compte créé pour un email qui n'est utilisateur d'aucune base
    $cs = fe_config_super();
    if (!fe_account($email) && !fe_memberships($email) && !($cs && $cs['email'] === $email)) return 0;
    $salt = bin2hex(random_bytes(16));
    $nm = (string)(fe_account($email)['name'] ?? '');
    if ($nm === '') foreach (fe_accounts($email) as [, $m]) if (!empty($m['name'])) { $nm = (string)$m['name']; break; }
    fe_account_save($email, ['salt' => $salt, 'pass' => hash('sha256', $salt . ':' . $pass), 'name' => $nm]);
    $db = fe_db();
    $q = $db->prepare("SELECT space, id, data FROM changes WHERE tbl = 'users' AND data LIKE ?");
    $q->execute(['%' . $email . '%']); // filtre large ; l'email exact est vérifié ci-dessous
    $put = $db->prepare('INSERT OR REPLACE INTO changes (space, tbl, id, data, u, who) VALUES (?, ?, ?, ?, ?, ?)');
    $n = 0;
    foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $r) {
        $u = json_decode((string)$r['data'], true);
        if (!is_array($u) || strtolower((string)($u['email'] ?? '')) !== $email || empty($u['active'])) continue;
        // même sel et même empreinte que le compte : l'appareil qui renvoie sa fiche ne change rien au compte
        $u['salt'] = $salt;
        $u['passHash'] = hash('sha256', $salt . ':' . $pass);
        $t = microtime(true);
        $u['updatedAt'] = gmdate('Y-m-d\TH:i:s', (int)$t) . sprintf('.%03dZ', (int)(($t - floor($t)) * 1000));
        $put->execute([$r['space'], 'users', $r['id'], json_encode($u, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $u['updatedAt'], 'mot-de-passe']);
        $n++;
    }
    return $n;
}

/** Comptes actifs de cet email, dans toutes les bases : [[ws, compte], …]. */
function fe_accounts(string $email): array {
    $email = strtolower(trim($email));
    if ($email === '') return [];
    $q = fe_db()->prepare("SELECT space, data FROM changes WHERE tbl = 'users' AND data LIKE ?");
    $q->execute(['%' . $email . '%']);
    $out = [];
    foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $r) {
        $u = json_decode((string)$r['data'], true);
        $prefix = FE_SPACE . '/';
        if (!is_array($u) || empty($u['active']) || strtolower((string)($u['email'] ?? '')) !== $email || strncmp((string)$r['space'], $prefix, strlen($prefix)) !== 0) continue;
        $out[] = [substr((string)$r['space'], strlen($prefix)), $u];
    }
    return $out;
}

/** Nom affiché d'une base : le nom de sa société (Paramètres → Ma société), sinon le nom donné à sa création, sinon son identifiant. */
function fe_base_name(string $ws): string {
    $q = fe_db()->prepare("SELECT data FROM changes WHERE space = ? AND tbl = 'settings' AND id = 'main'");
    $q->execute([fe_key($ws)]);
    $s = json_decode((string)($q->fetchColumn() ?: ''), true);
    $n = trim((string)($s['company']['name'] ?? ''));
    if ($n !== '' && $n !== 'FabEvent') return $n;
    $q = fe_db()->prepare('SELECT name FROM bases WHERE ws = ?');
    $q->execute([$ws]);
    $b = trim((string)($q->fetchColumn() ?: ''));
    return $b !== '' ? $b : ($n !== '' ? $n : $ws);
}

/* ================= comptes v2 : comptes séparés des bases ================= */

/** Base supprimée du serveur (ses appareils effacent leur copie). */
function fe_base_deleted(string $ws): bool {
    $q = fe_db()->prepare('SELECT 1 FROM deleted_bases WHERE ws = ?');
    $q->execute([$ws]);
    return (bool)$q->fetchColumn();
}
function fe_account(string $email): ?array {
    $q = fe_db()->prepare('SELECT * FROM accounts WHERE email = ?');
    $q->execute([strtolower(trim($email))]);
    $a = $q->fetch(PDO::FETCH_ASSOC);
    return $a ?: null;
}
function fe_account_save(string $email, array $f): void {
    $email = strtolower(trim($email));
    $cur = fe_account($email) ?: ['email' => $email, 'name' => '', 'salt' => '', 'pass' => '', 'totp' => null, 'totp_on' => 0, 'created' => gmdate('c')];
    $a = array_merge($cur, array_intersect_key($f, array_flip(['name', 'salt', 'pass', 'totp', 'totp_on'])));
    fe_db()->prepare('INSERT OR REPLACE INTO accounts (email, name, salt, pass, totp, totp_on, created) VALUES (?, ?, ?, ?, ?, ?, ?)')
        ->execute([$email, (string)$a['name'], (string)$a['salt'], (string)$a['pass'], $a['totp'] ?: null, (int)$a['totp_on'], (string)$a['created']]);
}
/** Les bases de cet email (utilisateur actif), sans les bases supprimées : [[ws, utilisateur], …]. */
function fe_memberships(string $email): array {
    return array_values(array_filter(fe_accounts($email), fn($x) => !fe_base_deleted($x[0])));
}
/**
 * Vérifie email + mot de passe. Le compte global est la référence ; un ancien compte (mot de passe
 * enregistré dans une base) devient compte global à sa première connexion.
 */
function fe_check_login(string $email, string $pass): ?array {
    $email = strtolower(trim($email));
    if ($email === '' || $pass === '') return null;
    $a = fe_account($email);
    // super admin de fabevent-config.php : son mot de passe du fichier ouvre toujours son compte (créé au besoin)
    $cs = fe_config_super();
    if ($cs && $cs['email'] === $email && fe_config_super_ok($cs, $pass)) {
        if (!$a || (string)$a['pass'] === '') {
            $salt = bin2hex(random_bytes(16));
            fe_account_save($email, ['name' => $cs['name'] ?: (string)($a['name'] ?? ''), 'salt' => $salt, 'pass' => hash('sha256', $salt . ':' . $pass)]);
            $a = fe_account($email);
        }
        return $a;
    }
    if ($a && (string)$a['pass'] !== '') return hash_equals((string)$a['pass'], hash('sha256', (string)$a['salt'] . ':' . $pass)) ? $a : null;
    // reprise d'un ancien compte : le mot de passe doit être celui de TOUTES ses fiches qui en ont un
    // (une fiche créée ailleurs avec ton email et un autre mot de passe ne permet pas de prendre ton compte)
    $withPass = array_values(array_filter(fe_memberships($email), fn($x) => !empty($x[1]['passHash'])));
    if (!$withPass) return null;
    $totp = '';
    foreach ($withPass as [, $u]) {
        if (!hash_equals((string)$u['passHash'], hash('sha256', (string)($u['salt'] ?? '') . ':' . $pass))) return null;
        if (!$totp && !empty($u['totpOn']) && !empty($u['totpSecret'])) $totp = (string)$u['totpSecret'];
    }
    $u = $withPass[0][1];
    fe_account_save($email, ['name' => (string)($u['name'] ?? ''), 'salt' => (string)$u['salt'], 'pass' => (string)$u['passHash'], 'totp' => $totp ?: null, 'totp_on' => $totp ? 1 : 0]);
    return fe_account($email);
}
/** Code MFA du compte (réglé par la personne elle-même ; jamais imposé depuis la base d'un autre). */
function fe_account_totp(array $a): ?string {
    return !empty($a['totp_on']) && !empty($a['totp']) ? (string)$a['totp'] : null;
}

/** Session du compte (cookie « feacct », indépendant des bases). */
function fe_open_account(array $a): void {
    $tok = bin2hex(random_bytes(32));
    $exp = time() + FE_SESSION_DAYS * 86400;
    fe_db()->prepare('INSERT INTO sessions (h, ws, uid, pv, exp) VALUES (?, ?, ?, ?, ?)')->execute([hash('sha256', $tok), '*', (string)$a['email'], substr((string)$a['pass'], 0, 16), $exp]);
    setcookie('feacct', $tok, ['expires' => $exp, 'path' => fe_cookie_path(), 'secure' => fe_https(), 'httponly' => true, 'samesite' => 'Lax']);
    $_COOKIE['feacct'] = $tok;
}
function fe_account_session(): ?array {
    $tok = (string)($_COOKIE['feacct'] ?? '');
    if (!preg_match('/^[a-f0-9]{64}$/', $tok)) return null;
    $q = fe_db()->prepare("SELECT * FROM sessions WHERE h = ? AND ws = '*'");
    $q->execute([hash('sha256', $tok)]);
    $s = $q->fetch(PDO::FETCH_ASSOC);
    if (!$s || (int)$s['exp'] < time()) return null;
    $a = fe_account((string)$s['uid']);
    if (!$a || substr((string)$a['pass'], 0, 16) !== (string)$s['pv']) return null;
    return $a;
}
function fe_close_account(): void {
    $tok = (string)($_COOKIE['feacct'] ?? '');
    if ($tok !== '') fe_db()->prepare('DELETE FROM sessions WHERE h = ?')->execute([hash('sha256', $tok)]);
    setcookie('feacct', '', ['expires' => time() - 3600, 'path' => fe_cookie_path(), 'secure' => fe_https(), 'httponly' => true, 'samesite' => 'Lax']);
}
/**
 * Bases du compte, une session ouverte pour chacune (une base ajoutée à ce compte apparaît d'elle-même) :
 * [{ws, name, role, userId, email}]
 */
function fe_account_bases(array $a): array {
    $out = [];
    foreach (fe_memberships((string)$a['email']) as [$ws, $u]) {
        $cur = fe_session($ws);
        if (!$cur || (string)$cur['id'] !== (string)$u['id']) fe_open_session($ws, $u);
        $out[] = ['ws' => $ws, 'name' => fe_base_name($ws), 'role' => (string)($u['role'] ?? ''), 'userId' => (string)$u['id'], 'email' => (string)($u['email'] ?? '')];
    }
    usort($out, fn($x, $y) => strcmp($x['name'], $y['name']));
    return $out;
}
/**
 * Super admin (administrateur du serveur) : UNE personne. Emails de 'super_admins' (fabevent-config.php) si la liste existe ;
 * sinon le premier administrateur de la base « principal », retenu une fois pour toutes (un administrateur ajouté plus tard
 * à « principal » ne devient pas super admin).
 */
/**
 * Super admin défini sur le serveur, hors de l'application : 'super_admin' => ['email' => …, 'password' => …]
 * dans fabevent-config.php (déposé par FTP). Il se connecte toujours, même quand le serveur n'a plus aucune base,
 * et crée les bases. Mot de passe en clair (12 caractères min.) ou empreinte de password_hash().
 */
function fe_config_super(): ?array {
    $s = fe_config()['super_admin'] ?? null;
    if (!is_array($s)) return null;
    $e = strtolower(trim((string)($s['email'] ?? '')));
    $p = (string)($s['password'] ?? '');
    $hashed = (bool)preg_match('/^\$(2y|argon2i|argon2id)\$/', $p);
    if (!filter_var($e, FILTER_VALIDATE_EMAIL) || (!$hashed && strlen($p) < 12)) return null;
    return ['email' => $e, 'password' => $p, 'hashed' => $hashed, 'name' => trim((string)($s['name'] ?? ''))];
}
/** mot de passe du super admin de fabevent-config.php */
function fe_config_super_ok(array $cs, string $pass): bool {
    if ($pass === '' || strlen($pass) > 200) return false;
    return $cs['hashed'] ? password_verify($pass, $cs['password']) : hash_equals(hash('sha256', $cs['password']), hash('sha256', $pass));
}
/** le serveur a des comptes (ou un super admin défini dans fabevent-config.php) */
function fe_has_accounts(): bool {
    return fe_config_super() !== null || (bool)fe_db()->query('SELECT 1 FROM accounts LIMIT 1')->fetchColumn();
}

function fe_super_admin(?array $a): bool {
    if (!$a) return false;
    $email = strtolower((string)$a['email']);
    $cs = fe_config_super();
    if ($cs && $cs['email'] === $email) return true;
    $list = array_map(fn($x) => strtolower(trim((string)$x)), (array)(fe_config()['super_admins'] ?? []));
    if ($list) return in_array($email, $list, true);
    $owner = fe_server_owner();
    return $owner !== '' && $owner === $email;
}
/** email du super admin retenu sur ce serveur ('' tant que « principal » n'a pas d'administrateur) */
function fe_server_owner(): string {
    $db = fe_db();
    $db->exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    $q = $db->query("SELECT v FROM meta WHERE k = 'owner'");
    $v = (string)($q->fetchColumn() ?: '');
    if ($v !== '') return $v;
    $admins = array_values(array_filter(fe_users('principal'), fn($u) => !empty($u['active']) && ($u['role'] ?? '') === 'admin' && !empty($u['email'])));
    if (!$admins) return '';
    usort($admins, fn($x, $y) => strcmp((string)($x['createdAt'] ?? ''), (string)($y['createdAt'] ?? '')));
    $v = strtolower((string)$admins[0]['email']);
    $db->prepare("INSERT OR IGNORE INTO meta (k, v) VALUES ('owner', ?)")->execute([$v]);
    return $v;
}
/** Toutes les bases du serveur (non supprimées) : ws => true */
function fe_all_bases(): array {
    $out = [];
    foreach (fe_db()->query("SELECT DISTINCT space FROM changes WHERE space LIKE '" . FE_SPACE . "/%'")->fetchAll(PDO::FETCH_COLUMN) as $sp) $out[substr((string)$sp, strlen(FE_SPACE) + 1)] = true;
    foreach (fe_db()->query('SELECT ws FROM bases')->fetchAll(PDO::FETCH_COLUMN) as $ws) $out[(string)$ws] = true;
    foreach (array_keys($out) as $ws) if (fe_base_deleted((string)$ws) || !fe_ws($ws)) unset($out[$ws]);
    ksort($out);
    return $out;
}
/** Utilisateurs (adhésions) d'une base, actifs ou non. */
function fe_put_user(string $ws, array $u, string $who): void {
    $u['updatedAt'] = gmdate('Y-m-d\TH:i:s') . sprintf('.%03dZ', (int)(fmod(microtime(true), 1) * 1000));
    fe_db()->prepare('INSERT OR REPLACE INTO changes (space, tbl, id, data, u, who) VALUES (?, ?, ?, ?, ?, ?)')
        ->execute([fe_key($ws), 'users', (string)$u['id'], json_encode($u, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $u['updatedAt'], $who]);
}

/** Bases ouvertes dans ce navigateur (une session par base) : pour passer de l'une à l'autre. */
function fe_open_bases(): array {
    $out = [];
    foreach ($_COOKIE as $k => $v) {
        if (strncmp((string)$k, 'fe_', 3) !== 0) continue;
        $ws = fe_ws(substr((string)$k, 3));
        if (!$ws || !($u = fe_session($ws))) continue;
        $out[] = ['ws' => $ws, 'name' => fe_base_name($ws), 'role' => (string)($u['role'] ?? ''), 'userId' => (string)$u['id'], 'email' => (string)($u['email'] ?? '')];
    }
    usort($out, fn($a, $b) => strcmp($a['name'], $b['name']));
    return $out;
}

/**
 * Réglages des mails (mail-config.php, tableau vide sans fichier).
 * Toujours relu (le cache PHP d'OVH garderait sinon l'ancienne version un moment après une modification par FTP),
 * et les serveurs d'exemple (« smtp.exemple.be ») sont ignorés : sans SMTP, l'envoi passe par l'hébergement.
 */
function fe_load_mail_cfg(): array {
    $f = getenv('FABEVENT_MAIL_CONFIG') ?: __DIR__ . '/mail-config.php';
    if (!is_file($f)) return [];
    if (function_exists('opcache_invalidate')) @opcache_invalidate($f, true);
    $c = require $f;
    if (!is_array($c)) return [];
    $placeholder = fn($h) => !is_string($h) || trim($h) === '' || stripos($h, 'exemple.') !== false || stripos($h, 'example.') !== false;
    if (isset($c['smtp']) && (!is_array($c['smtp']) || $placeholder($c['smtp']['host'] ?? ''))) unset($c['smtp']);
    // boîte IMAP d'exemple : pas de relève, mais on garde le reste du bloc (cronKey des tâches planifiées)
    if (isset($c['inbox']['host']) && $placeholder($c['inbox']['host'])) unset($c['inbox']['host']);
    return $c;
}
