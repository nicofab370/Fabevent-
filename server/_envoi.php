<?php
/**
 * FabEvent — envoi d'un email simple (texte, pièces jointes) avec la config de mail-config.php (SMTP, sinon mail()).
 * Bibliothèque : public.php (mot de passe oublié, réponses), cron.php (récap du matin).
 */

function mail_cfg(): array {
    $f = getenv('FABEVENT_MAIL_CONFIG') ?: __DIR__ . '/mail-config.php';
    $c = is_file($f) ? (require $f) : [];
    return is_array($c) ? $c : [];
}
function smtp_send(array $s, string $from, array $rcpt, string $data): void {
    $host = (string)$s['host']; $port = (int)($s['port'] ?? 587); $secure = (string)($s['secure'] ?? ($port === 465 ? 'ssl' : 'tls'));
    $ctx = stream_context_create(['ssl' => ['verify_peer' => true, 'verify_peer_name' => true]]);
    $fp = @stream_socket_client(($secure === 'ssl' ? 'ssl://' : 'tcp://') . "$host:$port", $errno, $err, 20, STREAM_CLIENT_CONNECT, $ctx);
    if (!$fp) throw new RuntimeException("Connexion SMTP impossible ($err)");
    stream_set_timeout($fp, 30);
    $read = function () use ($fp): string { $r = ''; while (($l = fgets($fp, 1024)) !== false) { $r .= $l; if (strlen($l) < 4 || $l[3] === ' ') break; } return $r; };
    $cmd = function (string $c, array $ok) use ($fp, $read): string {
        if ($c !== '') fwrite($fp, $c . "\r\n");
        $r = $read();
        if (!in_array((int)substr($r, 0, 3), $ok, true)) throw new RuntimeException('SMTP : ' . trim(preg_replace('/\s+/', ' ', $r)));
        return $r;
    };
    $cmd('', [220]);
    $ehlo = 'EHLO ' . (gethostname() ?: 'localhost');
    $cmd($ehlo, [250]);
    if ($secure === 'tls') {
        $cmd('STARTTLS', [220]);
        if (!stream_socket_enable_crypto($fp, true, STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT | STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT)) throw new RuntimeException('STARTTLS refusé');
        $cmd($ehlo, [250]);
    }
    if (!empty($s['user'])) {
        $cmd('AUTH LOGIN', [334]);
        $cmd(base64_encode((string)$s['user']), [334]);
        $cmd(base64_encode((string)($s['pass'] ?? '')), [235]);
    }
    $cmd("MAIL FROM:<$from>", [250]);
    foreach ($rcpt as $r) $cmd("RCPT TO:<$r>", [250, 251]);
    $cmd('DATA', [354]);
    fwrite($fp, preg_replace('/^\./m', '..', $data) . "\r\n.\r\n");
    $cmd('', [250]);
    @fwrite($fp, "QUIT\r\n");
    fclose($fp);
}
/** Envoie un email texte simple ; ['ok'=>true] ou ['ok'=>false,'error'=>…]. */
/** $atts : pièces jointes [['name' => …, 'type' => …, 'data' => contenu binaire]] ; $bcc : copie cachée */
function send_mail_simple(string $to, string $subject, string $text, array $atts = [], string $bcc = ''): array {
    $cfg = mail_cfg();
    $host = parse_url(fe_api_base(), PHP_URL_HOST) ?: 'localhost';
    $from = (string)($cfg['from'] ?? ('noreply@' . preg_replace('/^www\./', '', explode(':', $host)[0])));
    $fromName = (string)($cfg['fromName'] ?? 'FabEvent');
    $outbox = getenv('FABEVENT_MAIL_OUTBOX') ?: ($cfg['outbox'] ?? '');
    $hdr = fn(string $s) => preg_match('/^[\x20-\x7e]*$/', $s) ? $s : '=?UTF-8?B?' . base64_encode($s) . '?=';

    $reply = (string)($cfg['replyTo'] ?? '');
    $headers = "From: " . $hdr($fromName) . " <$from>\r\n" . (filter_var($reply, FILTER_VALIDATE_EMAIL) ? "Reply-To: $reply\r\n" : '') . "MIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\nX-Mailer: FabEvent";
    $body = chunk_split(base64_encode(str_replace(["\r\n", "\r"], "\n", $text)));
    if ($atts) {
        // texte + pièces jointes (multipart/mixed)
        $bd = 'fe-' . bin2hex(random_bytes(8));
        $headers = "From: " . $hdr($fromName) . " <$from>\r\n" . (filter_var($reply, FILTER_VALIDATE_EMAIL) ? "Reply-To: $reply\r\n" : '') . "MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=\"$bd\"\r\nX-Mailer: FabEvent";
        $parts = "--$bd\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" . $body;
        foreach ($atts as $a) {
            $n = preg_replace('/[^\w.-]+/', '-', (string)$a['name']);
            $parts .= "--$bd\r\nContent-Type: " . preg_replace('/[^\w.\/+-]/', '', (string)$a['type']) . "; name=\"$n\"\r\nContent-Disposition: attachment; filename=\"$n\"\r\nContent-Transfer-Encoding: base64\r\n\r\n" . chunk_split(base64_encode((string)$a['data']));
        }
        $body = $parts . "--$bd--\r\n";
    }
    $rcpt = [$to];
    if ($bcc !== '' && filter_var($bcc, FILTER_VALIDATE_EMAIL) && strcasecmp($bcc, $to) !== 0) $rcpt[] = $bcc;
    try {
        if ($outbox) {
            if (!is_dir($outbox)) @mkdir($outbox, 0700, true);
            $eml = "To: $to\r\n" . (count($rcpt) > 1 ? "Bcc: {$rcpt[1]}\r\n" : '') . "Subject: " . $hdr($subject) . "\r\n" . $headers . "\r\n\r\n" . $body;
            if (@file_put_contents($outbox . '/' . gmdate('Ymd-His') . '-' . bin2hex(random_bytes(4)) . '.eml', $eml) === false) return ['ok' => false, 'error' => 'outbox'];
            return ['ok' => true];
        }
        if (!empty($cfg['smtp']['host'])) {
            smtp_send($cfg['smtp'], $from, $rcpt, "To: $to\r\nSubject: " . $hdr($subject) . "\r\n" . $headers . "\r\n\r\n" . $body);
            return ['ok' => true];
        }
        if (count($rcpt) > 1) $headers .= "\r\nBcc: " . $rcpt[1];
        if (!@mail($to, $hdr($subject), $body, $headers, '-f' . $from)) return ['ok' => false, 'error' => "la fonction mail() de l'hébergement a refusé l'envoi"];
        return ['ok' => true];
    } catch (Throwable $e) {
        return ['ok' => false, 'error' => $e->getMessage()];
    }
}
