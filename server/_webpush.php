<?php
/**
 * FabEvent — notifications Web Push (téléphone, ordinateur), SANS dépendance (ni composer, ni bibliothèque).
 * Bibliothèque utilisée par push.php et prestations-cron.php (ne s'ouvre pas dans un navigateur).
 *
 *  - Clés VAPID (RFC 8292) : une paire P-256 créée une fois, gardée dans le dossier privé des données
 *    (data_dir()/webpush-vapid.json, lisible par le seul propriétaire). La clé publique est donnée aux navigateurs
 *    (pushManager.subscribe) ; changer de clé oblige chaque appareil à se réabonner.
 *  - Jeton VAPID : JWT ES256 signé avec openssl_sign (signature DER convertie en R||S, 64 octets).
 *  - Message chiffré (RFC 8291, « aes128gcm », RFC 8188) : ECDH avec une clé éphémère (openssl_pkey_derive),
 *    hash_hkdf, AES-128-GCM ; en-tête salt(16) | rs(4) | idlen(1) | keyid (clé publique éphémère, 65 octets).
 *  - Envoi : curl (sinon flux HTTP de PHP), TTL 1 jour, Urgency high.
 */

if (realpath((string)($_SERVER['SCRIPT_FILENAME'] ?? '')) === realpath(__FILE__)) { http_response_code(404); exit; }
require_once __DIR__ . '/_fabevent.php';

function fe_b64u(string $s): string { return rtrim(strtr(base64_encode($s), '+/', '-_'), '='); }
function fe_b64u_dec(string $s): string {
    $s = strtr(trim($s), '-_', '+/');
    return (string)base64_decode($s . str_repeat('=', (4 - strlen($s) % 4) % 4), true);
}

/** Clé publique P-256 brute (65 octets, 0x04|X|Y) → PEM (SubjectPublicKeyInfo), pour openssl. */
function fe_p256_pem(string $raw): string {
    if (strlen($raw) !== 65 || $raw[0] !== "\x04") throw new InvalidArgumentException('clé publique P-256 invalide');
    $der = hex2bin('3059301306072a8648ce3d020106082a8648ce3d030107034200') . $raw;
    return "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode($der), 64, "\n") . "-----END PUBLIC KEY-----\n";
}
/** Clé publique brute (65 octets) d'une clé openssl P-256. */
function fe_p256_raw($key): string {
    $d = openssl_pkey_get_details($key);
    if (!$d || empty($d['ec']['x'])) throw new RuntimeException('clé EC illisible');
    $pad = fn(string $v) => str_pad($v, 32, "\0", STR_PAD_LEFT);
    return "\x04" . $pad($d['ec']['x']) . $pad($d['ec']['y']);
}
function fe_p256_new() {
    $k = openssl_pkey_new(['private_key_type' => OPENSSL_KEYTYPE_EC, 'curve_name' => 'prime256v1']);
    if (!$k) throw new RuntimeException('openssl : création de clé EC impossible');
    return $k;
}

/** Clés VAPID du serveur (créées au premier appel) : ['public' => base64url (65 octets), 'pem' => clé privée PEM]. */
function fe_vapid(): array {
    static $v = null;
    if ($v) return $v;
    $f = data_dir() . '/webpush-vapid.json';
    $j = is_file($f) ? json_decode((string)file_get_contents($f), true) : null;
    if (!is_array($j) || empty($j['pem']) || empty($j['public'])) {
        $k = fe_p256_new();
        openssl_pkey_export($k, $pem);
        $j = ['public' => fe_b64u(fe_p256_raw($k)), 'pem' => $pem, 'created' => gmdate('c')];
        // création atomique : deux requêtes simultanées ne se marchent pas dessus (la première gagne)
        $tmp = $f . '.' . bin2hex(random_bytes(4));
        file_put_contents($tmp, json_encode($j));
        @chmod($tmp, 0600);
        if (!@link($tmp, $f)) { $old = is_file($f) ? json_decode((string)file_get_contents($f), true) : null; if (is_array($old) && !empty($old['pem'])) $j = $old; else @rename($tmp, $f); }
        @unlink($tmp);
        @chmod($f, 0600);
    }
    return $v = $j;
}

