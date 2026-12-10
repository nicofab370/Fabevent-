<?php
/**
 * FabEvent — notifications sur l'appareil (Web Push, sans bibliothèque) : clés VAPID, abonnements, envoi chiffré.
 * Bibliothèque : push.php (s'abonner depuis l'application), cron.php (récap du matin), _inbox.php (mail reçu).
 *
 * Normes : RFC 8292 (VAPID, jeton ES256) et RFC 8291 / 8188 (contenu chiffré « aes128gcm »).
 * Les clés VAPID sont créées une fois, dans le dossier privé des données (jamais dans le dépôt).
 */

const FE_PUSH_SPKI = '3059301306072a8648ce3d020106082a8648ce3d030107034200';   // en-tête DER d'une clé publique P-256

function push_b64u(string $s): string { return rtrim(strtr(base64_encode($s), '+/', '-_'), '='); }
function push_unb64u(string $s): string { return (string)base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4), true); }

function push_db(): PDO {
    $db = fe_db();
    $db->exec('CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, ws TEXT NOT NULL, uid TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created TEXT NOT NULL)');
    return $db;
}

/** Clé privée VAPID (PEM) et clé publique brute (65 octets), créées au premier appel. */
function push_vapid(): array {
    static $k = null;
    if ($k) return $k;
    $f = data_dir() . '/vapid.pem';
    $pem = is_file($f) ? (string)file_get_contents($f) : '';
    $key = $pem !== '' ? openssl_pkey_get_private($pem) : false;
    if (!$key) {
        $key = openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC]);
        if (!$key || !openssl_pkey_export($key, $pem)) throw new RuntimeException('clés de notification impossibles (openssl)');
        file_put_contents($f, $pem, LOCK_EX);
        @chmod($f, 0600);
    }
    return $k = ['key' => $key, 'public' => push_raw_public($key)];
}

function push_raw_public($key): string {
    $d = openssl_pkey_get_details($key);
    $pad = fn(string $v) => str_pad($v, 32, "\0", STR_PAD_LEFT);
    return "\x04" . $pad($d['ec']['x']) . $pad($d['ec']['y']);
}

/** Signature DER (openssl) → r||s (64 octets), comme l'attend un jeton ES256. */
function push_der_to_raw(string $der): string {
    $o = 2 + (ord($der[1]) & 0x80 ? ord($der[1]) & 0x7f : 0);
    $int = function () use ($der, &$o): string { $len = ord($der[$o + 1]); $v = substr($der, $o + 2, $len); $o += 2 + $len; return str_pad(ltrim($v, "\0"), 32, "\0", STR_PAD_LEFT); };
    return $int() . $int();
}

/** En-tête Authorization VAPID pour l'adresse d'envoi (endpoint). */
function push_auth_header(string $endpoint): string {
    $v = push_vapid();
    $u = parse_url($endpoint);
    $aud = $u['scheme'] . '://' . $u['host'] . (isset($u['port']) ? ':' . $u['port'] : '');
    $host = parse_url(fe_api_base(), PHP_URL_HOST) ?: 'localhost';
    $jwt = push_b64u(json_encode(['typ' => 'JWT', 'alg' => 'ES256'])) . '.' . push_b64u(json_encode(['aud' => $aud, 'exp' => time() + 12 * 3600, 'sub' => 'mailto:noreply@' . preg_replace('/^www\./', '', (string)$host)]));
    if (!openssl_sign($jwt, $sig, $v['key'], OPENSSL_ALGO_SHA256)) throw new RuntimeException('signature impossible');
    return 'vapid t=' . $jwt . '.' . push_b64u(push_der_to_raw($sig)) . ', k=' . push_b64u($v['public']);
}