/** Signature ECDSA DER (SEQUENCE { INTEGER r, INTEGER s }) → R||S (2 × 32 octets), format JWS ES256. */
function fe_der_to_jose(string $der): string {
    $p = 0;
    $len = function () use ($der, &$p): int {
        $l = ord($der[$p++]);
        if ($l & 0x80) { $n = $l & 0x7f; $l = 0; for ($i = 0; $i < $n; $i++) $l = ($l << 8) | ord($der[$p++]); }
        return $l;
    };
    if (ord($der[$p++]) !== 0x30) throw new RuntimeException('signature DER invalide');
    $len();
    $out = '';
    for ($k = 0; $k < 2; $k++) {
        if (ord($der[$p++]) !== 0x02) throw new RuntimeException('signature DER invalide');
        $l = $len();
        $v = ltrim(substr($der, $p, $l), "\0");
        $p += $l;
        $out .= str_pad($v, 32, "\0", STR_PAD_LEFT);
    }
    return $out;
}

/** En-tête Authorization VAPID pour un point d'envoi (aud = origine du service push). */
function fe_vapid_auth(string $endpoint, string $subject, int $now = 0): string {
    $now = $now ?: time();
    $u = parse_url($endpoint);
    $aud = $u['scheme'] . '://' . $u['host'] . (isset($u['port']) ? ':' . $u['port'] : '');
    $v = fe_vapid();
    $h = fe_b64u(json_encode(['typ' => 'JWT', 'alg' => 'ES256']));
    $c = fe_b64u(json_encode(['aud' => $aud, 'exp' => $now + 12 * 3600, 'sub' => $subject], JSON_UNESCAPED_SLASHES));
    if (!openssl_sign("$h.$c", $der, openssl_pkey_get_private($v['pem']), OPENSSL_ALGO_SHA256)) throw new RuntimeException('signature VAPID impossible');
    return 'vapid t=' . "$h.$c." . fe_b64u(fe_der_to_jose($der)) . ', k=' . $v['public'];
}

/**
 * Chiffre un message pour un abonnement (RFC 8291, aes128gcm). $p256dh et $auth : clés de l'abonnement (base64url).
 * $ephemeral (clé openssl) et $salt : seulement pour les tests ; sinon tirés au hasard.
 */
function fe_webpush_encrypt(string $plain, string $p256dh, string $auth, $ephemeral = null, ?string $salt = null): string {
    $ua = fe_b64u_dec($p256dh);
    $secret = fe_b64u_dec($auth);
    if (strlen($ua) !== 65 || strlen($secret) < 16) throw new InvalidArgumentException('abonnement invalide (clés)');
    $as = $ephemeral ?: fe_p256_new();
    $asPub = fe_p256_raw($as);
    $ecdh = openssl_pkey_derive(openssl_pkey_get_public(fe_p256_pem($ua)), $as, 32);
    if ($ecdh === false || strlen($ecdh) !== 32) throw new RuntimeException('ECDH impossible');
    $salt = $salt ?? random_bytes(16);
    // IKM = HKDF(sel = secret d'auth, ECDH, "WebPush: info\0" | clé UA | clé AS)
    $ikm = hash_hkdf('sha256', $ecdh, 32, "WebPush: info\0" . $ua . $asPub, $secret);
    $cek = hash_hkdf('sha256', $ikm, 16, "Content-Encoding: aes128gcm\0", $salt);
    $nonce = hash_hkdf('sha256', $ikm, 12, "Content-Encoding: nonce\0", $salt);
    // un seul enregistrement : texte | 0x02 (délimiteur du dernier enregistrement), sans remplissage
    $ct = openssl_encrypt($plain . "\x02", 'aes-128-gcm', $cek, OPENSSL_RAW_DATA, $nonce, $tag, '', 16);
    if ($ct === false) throw new RuntimeException('chiffrement impossible');
    return $salt . pack('N', 4096) . chr(65) . $asPub . $ct . $tag;
}

/** Point d'envoi accepté : https uniquement (http://127.0.0.1 seulement pour les tests, FABEVENT_WEBPUSH_TEST). */
function fe_webpush_endpoint_ok(string $endpoint): bool {
    $u = parse_url($endpoint);
    if (!$u || empty($u['host'])) return false;
    if (($u['scheme'] ?? '') === 'https') return true;
    return getenv('FABEVENT_WEBPUSH_TEST') && ($u['scheme'] ?? '') === 'http' && $u['host'] === '127.0.0.1';
}

/**
 * Envoie une notification à un abonnement ({endpoint, keys:{p256dh, auth}}).
 * $payload : {title, body, url, tag} (lu par public/push-sw.js). Renvoie le code HTTP du service push
 * (201 = remis ; 404 / 410 = abonnement expiré, à supprimer ; 0 = erreur réseau ou abonnement invalide).
 */
function fe_webpush_send(array $sub, array $payload, int $ttl = 86400): int {
    $endpoint = (string)($sub['endpoint'] ?? '');
    if (!fe_webpush_endpoint_ok($endpoint)) return 0;
    try {
        $body = fe_webpush_encrypt(json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
            (string)($sub['keys']['p256dh'] ?? ''), (string)($sub['keys']['auth'] ?? ''));
        $host = parse_url(fe_api_base(), PHP_URL_HOST) ?: 'localhost';
        $mc = getenv('FABEVENT_MAIL_CONFIG') ?: __DIR__ . '/mail-config.php';
        $cfg = is_file($mc) ? (require $mc) : [];
        $contact = (string)(is_array($cfg) ? ($cfg['replyTo'] ?? $cfg['from'] ?? '') : '');
        $subject = filter_var($contact, FILTER_VALIDATE_EMAIL) ? 'mailto:' . $contact : 'https://' . $host;
        $headers = ['Authorization: ' . fe_vapid_auth($endpoint, $subject), 'Content-Encoding: aes128gcm',
            'Content-Type: application/octet-stream', 'TTL: ' . $ttl, 'Urgency: high'];
    } catch (Throwable $e) {
        return 0;
    }
    if (function_exists('curl_init')) {
        $c = curl_init($endpoint);
        curl_setopt_array($c, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $body, CURLOPT_HTTPHEADER => $headers,
            CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 15, CURLOPT_CONNECTTIMEOUT => 8, CURLOPT_FOLLOWLOCATION => false]);
        curl_exec($c);
        $code = (int)curl_getinfo($c, CURLINFO_RESPONSE_CODE);
        curl_close($c);
        return $code;
    }
    $ctx = stream_context_create(['http' => ['method' => 'POST', 'header' => implode("\r\n", $headers), 'content' => $body,
        'timeout' => 15, 'ignore_errors' => true, 'follow_location' => 0]]);
    @file_get_contents($endpoint, false, $ctx);
    $line = $http_response_header[0] ?? '';
    return preg_match('#^HTTP/\S+\s+(\d{3})#', $line, $m) ? (int)$m[1] : 0;
}

/* ---------- abonnements expirés : liste d'exclusion côté serveur ---------- */
/*
 * Un abonnement refusé (404 / 410) n'est PAS retiré des réglages par le serveur (une écriture du serveur dans les
 * réglages pourrait écraser une modification faite au même moment sur un appareil) : il est noté ici et n'est plus
 * jamais utilisé. L'application le retire des réglages (PushToggle, liste « dead » de push.php?action=key).
 */
function fe_webpush_db(): PDO {
    $db = fe_db();
    $db->exec('CREATE TABLE IF NOT EXISTS webpush_dead (h TEXT PRIMARY KEY, ws TEXT NOT NULL, endpoint TEXT NOT NULL, at TEXT NOT NULL)');
    return $db;
}
function fe_webpush_dead(string $ws): array {
    $q = fe_webpush_db()->prepare('SELECT endpoint FROM webpush_dead WHERE ws = ?');
    $q->execute([$ws]);
    return $q->fetchAll(PDO::FETCH_COLUMN);
}
/** Abonnements utilisables d'une base (réglages synchronisés, sans les expirés). */
function fe_webpush_subs(string $ws, array $settings): array {
    $dead = array_flip(fe_webpush_dead($ws));
    $out = [];
    foreach ((array)($settings['presta']['pushSubscriptions'] ?? []) as $s) {
        if (is_array($s) && !empty($s['endpoint']) && !isset($dead[(string)$s['endpoint']])) $out[(string)$s['endpoint']] = $s;
    }
    return array_values($out);
}
/** Envoie à tous les abonnements de la base ; note les expirés. Renvoie [envoyés, échecs, expirés]. */
function fe_webpush_all(string $ws, array $settings, array $payload): array {
    $sent = 0; $failed = 0; $dead = 0;
    foreach (fe_webpush_subs($ws, $settings) as $s) {
        $code = fe_webpush_send($s, $payload);
        if ($code >= 200 && $code < 300) { $sent++; continue; }
        if ($code === 404 || $code === 410) {
            $dead++;
            fe_webpush_db()->prepare('INSERT OR REPLACE INTO webpush_dead (h, ws, endpoint, at) VALUES (?, ?, ?, ?)')
                ->execute([hash('sha256', $ws . '|' . $s['endpoint']), $ws, (string)$s['endpoint'], gmdate('c')]);
        } else $failed++;
    }
    return [$sent, $failed, $dead];
}

/** Réglages synchronisés d'une base (enregistrement « main » de la table settings). */
function fe_settings_of(string $ws): array {
    $q = fe_db()->prepare("SELECT data FROM changes WHERE space = ? AND tbl = 'settings' AND id = 'main'");
    $q->execute([fe_key($ws)]);
    $s = json_decode((string)($q->fetchColumn() ?: ''), true);
    return is_array($s) ? $s : [];
}