/** Chiffre le message pour un abonnement (RFC 8291) : corps « aes128gcm » prêt à envoyer. */
function push_encrypt(string $payload, string $p256dh, string $authSecret): string {
    $ua = push_unb64u($p256dh);
    $auth = push_unb64u($authSecret);
    if (strlen($ua) !== 65 || strlen($auth) !== 16) throw new RuntimeException('abonnement invalide');
    $eph = openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC]);
    $as = push_raw_public($eph);
    $uaPem = "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode(hex2bin(FE_PUSH_SPKI) . $ua), 64, "\n") . "-----END PUBLIC KEY-----\n";
    $secret = openssl_pkey_derive(openssl_pkey_get_public($uaPem), $eph, 32);
    if ($secret === false) throw new RuntimeException('clé de l\'appareil illisible');
    $hk = fn(string $salt, string $ikm, string $info, int $len) => substr(hash_hmac('sha256', $info . "\x01", hash_hmac('sha256', $ikm, $salt, true), true), 0, $len);
    $ikm = $hk($auth, $secret, "WebPush: info\0" . $ua . $as, 32);
    $salt = random_bytes(16);
    $cek = $hk($salt, $ikm, "Content-Encoding: aes128gcm\0", 16);
    $nonce = $hk($salt, $ikm, "Content-Encoding: nonce\0", 12);
    $ct = openssl_encrypt($payload . "\x02", 'aes-128-gcm', $cek, OPENSSL_RAW_DATA, $nonce, $tag);
    return $salt . pack('N', 4096) . chr(65) . $as . $ct . $tag;
}

/** Envoie un message à un abonnement ; renvoie le code HTTP (404 / 410 : abonnement à oublier). */
function push_send(array $sub, array $msg): int {
    $body = push_encrypt(json_encode($msg, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), (string)$sub['p256dh'], (string)$sub['auth']);
    $headers = ['Content-Type: application/octet-stream', 'Content-Encoding: aes128gcm', 'TTL: 86400', 'Urgency: normal', 'Authorization: ' . push_auth_header((string)$sub['endpoint'])];
    $ctx = stream_context_create(['http' => ['method' => 'POST', 'header' => implode("\r\n", $headers), 'content' => $body, 'timeout' => 15, 'ignore_errors' => true]]);
    $r = @file_get_contents((string)$sub['endpoint'], false, $ctx);
    $code = 0;
    foreach ($http_response_header ?? [] as $h) if (preg_match('#^HTTP/\S+\s+(\d{3})#', $h, $m)) $code = (int)$m[1];
    return $r === false && !$code ? 0 : $code;
}

/** Adresse d'envoi acceptée : https, et jamais une adresse de la machine ou du réseau local. */
function push_endpoint_ok(string $url): bool {
    $u = parse_url($url);
    if (!$u || ($u['scheme'] ?? '') !== 'https' || empty($u['host'])) return getenv('FABEVENT_PUSH_TEST') === '1' && preg_match('#^http://127\.0\.0\.1:\d+/#', $url) === 1;
    $h = strtolower((string)$u['host']);
    if ($h === 'localhost' || str_ends_with($h, '.local') || str_ends_with($h, '.internal')) return false;
    if (filter_var($h, FILTER_VALIDATE_IP) && !filter_var($h, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) return false;
    return true;
}

/**
 * Envoie à tous les appareils abonnés d'une base ; $who(user) décide qui reçoit (null = tout le monde).
 * $msg : le message, ou une fonction (user) → message propre à chacun (null = rien pour lui).
 * Les abonnements périmés (404 / 410) sont retirés. Renvoie le nombre d'envois réussis.
 */
function push_to_base(string $ws, $msg, ?callable $who = null): int {
    $db = push_db();
    $q = $db->prepare('SELECT * FROM push_subs WHERE ws = ?');
    $q->execute([$ws]);
    $users = [];
    foreach (fe_users($ws) as $u) $users[(string)$u['id']] = $u;
    $ok = 0;
    foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $s) {
        $u = $users[(string)$s['uid']] ?? null;
        if (!$u || empty($u['active']) || ($who && !$who($u))) continue;
        $m = is_callable($msg) ? $msg($u) : $msg;
        if (!is_array($m)) continue;
        try { $code = push_send($s, $m); } catch (Throwable $e) { $code = 0; }
        if ($code >= 200 && $code < 300) $ok++;
        elseif ($code === 404 || $code === 410) $db->prepare('DELETE FROM push_subs WHERE endpoint = ?')->execute([$s['endpoint']]);
    }
    return $ok;
}
