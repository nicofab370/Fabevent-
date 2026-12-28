<?php
/**
 * FabEvent — pages publiques pour les techniciens (à déposer à côté de sync.php).
 * Pas de connexion : chaque lien porte une clé secrète, impossible à deviner.
 *
 *   ?r=<jeton>   demande de disponibilité : le technicien répond « disponible / pas disponible » (poste par poste)
 *   ?s=<clé>     formulaire d'inscription : un technicien s'ajoute à ta base (fiche « à valider » dans FabEvent)
 *   ?m=<jeton>   « ma fiche » : un technicien déjà dans ta base met à jour ses coordonnées (modifs « à relire » dans FabEvent)
 *   ?d=<jeton>   devis : le client accepte / refuse en ligne (statut « accepté » = projet confirmé), ou demande une modification ;
 *                chaque ouverture est comptée (vues, historique) ; mot de passe facultatif ; devis « hors ligne » = lien coupé
 *   ?o=<jeton>   propriétaire de matériel : voit son matériel et quand il est utilisé, bloque ses dates (au plus ce qui est à lui)
 *   ?cal=<jeton> agenda d'un technicien (abonnement iCal : ses postes, « [Option] » tant que non confirmé)
 *   ?agenda=<jeton> page d'abonnement à cet agenda (Google, iPhone/Mac, Outlook)
 *   ?f=<clé>&c=<code> fiche publique d'un article (QR de l'étiquette) : photo, colisage, utilisation, documents —
 *                sans prix, client, projet ni emplacement ; &doc=<id> télécharge un document de l'article
 *   ?pw=<jeton>  mot de passe oublié : formulaire de nouveau mot de passe (jeton à usage unique, 2 h,
 *                envoyé par email via POST ?action=reset_request {email} — même config mail que mail.php)
 *
 * Les réponses sont enregistrées dans la base de synchronisation : elles arrivent dans FabEvent toutes seules.
 */
ini_set('display_errors', '0');
require __DIR__ . '/_fabevent.php';   // seulement pour la base de données : aucune connexion n'est demandée ici

header('Content-Type: text/html; charset=utf-8');
set_exception_handler(function (Throwable $e) {
    error_log('FabEvent public.php : ' . $e->getMessage());
    if (!headers_sent()) http_response_code(500);
    echo '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Erreur</title>'
        . '<p style="font:16px system-ui;max-width:520px;margin:40px auto;padding:0 16px">Le service est momentanément indisponible. Réessaie dans quelques minutes ou contacte l\'organisateur.</p>';
});
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('X-Robots-Tag: noindex, nofollow');
header('Referrer-Policy: no-referrer');
header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");

$db = fe_db();

function h($v): string { return htmlspecialchars((string)$v, ENT_QUOTES, 'UTF-8'); }
function now_u(): string { $t = microtime(true); return gmdate('Y-m-d\TH:i:s', (int)$t) . sprintf('.%03dZ', (int)(($t - floor($t)) * 1000)); }
function rid(): string { return bin2hex(random_bytes(10)); }
/** devis en ligne : tri des tableaux du devis par colonne (contenu de kit gardé sous son kit), regroupement par catégorie au choix */
const DOC_SORT_JS = '(function(){var root=document.getElementById("docv");if(!root)return;var tools=document.getElementById("sorttools");tools.hidden=false;'
    . 'var grp=document.getElementById("grp"),tables=[].slice.call(root.querySelectorAll("table")).filter(function(t){return t.tHead&&t.tBodies[0]&&t.tBodies[0].rows.length>1;});'
    . 'tables.forEach(function(t){t._orig=[].slice.call(t.tBodies[0].rows);});'
    . 'function val(r,i){var c=r.cells[i];if(!c)return"";var s=c.textContent.replace(/[\\s\\u00a0\\u202f]/g,"");var n=s.replace(/[€%]/g,"").replace(/\\.(?=\\d{3})/g,"").replace(",",".").match(/^-?\\d+(\\.\\d+)?/);return n&&/^[-\\d.,€%()j]*$/.test(s.replace(/\\(\\d+j\\)/,""))?parseFloat(n[0]):c.textContent.trim().toLowerCase();}'
    . 'function cmp(a,b){return typeof a==="number"&&typeof b==="number"?a-b:String(a).localeCompare(String(b),"fr",{numeric:true});}'
    . 'function apply(t){var tb=t.tBodies[0],rows=t._orig.slice(),i=t._col,dir=t._dir||0,g=grp.checked;'
    . 'rows.forEach(function(r){if(/(^|\\s)grp(\\s|$)/.test(r.className))r.style.display=g?"":"none";});'
    . 'if(dir){var segs=[],cur=null;rows.forEach(function(r){var h=/(^|\\s)grp(\\s|$)/.test(r.className);if(h&&g){cur={head:r,units:[]};segs.push(cur);return;}if(h){if(!segs.length){cur={head:null,units:[]};segs.push(cur);}cur.extra=(cur.extra||[]).concat([r]);return;}if(!cur){cur={head:null,units:[]};segs.push(cur);}'
    . 'if(/(^|\\s)kid(\\s|$)/.test(r.className)&&cur.units.length)cur.units[cur.units.length-1].push(r);else cur.units.push([r]);});'
    . 'rows=[];segs.forEach(function(s){s.units.sort(function(a,b){return dir*cmp(val(a[0],i),val(b[0],i));});if(s.head)rows.push(s.head);s.units.forEach(function(u){rows.push.apply(rows,u);});(s.extra||[]).forEach(function(r){rows.push(r);});});}'
    . 'rows.forEach(function(r){tb.appendChild(r);});}'
    . 'tables.forEach(function(t){[].slice.call(t.tHead.rows[0].cells).forEach(function(th,i){th.title="Trier";th.addEventListener("click",function(){t._dir=t._col===i?(t._dir===1?-1:1):1;t._col=i;[].slice.call(t.tHead.rows[0].cells).forEach(function(x){x.removeAttribute("data-dir");});th.setAttribute("data-dir",t._dir===1?"asc":"desc");apply(t);});});});'
    . 'grp.addEventListener("change",function(){tables.forEach(apply);});'
    . 'document.getElementById("unsort").addEventListener("click",function(){grp.checked=true;tables.forEach(function(t){t._dir=0;t._col=-1;[].slice.call(t.tHead.rows[0].cells).forEach(function(x){x.removeAttribute("data-dir");});apply(t);});});})();';
const ICO_CHECK = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-4px;margin-right:6px"><path d="M5 12.5l4.5 4.5L19 7"/></svg>';
const ICO_X = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-4px;margin-right:6px"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const JOURS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
function fdate(string $s): string {
    $t = strtotime($s);
    return $t ? JOURS[(int)date('w', $t)] . ' ' . date('j', $t) . ' ' . MOIS[(int)date('n', $t) - 1] . ' ' . date('Y', $t) . ', ' . date('H:i', $t) : h($s);
}
function page(string $title, string $html, int $status = 200): void {
    http_response_code($status);
    echo '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' . h($title) . '</title><style>
      :root{--a:#1e63e9;--ok:#16a34a;--ko:#dc2626;--b:#e5e7eb;--m:#6b7280}
      body{margin:0;background:#f5f6f8;color:#111827;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
      main{max-width:560px;margin:0 auto;padding:20px 16px 40px}h1{font-size:22px;margin:0 0 4px}.m{color:var(--m)}
      .c{background:#fff;border:1px solid var(--b);border-radius:14px;padding:16px;margin:14px 0}
      label{display:block;margin:10px 0 4px;font-weight:600}input,textarea,select{width:100%;box-sizing:border-box;font:inherit;padding:10px;border:1px solid var(--b);border-radius:10px;background:#fff}
      textarea{min-height:80px}.row{display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-top:1px solid var(--b)}.row:first-child{border-top:0}
      .row input{width:22px;height:22px;flex:none;margin-top:2px}.row label{margin:0;font-weight:400}
      .chk{display:flex;gap:8px;align-items:flex-start;font-weight:400}.chk input{width:20px;height:20px;flex:none;margin-top:3px}
      button{font:inherit;font-weight:700;border:0;border-radius:12px;padding:14px 16px;width:100%;margin-top:10px;cursor:pointer;color:#fff;background:var(--a)}
      button.ok{background:var(--ok)}button.ko{background:#fff;color:var(--ko);border:2px solid var(--ko)}
      .msg{padding:12px 14px;border-radius:12px;font-weight:600}.msg.ok{background:#dcfce7;color:#166534}.msg.ko{background:#fee2e2;color:#991b1b}
      .hp{position:absolute;left:-5000px;height:0;overflow:hidden}
    </style></head><body><main>' . $html . '</main></body></html>';
    exit;
}

/** Enregistrement d'une table de synchronisation, retrouvé par une clé contenue dans ses données. */
function find_row(PDO $db, string $tbl, string $field, string $value): ?array {
    $q = $db->prepare("SELECT space, id, data FROM changes WHERE tbl = ? AND data LIKE ? LIMIT 5");
    $q->execute([$tbl, '%"' . $field . '":"' . $value . '"%']);
    foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $r) {
        $d = json_decode((string)$r['data'], true);
        if (is_array($d) && hash_equals((string)($d[$field] ?? ''), $value)) return ['space' => $r['space'], 'id' => $r['id'], 'data' => $d];
    }
    return null;
}
function put_row(PDO $db, string $space, string $tbl, string $id, array $data): void {
    $u = now_u();
    $data['updatedAt'] = $u;
    $db->prepare('INSERT OR REPLACE INTO changes (space, tbl, id, data, u, who) VALUES (?, ?, ?, ?, ?, ?)')
        ->execute([$space, $tbl, $id, json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $u, 'public']);
}

/* ---------- mot de passe oublié : jetons + envoi d'email (même config que mail.php) ---------- */
$db->exec('CREATE TABLE IF NOT EXISTS reset_tokens (token TEXT PRIMARY KEY, space TEXT NOT NULL, user_id TEXT NOT NULL, email TEXT NOT NULL, created TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0)');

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
/** $replyTo : « Répondre à » (Paramètres → Ma société) ; vide = celle de mail-config.php */
function send_mail_simple(string $to, string $subject, string $text, array $atts = [], string $bcc = '', string $replyTo = ''): array {
    $cfg = mail_cfg();
    $host = parse_url(fe_api_base(), PHP_URL_HOST) ?: 'localhost';
    $from = (string)($cfg['from'] ?? ('noreply@' . preg_replace('/^www\./', '', explode(':', $host)[0])));
    $fromName = (string)($cfg['fromName'] ?? 'FabEvent');
    $outbox = getenv('FABEVENT_MAIL_OUTBOX') ?: ($cfg['outbox'] ?? '');
    $hdr = fn(string $s) => preg_match('/^[\x20-\x7e]*$/', $s) ? $s : '=?UTF-8?B?' . base64_encode($s) . '?=';

    $reply = filter_var($replyTo, FILTER_VALIDATE_EMAIL) ? $replyTo : (string)($cfg['replyTo'] ?? '');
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
$post = $_SERVER['REQUEST_METHOD'] === 'POST';
$self = h(strtok((string)($_SERVER['REQUEST_URI'] ?? ''), '#'));

/* ================= mot de passe oublié ================= */
// POST ?action=reset_request {email} : si un compte actif a cet email, un lien ?pw=… est envoyé par email.
// Réponse identique qu'il existe ou non (on ne révèle pas les emails enregistrés).
if (($_GET['action'] ?? '') === 'reset_request' && $post) {
    header('Content-Type: application/json; charset=utf-8');
    $raw = (string)file_get_contents('php://input');
    $b = json_decode($raw, true);
    $email = strtolower(trim((string)(is_array($b) ? ($b['email'] ?? '') : ($_POST['email'] ?? ''))));
    // invitation (nouvel utilisateur d'une base, demandée par un administrateur connecté) : texte d'accueil, lien valable 7 jours
    $inviteWs = is_array($b) ? fe_ws((string)($b['invite'] ?? '')) : null;
    $inviter = null;
    // invitation : envoyée avec la session d'un administrateur, donc JSON seulement (pas de formulaire forgé par un autre site)
    if ($inviteWs) fe_json_post();
    // pas d'avalanche d'emails : 5 demandes par quart d'heure depuis une même adresse IP, 3 par heure pour un même email
    if (!$inviteWs && (!fe_rate('reset-ip', (string)($_SERVER['REMOTE_ADDR'] ?? ''), 5, 900) || !fe_rate('reset-mail', $email, 3, 3600))) { echo json_encode(['ok' => true]); exit; }
    if ($inviteWs) {
        $acct = fe_account_session();
        $s0 = fe_session($inviteWs);
        // invitation : par un administrateur de la base, ou par le super admin (il gère les comptes de toutes les bases)
        $super = fe_super_admin($acct);
        if (($s0 && ($s0['role'] ?? '') === 'admin') || $super) $inviter = $s0['name'] ?? ($acct['name'] ?? '');
        else $inviteWs = null;
    }
    $out = ['ok' => true];
    if ($email !== '' && filter_var($email, FILTER_VALIDATE_EMAIL)) {
        $q = $db->prepare("SELECT space, id, data FROM changes WHERE tbl = 'users' AND data LIKE ? ORDER BY seq DESC LIMIT 20");
        $q->execute(['%"email":"' . $email . '"%']);
        $found = null;
        foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $r) {
            $d = json_decode((string)$r['data'], true);
            // comptes v2 : un utilisateur ajouté par email n'a pas encore de mot de passe (il le crée avec ce lien)
            if (is_array($d) && strtolower((string)($d['email'] ?? '')) === $email && !empty($d['active']) && !fe_base_deleted(substr((string)$r['space'], strlen(FE_SPACE) + 1))) { $found = ['space' => $r['space'], 'id' => $r['id'], 'data' => $d]; break; }
        }
        if ($found) {
            $db->exec("DELETE FROM reset_tokens WHERE used = 1 OR created < '" . gmdate('Y-m-d\TH:i:s', time() - 7 * 86400) . "'");
            $tok = bin2hex(random_bytes(24));
            $db->prepare('INSERT INTO reset_tokens (token, space, user_id, email, created, used) VALUES (?, ?, ?, ?, ?, 0)')
                ->execute([$tok, $found['space'], $found['id'], $email, now_u()]);
            // lien construit sur l'adresse du serveur, jamais sur l'en-tête Host de la requête (qu'un attaquant choisit)
            $api = fe_api_base();
            $link = $api . '/public.php?pw=' . $tok;
            $name = trim((string)($found['data']['name'] ?? ''));
            if ($name === $email) $name = '';
            $text = "Bonjour" . ($name !== '' ? " $name" : '') . ",\n\nTu as demandé à réinitialiser le mot de passe de ton compte FabEvent ($email).\nOuvre ce lien dans les 2 heures (il ne sert qu'une seule fois) :\n$link\n\nSi tu n'es pas à l'origine de cette demande, ignore ce message : ton mot de passe ne change pas.\n\nFabEvent";
            if ($inviteWs) {
                $baseName = fe_base_name($inviteWs);
                $app = preg_replace('#/[^/]+$#', '/', $api);
                $text = "Bonjour" . ($name !== '' ? " $name" : '') . ",\n\n" . ($inviter ? "$inviter t'a" : "Tu as été") . " ajouté(e) à la base « $baseName » sur FabEvent ($email).\n"
                    . (fe_account($email) && (string)fe_account($email)['pass'] !== '' ? "Connecte-toi avec ton compte habituel : la base apparaît d'elle-même.\n$app\n" : "Crée ton mot de passe avec ce lien (valable 7 jours, une seule fois) :\n$link\n\nEnsuite, connecte-toi sur $app\n")
                    . "\nFabEvent";
                $db->prepare('UPDATE reset_tokens SET created = ? WHERE token = ?')->execute([gmdate('Y-m-d\TH:i:s', time() + 7 * 86400 - 7200) . '.000Z', $tok]);
            }
            $r = send_mail_simple($email, $inviteWs ? 'FabEvent — invitation à la base « ' . fe_base_name($inviteWs) . ' »' : 'FabEvent — réinitialisation de ton mot de passe', $text);
            if (!$r['ok']) $out = ['ok' => false, 'error' => 'mail_failed', 'detail' => (string)($r['error'] ?? '')];
        }
    }
    echo json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
// GET ?pw=<jeton> : formulaire de nouveau mot de passe (POST action=reset_do sur la même URL)
if (isset($_GET['pw'])) {
    $tok = (string)$_GET['pw'];
    if (!preg_match('/^[A-Za-z0-9]{20,64}$/', $tok)) page('Lien invalide', '<h1>Lien invalide</h1><p class="m">Vérifie que le lien est complet.</p>', 404);
    $q = $db->prepare('SELECT * FROM reset_tokens WHERE token = ?');
    $q->execute([$tok]);
    $t = $q->fetch(PDO::FETCH_ASSOC);
    if (!$t || (int)$t['used'] === 1 || strtotime((string)$t['created']) < time() - 7200)
        page('Lien expiré', '<h1>Lien expiré ou déjà utilisé</h1><p class="m">Demande un nouveau lien de réinitialisation depuis l\'écran de connexion de FabEvent.</p>', 404);
    if ($post && ($_POST['action'] ?? '') === 'reset_do') {
        $p1 = (string)($_POST['pass'] ?? '');
        $p2 = (string)($_POST['pass2'] ?? '');
        if (strlen($p1) < 8 || strlen($p1) > 72) page('Mot de passe', '<h1>Mot de passe</h1><div class="c"><div class="msg ko">8 à 72 caractères, s\'il te plaît.</div></div>');
        if ($p1 !== $p2) page('Mot de passe', '<h1>Mot de passe</h1><div class="c"><div class="msg ko">Les deux mots de passe ne correspondent pas.</div></div>');
        $q = $db->prepare("SELECT data FROM changes WHERE tbl = 'users' AND space = ? AND id = ?");
        $q->execute([(string)$t['space'], (string)$t['user_id']]);
        $row = $q->fetch(PDO::FETCH_ASSOC);
        $u = $row ? json_decode((string)$row['data'], true) : null;
        // tous les comptes de cet email (toutes les bases) reçoivent le nouveau mot de passe
        if (!is_array($u) || !fe_set_password((string)$t['email'], $p1)) page('Compte introuvable', '<h1>Compte introuvable</h1><p class="m">Ce compte n\'existe plus. Contacte un administrateur.</p>', 404);
        $db->prepare('UPDATE reset_tokens SET used = 1 WHERE token = ?')->execute([$tok]);
        page('Mot de passe changé', '<h1>' . ICO_CHECK . 'Mot de passe changé</h1><div class="c"><div class="msg ok">Ton nouveau mot de passe est enregistré ; il arrive sur tes autres appareils à la prochaine synchronisation.</div>'
            . '<p class="m">Connecte-toi dans FabEvent avec ce nouveau mot de passe' . (!empty($u['totpOn']) ? ' (le code de ton application d\'authentification sera aussi demandé)' : '') . '.</p></div>');
    }
    page('Nouveau mot de passe', '<h1>Nouveau mot de passe</h1><div class="c"><form method="post" action="' . $self . '">'
        . '<input type="hidden" name="action" value="reset_do">'
        . '<label for="p1">Nouveau mot de passe (8 caractères min.)</label><input id="p1" name="pass" type="password" minlength="8" maxlength="72" required autocomplete="new-password">'
        . '<label for="p2">Répéter le mot de passe</label><input id="p2" name="pass2" type="password" minlength="8" maxlength="72" required autocomplete="new-password">'
        . '<button>Enregistrer le nouveau mot de passe</button></form></div>'
        . '<p class="m">Ce lien est valable 2 heures et ne sert qu\'une fois. Compte concerné : ' . h((string)$t['email']) . '.</p>');
}

/* ================= agenda d'un technicien (abonnement iCal) ================= */
// ?cal=<jeton>     flux iCal : ses postes visibles (planning envoyé), mis à jour tout seul dans son agenda
// ?agenda=<jeton>  page d'abonnement : boutons Google Agenda / iPhone-Mac / Outlook
function cal_esc(string $s): string { return str_replace(["\\", "\r\n", "\n", ',', ';'], ["\\\\", '\n', '\n', '\,', '\;'], $s); }
function cal_fold(string $line): string {
    $out = ''; $cur = '';
    foreach (preg_split('//u', $line, -1, PREG_SPLIT_NO_EMPTY) as $ch) {
        if (strlen($cur) + strlen($ch) > 73) { $out .= $cur . "\r\n "; $cur = ''; }
        $cur .= $ch;
    }
    return $out . $cur . "\r\n";
}
/** « 2026-12-01T08:00 » (heure locale) → 20261201T080000, décalé de $min minutes */
function cal_time(string $s, int $min = 0): string {
    $t = strtotime($s);
    if (!$t) return '';
    return date('Ymd\THis', $t + $min * 60);
}
function cal_row(PDO $db, string $space, string $tbl, string $id): ?array {
    static $cache = [];
    $k = "$space|$tbl|$id";
    if (!array_key_exists($k, $cache)) {
        $q = $db->prepare('SELECT data FROM changes WHERE space = ? AND tbl = ? AND id = ?');
        $q->execute([$space, $tbl, $id]);
        $d = json_decode((string)($q->fetchColumn() ?: ''), true);
        $cache[$k] = is_array($d) ? $d : null;
    }
    return $cache[$k];
}
if (isset($_GET['cal']) || isset($_GET['agenda'])) {
    $tok = (string)($_GET['cal'] ?? $_GET['agenda']);
    if (!preg_match('/^[A-Za-z0-9]{16,64}$/', $tok)) page('Lien invalide', '<h1>Lien invalide</h1><p class="m">Vérifie que le lien est complet.</p>', 404);
    $row = find_row($db, 'people', 'calToken', $tok);
    if (!$row) page('Lien invalide', '<h1>Agenda introuvable</h1><p class="m">Ce lien d\'agenda n\'est pas (ou plus) actif. Demande un nouveau lien à l\'organisateur.</p>', 404);
    $person = $row['data'];
    $space = (string)$row['space'];
    $set = cal_row($db, $space, 'settings', 'main') ?? [];
    $company = (string)($set['company']['name'] ?? '');
    $calName = trim(($company !== '' ? $company : 'FabEvent') . ' — ' . (string)($person['name'] ?? ''));

    if (isset($_GET['agenda'])) {
        // page d'abonnement (le flux lui-même est ?cal=…)
        $feed = fe_api_base() . '/public.php?cal=' . $tok;
        $webcal = preg_replace('~^https?://~', 'webcal://', $feed);
        $btn = fn(string $href, string $label, string $cls = '') => '<a href="' . h($href) . '" style="display:block;text-align:center;text-decoration:none;font-weight:700;border-radius:12px;padding:14px 16px;margin-top:10px;' . ($cls === 'o' ? 'background:#fff;color:#111827;border:1px solid #e5e7eb' : 'background:#1e63e9;color:#fff') . '">' . h($label) . '</a>';
        page('Mon agenda — ' . $calName, '<h1>Mon agenda</h1><div class="m">' . h($calName) . '</div>'
            . '<div class="c"><p style="margin-top:0">Abonne-toi une fois : tes jobs s\'ajoutent ensuite <b>tout seuls</b> dans ton agenda, et se mettent à jour quand les horaires changent.</p>'
            . '<p class="m">« [Option] » = pas encore confirmé. Les postes annulés disparaissent.</p>'
            . $btn($webcal, 'iPhone, iPad ou Mac (Calendrier)')
            . $btn('https://calendar.google.com/calendar/r?cid=' . rawurlencode($feed), 'Google Agenda')
            . '<p class="m" style="margin:6px 0 0">Android : l\'appli Google Agenda ne sait pas s\'abonner à un lien. Ouvre cette page sur un ordinateur (ou dans Chrome, menu ⋮ → « Version pour ordinateur »), '
            . 'clique « Google Agenda » puis « Ajouter » : l\'agenda arrive ensuite tout seul sur ton téléphone (dans l\'appli : Paramètres → l\'agenda → Synchroniser).</p>'
            . $btn('https://outlook.live.com/calendar/0/addfromweb?url=' . rawurlencode($feed) . '&name=' . rawurlencode($calName), 'Outlook', 'o')
            . '</div><div class="c"><p style="margin-top:0"><b>Autre agenda</b> : ajoute un agenda « par URL » (abonnement) avec cette adresse :</p>'
            . '<input readonly value="' . h($feed) . '" aria-label="Adresse de l\'agenda">'
            . '<p class="m">Google met à jour les agendas abonnés toutes les quelques heures ; l\'iPhone et le Mac, selon le réglage « Actualiser » de l\'abonnement (toutes les heures conseillé). Ne partage pas ce lien : il montre ton planning.</p></div>');
    }

    // ---------- flux iCal ----------
    $pid = (string)($person['id'] ?? $row['id']);
    $q = $db->prepare("SELECT id, data FROM changes WHERE space = ? AND tbl = 'crew' AND data LIKE ?");
    $q->execute([$space, '%"personId":"' . $pid . '"%']);
    $since = date('Y-m-d', time() - 90 * 86400);
    $stamp = gmdate('Ymd\THis\Z');
    $tz = 'Europe/Brussels';
    $ev = '';
    foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $r) {
        $c = json_decode((string)$r['data'], true);
        if (!is_array($c) || (string)($c['personId'] ?? '') !== $pid) continue;
        if (($c['final'] ?? null) === false) continue;                       // planning provisoire non communiqué : pas visible du technicien
        if ((string)($c['end'] ?? '') < $since) continue;
        $sp = cal_row($db, $space, 'subprojects', (string)($c['subprojectId'] ?? ''));
        $pr = cal_row($db, $space, 'projects', (string)($c['projectId'] ?? ''));
        $st = (string)($sp['status'] ?? ($pr['status'] ?? ''));
        if ($st === 'annule' || !$pr) continue;
        $option = in_array($st, ['demande', 'brouillon', 'option'], true);
        $travel = !empty($c['travel']) ? (int)($pr['travelMinutes'] ?? 0) : 0;
        $a = cal_time((string)$c['start'], -$travel); $b = cal_time((string)$c['end'], $travel);
        if ($a === '' || $b === '') continue;
        // lieu : salle du sous-projet, sinon le lieu du projet (nom, endroit, adresse)
        $venue = !empty($pr['venueId']) ? cal_row($db, $space, 'contacts', (string)$pr['venueId']) : null;
        $spotId = (string)($sp['spotId'] ?? ($pr['spotId'] ?? ''));
        $spot = null;
        foreach ((array)($venue['spots'] ?? []) as $x) if ((string)($x['id'] ?? '') === $spotId && $spotId !== '') $spot = $x;
        $join = fn(...$xs) => implode(', ', array_filter(array_map(fn($x) => trim((string)$x), $xs), fn($x) => $x !== ''));
        $addr = $spot && (!empty($spot['address']) || !empty($spot['city'])) ? $join($spot['address'] ?? '', $spot['postalCode'] ?? '', $spot['city'] ?? '')
            : ($venue ? $join($venue['address'] ?? '', $venue['postalCode'] ?? '', $venue['city'] ?? '') : '');
        $place = (string)($sp['venue'] ?? '') ?: implode(' — ', array_filter([(string)($venue['company'] ?? ''), (string)($spot['name'] ?? '')])) ?: (string)($pr['venue'] ?? '');
        // plans d'accès : le lieu, puis les champs « Lieu » du projet et du lieu (parking, entrée artistes…)
        $maps = fn(string $v) => preg_match('~^https?://~i', $v) ? $v : 'https://www.google.com/maps/search/?api=1&query=' . rawurlencode($v);
        $plans = [];
        if ($addr !== '' || ($pr['venue'] ?? '') !== '') $plans[] = '- Lieu : ' . $maps($addr !== '' ? $addr : (string)$pr['venue']);
        $seen = [];
        foreach ([['projet', $pr['custom'] ?? []], ['contact', $venue['custom'] ?? []]] as [$ent, $vals]) {
            foreach ((array)($set['customFields'] ?? []) as $f) {
                if (($f['type'] ?? '') !== 'lieu' || ($f['entity'] ?? '') !== $ent) continue;
                $v = trim((string)(((array)$vals)[(string)($f['id'] ?? '')] ?? ''));
                $k = mb_strtolower(trim((string)($f['label'] ?? '')));
                if ($v === '' || isset($seen[$k])) continue;
                $seen[$k] = true;
                $note = trim((string)(((array)$vals)[(string)($f['id'] ?? '') . ':note'] ?? ''));
                $plans[] = '- ' . ((string)($f['label'] ?? '') ?: 'Lieu') . ' : ' . $maps($v) . ($note !== '' ? "\n  " . str_replace("\n", "\n  ", $note) : '');
            }
        }
        $title = ($option ? '[Option] ' : '') . (string)($c['function'] ?? 'Poste') . ' — ' . (string)($pr['name'] ?? '');
        $desc = implode("\n", array_filter([
            $option ? 'En option : pas encore confirmé.' : 'Confirmé.',
            'Projet : ' . (string)($pr['name'] ?? '') . (!empty($sp['name']) ? ' (' . $sp['name'] . ')' : ''),
            'Poste : ' . (string)($c['function'] ?? ''),
            $travel ? "Trajet compris ($travel min avant et après)." : '',
            $company !== '' ? 'Organisé par ' . $company : '',
            $plans !== [] ? "Plans d'accès :\n" . implode("\n", $plans) : '',
        ]));
        $ev .= "BEGIN:VEVENT\r\n" . cal_fold('UID:' . $r['id'] . '@fabevent') . "DTSTAMP:$stamp\r\n"
            . "DTSTART;TZID=$tz:$a\r\nDTEND;TZID=$tz:$b\r\n"
            . cal_fold('SUMMARY:' . cal_esc($title))
            . ($place !== '' || $addr !== '' ? cal_fold('LOCATION:' . cal_esc($join($place, $addr))) : '')
            . cal_fold('DESCRIPTION:' . cal_esc($desc))
            . 'STATUS:' . ($option ? 'TENTATIVE' : 'CONFIRMED') . "\r\nTRANSP:OPAQUE\r\n"
            . (!empty($c['updatedAt']) && ($lm = strtotime((string)$c['updatedAt'])) ? 'LAST-MODIFIED:' . gmdate('Ymd\THis\Z', $lm) . "\r\n" : '')
            . "END:VEVENT\r\n";
    }
    header_remove('Content-Security-Policy');
    header('Content-Type: text/calendar; charset=utf-8');
    header('Content-Disposition: inline; filename="agenda.ics"');
    echo "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//FabEvent//Agenda technicien//FR\r\nCALSCALE:GREGORIAN\r\nMETHOD:PUBLISH\r\n"
        . cal_fold('X-WR-CALNAME:' . cal_esc($calName)) . "X-WR-TIMEZONE:$tz\r\nREFRESH-INTERVAL;VALUE=DURATION:PT1H\r\nX-PUBLISHED-TTL:PT1H\r\n"
        . "BEGIN:VTIMEZONE\r\nTZID:$tz\r\nBEGIN:DAYLIGHT\r\nTZOFFSETFROM:+0100\r\nTZOFFSETTO:+0200\r\nTZNAME:CEST\r\nDTSTART:19700329T020000\r\nRRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU\r\nEND:DAYLIGHT\r\n"
        . "BEGIN:STANDARD\r\nTZOFFSETFROM:+0200\r\nTZOFFSETTO:+0100\r\nTZNAME:CET\r\nDTSTART:19701025T030000\r\nRRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\n"
        . $ev . "END:VCALENDAR\r\n";
    exit;
}

/* ================= demande de disponibilité ================= */
// GET ?f=<clé de la base>&c=<code> : fiche publique d'un article (QR de l'étiquette), sans connexion —
// désignation, photo, colisage, informations d'utilisation, documents (&doc=<id> : téléchargement).
// Jamais de prix, de client, de projet ni d'emplacement.
if (isset($_GET['f'])) {
    $key = (string)$_GET['f'];
    $code = trim((string)($_GET['c'] ?? ''));
    $nf = fn(string $t) => page('Fiche introuvable', '<h1>Fiche introuvable</h1><p class="m">' . $t . '</p>', 404);
    if (!preg_match('/^[A-Za-z0-9]{20,64}$/', $key) || $code === '' || strlen($code) > 120) $nf('Vérifie que le lien est complet.');
    $set = find_row($db, 'settings', 'publicCardKey', $key);
    if (!$set) $nf('Les fiches publiques de ce matériel ne sont plus disponibles.');
    $space = $set['space'];
    $norm = fn($s) => mb_strtolower(trim((string)$s));
    $c = $norm($code);
    // présélection SQL sur le code tel qu'il est écrit dans le JSON (la comparaison exacte suit, en PHP)
    $like = '%' . addcslashes(substr((string)json_encode($code, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), 1, -1), '\\%_') . '%';
    $rows = function (string $tbl, ?string $like = null, ?string $id = null) use ($db, $space): array {
        $q = $db->prepare('SELECT id, data FROM changes WHERE space = ? AND tbl = ? AND data IS NOT NULL' . ($like !== null ? " AND data LIKE ? ESCAPE '\\'" : '') . ($id !== null ? ' AND id = ?' : ''));
        $q->execute(array_values(array_filter([$space, $tbl, $like, $id], fn($v) => $v !== null)));
        $out = [];
        foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $r) { $d = json_decode((string)$r['data'], true); if (is_array($d)) $out[(string)$r['id']] = $d; }
        return $out;
    };
    $codes = fn(array $d, array $keys) => array_merge(array_map(fn($k) => $norm($d[$k] ?? ''), $keys), array_map($norm, (array)($d['extraCodes'] ?? [])));
    // l'unité (étiquette d'une unité numérotée), sinon l'article (code, code-barres, autres codes)
    $unit = null; $eq = null;
    $isArt = fn(array $e) => in_array($c, $codes($e, ['code', 'barcode']), true) || $norm(str_replace(' ', '', (string)($e['code'] ?? ''))) === $c;
    foreach ($rows('units', $like) as $u) if (in_array($c, $codes($u, ['barcode', 'serial']), true)) { $unit = $u; break; }
    if ($unit) $eq = $rows('equipment', null, (string)($unit['equipmentId'] ?? ''))[(string)($unit['equipmentId'] ?? '')] ?? null;
    else {
        foreach ($rows('equipment', $like) as $e) if ($isArt($e)) { $eq = $e; break; }
        // code imprimé sans ses espaces (« F-S 0010 » → F-S0010) : on parcourt tout le matériel
        if (!$eq) foreach ($rows('equipment') as $e) if ($isArt($e)) { $eq = $e; break; }
    }
    if (!$eq || !empty($eq['archived'])) $nf('Aucun article ne porte ce code.');
    $eid = (string)$eq['id'];
    $docs = array_filter($rows('files', '%"equipmentId":' . addcslashes((string)json_encode($eid), '\\%_') . '%'), fn($f) => (string)($f['equipmentId'] ?? '') === $eid);

    // téléchargement d'un document de l'article
    if (isset($_GET['doc'])) {
        $f = $docs[(string)$_GET['doc']] ?? null;
        $url = (string)($f['blob']['dataUrl'] ?? '');
        if (!$f || !preg_match('#^data:([^;,]*)(;base64)?,#', $url, $m)) $nf('Ce document n\'est plus disponible.');
        $bin = substr($url, strlen($m[0]));
        $bin = $m[2] ? base64_decode($bin) : rawurldecode($bin);
        $type = strtolower($m[1]);
        // seuls les PDF et les images s'ouvrent dans le navigateur ; le reste est téléchargé
        $inline = in_array($type, ['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp'], true);
        $name = preg_replace('/[\x00-\x1f"\\\\\/]/', '_', (string)($f['name'] ?? 'document'));
        header_remove('Content-Security-Policy');
        if (!$inline) header("Content-Security-Policy: default-src 'none'; sandbox");
        header('Content-Type: ' . ($inline ? $type : 'application/octet-stream'));
        header('Content-Disposition: ' . ($inline ? 'inline' : 'attachment') . "; filename*=UTF-8''" . rawurlencode($name));
        header('Content-Length: ' . strlen((string)$bin));
        header('Cache-Control: private, max-age=300');
        echo $bin;
        exit;
    }

    header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
    $isImg = fn($s) => is_string($s) && preg_match('#^data:image/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$#', $s);
    $num = fn($n, int $d = 1) => rtrim(rtrim(number_format((float)$n, $d, ',', ' '), '0'), ',');
    $S = $set['data'];
    $company = (string)($S['company']['name'] ?? '');
    $logo = $S['company']['logo'] ?? '';
    $sub = implode(' · ', array_filter([trim((string)($eq['brand'] ?? '') . ' ' . (string)($eq['model'] ?? '')), (string)($eq['summary'] ?? '')], fn($x) => trim($x) !== ''));
    $html = '<div class="pc-top">' . ($isImg($logo) ? '<img class="pc-logo" src="' . h($logo) . '" alt="">' : '') . '<span class="m">' . h($company ?: 'Fiche matériel') . '</span></div>';
    $html .= '<div class="c pc-head">' . ($isImg($eq['photo'] ?? '') ? '<img class="pc-photo" src="' . h($eq['photo']) . '" alt="">' : '')
        . '<div><h1>' . h($eq['name'] ?? '') . '</h1>' . ($sub !== '' && $sub !== ($eq['name'] ?? '') ? '<p class="m" style="margin:0">' . h($sub) . '</p>' : '')
        . '<p class="pc-code">' . h((string)(($unit ? ($unit['barcode'] ?? '') : ($eq['code'] ?? '')) ?: $code)) . ($unit && !empty($unit['number']) ? ' · unité n° ' . (int)$unit['number'] : '') . '</p></div></div>';
    if ($unit && ($unit['status'] ?? 'ok') !== 'ok') $html .= '<div class="msg ko">Cette unité est hors service : ne pas l\'utiliser.</div>';

    // colisage : contenu, composants du kit, accessoires fournis, poids, dimensions, rangement
    $all = null;
    $nameOf = function (string $id) use (&$all, $rows): string { $all ??= $rows('equipment'); return (string)($all[$id]['name'] ?? ''); };
    $items = [];
    foreach ((array)($eq['contents'] ?? []) as $x) if (trim((string)($x['name'] ?? '')) !== '') $items[] = [(int)($x['qty'] ?? 1), (string)$x['name']];
    foreach ((array)($eq['kitItems'] ?? []) as $x) { $n = $nameOf((string)($x['equipmentId'] ?? '')); if ($n !== '') $items[] = [(int)($x['qty'] ?? 1), $n]; }
    foreach ((array)($eq['accessories'] ?? []) as $x) { if (!empty($x['optional'])) continue; $n = $nameOf((string)($x['equipmentId'] ?? '')); if ($n !== '') $items[] = [(int)($x['qty'] ?? 1), $n]; }
    $facts = [];
    if (!empty($eq['weight'])) $facts['Poids'] = $num($eq['weight']) . ' kg';
    $d = $eq['dims'] ?? null;
    if (is_array($d) && ($d['l'] ?? 0) && ($d['w'] ?? 0) && ($d['h'] ?? 0)) $facts['Dimensions'] = $num($d['l']) . ' × ' . $num($d['w']) . ' × ' . $num($d['h']) . ' cm (' . $num($d['l'] * $d['w'] * $d['h'] / 1e6, 3) . ' m³)';
    if (!empty($eq['packedPer']) && (int)$eq['packedPer'] > 1) $facts['Rangement'] = 'par ' . (int)$eq['packedPer'] . ' dans une caisse';
    if (!empty($eq['power'])) $facts['Consommation'] = $num($eq['power'], 0) . ' W' . (!empty($eq['amps']) ? ' (' . $num($eq['amps']) . ' A)' : '');
    if ($items || $facts) {
        $html .= '<div class="c"><h2>Colisage</h2>';
        if ($items) {
            $html .= '<p class="m" style="margin:0 0 4px">Contenu à vérifier au départ et au retour :</p><ul class="pc-list">';
            foreach ($items as [$q, $n]) $html .= '<li>' . ($q > 1 ? '<b>' . $q . ' ×</b> ' : '') . h($n) . '</li>';
            $html .= '</ul>';
        }
        if ($facts) { $html .= '<dl class="pc-dl">'; foreach ($facts as $k => $v) $html .= '<dt>' . h($k) . '</dt><dd>' . h($v) . '</dd>'; $html .= '</dl>'; }
        $html .= '</div>';
    }
    $usage = trim((string)($eq['usageInfo'] ?? ''));
    if ($usage !== '') $html .= '<div class="c"><h2>Utilisation</h2><p style="white-space:pre-wrap;margin:0">' . h($usage) . '</p></div>';
    if ($docs) {
        uasort($docs, fn($a, $b) => strcmp((string)($a['name'] ?? ''), (string)($b['name'] ?? '')));
        $html .= '<div class="c"><h2>Documents</h2>';
        foreach ($docs as $id => $f) $html .= '<a class="pc-doc" href="?f=' . h($key) . '&amp;c=' . h(rawurlencode($code)) . '&amp;doc=' . h(rawurlencode((string)$id)) . '">' . h($f['name'] ?? 'Document') . '<span class="m">' . max(1, (int)round(((int)($f['size'] ?? 0)) / 1024)) . ' Ko</span></a>';
        $html .= '</div>';
    }
    if (!$items && !$facts && $usage === '' && !$docs) $html .= '<p class="m">Pas d\'informations complémentaires pour cet article.</p>';
    $html .= '<style>.pc-top{display:flex;align-items:center;gap:10px;margin-bottom:4px}.pc-logo{max-height:36px;max-width:140px}'
        . '.pc-head{display:flex;gap:14px;align-items:center}.pc-photo{width:96px;height:96px;object-fit:contain;border-radius:10px;background:#f5f6f8;flex:none}'
        . '.pc-code{margin:6px 0 0;font:600 13px ui-monospace,monospace;color:var(--m)}h2{font-size:16px;margin:0 0 8px}'
        . '.pc-list{margin:0;padding-left:20px}.pc-list li{padding:2px 0}.pc-dl{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;margin:12px 0 0}.pc-dl dt{color:var(--m)}.pc-dl dd{margin:0;font-weight:600}'
        . '.pc-doc{display:flex;justify-content:space-between;gap:10px;padding:10px 0;border-top:1px solid var(--b);color:var(--a);font-weight:600;text-decoration:none}.pc-doc:first-of-type{border-top:0}.pc-doc .m{font-weight:400;font-size:13px}</style>';
    page((string)($eq['name'] ?? 'Fiche matériel'), $html);
}

if (isset($_GET['r'])) {
    $tok = (string)$_GET['r'];
    if (!preg_match('/^[A-Za-z0-9]{20,64}$/', $tok)) page('Lien invalide', '<h1>Lien invalide</h1><p class="m">Vérifie que le lien est complet.</p>', 404);
    $row = find_row($db, 'crewRequests', 'token', $tok);
    if (!$row) page('Lien expiré', '<h1>Demande introuvable</h1><p class="m">Cette demande a été retirée. Contacte directement l\'organisateur.</p>', 404);
    $r = $row['data'];
    $posts = is_array($r['posts'] ?? null) ? $r['posts'] : [];
    $who = h(explode(' ', (string)($r['personName'] ?? ''))[0]);
    $head = '<h1>' . h($r['projectName'] ?? 'Projet') . '</h1><div class="m">' . h($r['company'] ?? '') . ($r['venue'] ?? '' ? ' · ' . h($r['venue']) : '') . '</div>';
    if (!empty($r['closed'])) page('Merci', $head . '<div class="c"><div class="msg">Merci ' . $who . ' : ces postes sont déjà pourvus, plus besoin de répondre.</div></div>');

    if ($post) {
        if (!hash_equals((string)$r['token'], (string)($_POST['t'] ?? ''))) page('Erreur', '<h1>Erreur</h1>', 400);
        $yes = ($_POST['answer'] ?? '') === 'oui';
        $picked = array_map('strval', (array)($_POST['p'] ?? []));
        $answers = [];
        foreach ($posts as $p) $answers[(string)$p['crewId']] = $yes && (count($posts) === 1 || in_array((string)$p['crewId'], $picked, true));
        $any = in_array(true, $answers, true);
        $r['answers'] = $answers;
        $r['answer'] = !$any ? 'non' : (in_array(false, $answers, true) ? 'partiel' : 'oui');
        $r['note'] = mb_substr(trim((string)($_POST['note'] ?? '')), 0, 500);
        $r['answeredAt'] = now_u();
        $r['status'] = 'repondu';
        put_row($db, $row['space'], 'crewRequests', $row['id'], $r);
        page('Merci', $head . '<div class="c"><div class="msg ' . ($any ? 'ok' : 'ko') . '">' . ($any ? 'Merci ' . $who . ', ta disponibilité est enregistrée. Tu recevras la confirmation et les détails si tu es retenu(e).' : 'Merci ' . $who . ', c\'est noté : pas disponible.') . '</div>'
            . '<p class="m">Tu peux changer ta réponse avec le même lien tant que les postes ne sont pas pourvus.</p></div>');
    }

    $prev = $r['answers'] ?? [];
    $list = '';
    foreach ($posts as $p) {
        $id = h($p['crewId']);
        $checked = !isset($r['answer']) || !empty($prev[$p['crewId']]) ? ' checked' : '';
        $list .= '<div class="row">' . (count($posts) > 1 ? "<input type=\"checkbox\" name=\"p[]\" value=\"$id\" id=\"p$id\"$checked>" : '')
            . "<label for=\"p$id\"><b>" . h($p['function'] ?? 'Poste') . '</b><br>' . fdate((string)$p['start']) . ' → ' . fdate((string)$p['end'])
            . (!empty($p['place']) ? '<br><span class="m">' . h($p['place']) . '</span>' : '') . '</label></div>';
    }
    $state = isset($r['answer']) ? '<div class="msg ' . ($r['answer'] === 'non' ? 'ko' : 'ok') . '">Ta réponse : ' . ($r['answer'] === 'non' ? 'pas disponible' : ($r['answer'] === 'partiel' ? 'disponible pour une partie des postes' : 'disponible')) . '. Tu peux la changer ci-dessous.</div>' : '';
    page('Disponibilité — ' . ($r['projectName'] ?? ''), $head
        . '<div class="c"><p>Bonjour ' . $who . ',</p>' . (!empty($r['message']) ? '<p style="white-space:pre-wrap">' . h($r['message']) . '</p>' : '<p>Es-tu disponible pour ' . (count($posts) > 1 ? 'ces postes' : 'ce poste') . ' ?</p>') . $state . '</div>'
        . '<form method="post" action="' . $self . '" class="c"><input type="hidden" name="t" value="' . h($tok) . '">'
        . (count($posts) > 1 ? '<p class="m" style="margin-top:0">Décoche les postes où tu n\'es pas disponible.</p>' : '') . $list
        . '<label for="note">Un mot (facultatif)</label><textarea id="note" name="note" maxlength="500" placeholder="ex. dispo seulement à partir de 14 h">' . h($r['note'] ?? '') . '</textarea>'
        . '<button class="ok" name="answer" value="oui">' . ICO_CHECK . 'Je suis disponible</button><button class="ko" name="answer" value="non">' . ICO_X . 'Je ne suis pas disponible</button></form>');
}

/* ================= lien d'un propriétaire de matériel ================= */
/*
 * ?o=<jeton> : le propriétaire voit son matériel et les périodes où il est utilisé (fiche publiée par
 * FabEvent, sans client ni projet), et bloque les dates où il s'en sert. Il ne bloque que son matériel,
 * au plus ce qui est à lui, et pas sur des dates où il est déjà utilisé.
 */
if (isset($_GET['o'])) {
    $tok = (string)$_GET['o'];
    if (!preg_match('/^[A-Za-z0-9]{20,64}$/', $tok)) page('Lien invalide', '<h1>Lien invalide</h1><p class="m">Vérifie que le lien est complet.</p>', 404);
    $row = find_row($db, 'ownerPortals', 'token', $tok);
    if (!$row) page('Lien expiré', '<h1>Lien introuvable</h1><p class="m">Ce lien a été coupé. Contacte la personne qui gère ton matériel.</p>', 404);
    $P = $row['data'];
    $space = $row['space'];
    $gear = [];
    foreach ((array)($P['gear'] ?? []) as $g) $gear[(string)$g['id']] = ['name' => (string)$g['name'], 'qty' => (int)$g['qty']];
    $busy = is_array($P['busy'] ?? null) ? $P['busy'] : [];
    $company = (string)($P['company'] ?? '');
    $first = explode(' ', (string)($P['ownerName'] ?? ''))[0];
    // ses blocages (enregistrés par lui ou pour lui)
    $loadBlocks = function () use ($db, $space, $P): array {
        $q = $db->prepare("SELECT id, data FROM changes WHERE space = ? AND tbl = 'ownerBlocks' AND data IS NOT NULL");
        $q->execute([$space]);
        $out = [];
        foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $r) {
            $d = json_decode((string)$r['data'], true);
            if (is_array($d) && (string)($d['ownerId'] ?? '') === (string)$P['ownerId']) $out[(string)$r['id']] = $d;
        }
        uasort($out, fn($a, $b) => strcmp((string)$a['start'], (string)$b['start']));
        return $out;
    };
    $blocks = $loadBlocks();
    $over = fn(string $s1, string $e1, string $s2, string $e2): bool => $s1 < $e2 && $s2 < $e1;
    $msg = '';
    $form = ['start' => '', 'end' => '', 'note' => '', 'q' => []];

    if ($post) {
        if (!hash_equals($tok, (string)($_POST['t'] ?? ''))) page('Erreur', '<h1>Erreur</h1>', 400);
        $action = (string)($_POST['action'] ?? '');
        if ($action === 'del') {
            $bid = (string)($_POST['b'] ?? '');
            if (isset($blocks[$bid]) && ($blocks[$bid]['by'] ?? '') === 'proprietaire') {
                $db->prepare('INSERT OR REPLACE INTO changes (space, tbl, id, data, u, who) VALUES (?, ?, ?, NULL, ?, ?)')->execute([$space, 'ownerBlocks', $bid, now_u(), 'public']);
                $msg = '<div class="msg ok">Dates retirées.</div>';
                $blocks = $loadBlocks();
            }
        } elseif ($action === 'block') {
            $re = '/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/';
            $start = (string)($_POST['start'] ?? ''); $end = (string)($_POST['end'] ?? '');
            $note = mb_substr(trim((string)($_POST['note'] ?? '')), 0, 200);
            $all = !empty($_POST['all']);
            $lines = [];
            foreach ($gear as $id => $g) {
                $n = $all ? $g['qty'] : max(0, (int)($_POST['q'][$id] ?? 0));
                if ($n > 0) $lines[] = ['equipmentId' => $id, 'qty' => min($n, $g['qty'])];
            }
            $form = ['start' => $start, 'end' => $end, 'note' => $note, 'q' => array_column($lines, 'qty', 'equipmentId')];
            $err = [];
            if (!preg_match($re, $start) || !preg_match($re, $end) || $start >= $end) $err[] = 'Choisis une date de début et une date de fin (la fin après le début).';
            if (!$lines) $err[] = 'Indique au moins un article et sa quantité.';
            if (!$err) {
                // déjà utilisé sur ces dates (par les projets ou par un autre blocage) : pas plus que ce qui est à lui
                foreach ($lines as $l) {
                    $id = $l['equipmentId'];
                    $used = 0; $when = [];
                    foreach ($busy as $b) if ((string)$b['equipmentId'] === $id && $over($start, $end, (string)$b['start'], (string)$b['end'])) { $used += (int)$b['qty']; $when[] = fdate((string)$b['start']) . ' → ' . fdate((string)$b['end']); }
                    foreach ($blocks as $b) foreach ((array)($b['lines'] ?? []) as $x) if ((string)$x['equipmentId'] === $id && $over($start, $end, (string)$b['start'], (string)$b['end'])) $used += (int)$x['qty'];
                    if ($used + $l['qty'] > $gear[$id]['qty']) {
                        $free = max(0, $gear[$id]['qty'] - $used);
                        $err[] = h($gear[$id]['name']) . ' : ' . ($free ? 'seulement ' . $free . ' libre(s)' : 'déjà utilisé(s)') . ' sur ces dates' . ($when ? ' (' . h($company) . ' : ' . implode(', ', array_map('h', $when)) . ')' : '') . '. Contacte ' . h($company) . ' pour en parler.';
                    }
                }
            }
            if ($err) $msg = '<div class="msg ko">' . implode('<br>', $err) . '</div>';
            else {
                $id = rid(); $now = now_u();
                put_row($db, $space, 'ownerBlocks', $id, ['id' => $id, 'createdAt' => $now, 'ownerId' => (string)$P['ownerId'], 'start' => $start, 'end' => $end, 'note' => $note ?: null, 'lines' => $lines, 'by' => 'proprietaire']);
                $msg = '<div class="msg ok">C\'est noté : ce matériel est bloqué pour toi du ' . fdate($start) . ' au ' . fdate($end) . '. ' . h($company) . ' est prévenu.</div>';
                $form = ['start' => '', 'end' => '', 'note' => '', 'q' => []];
                $blocks = $loadBlocks();
            }
        }
    }

    $today = date('Y-m-d');
    $gearHtml = '';
    foreach ($gear as $g) $gearHtml .= '<div class="row"><label><b>' . h($g['name']) . '</b></label><span class="m" style="margin-left:auto">' . $g['qty'] . '</span></div>';
    $busyHtml = '';
    foreach ($busy as $b) if (substr((string)$b['end'], 0, 10) >= $today && isset($gear[(string)$b['equipmentId']]))
        $busyHtml .= '<div class="row"><label>' . fdate((string)$b['start']) . ' → ' . fdate((string)$b['end']) . '<br><span class="m">' . (int)$b['qty'] . ' × ' . h($gear[(string)$b['equipmentId']]['name']) . '</span></label></div>';
    $blocksHtml = '';
    foreach ($blocks as $bid => $b) {
        if (substr((string)$b['end'], 0, 10) < $today) continue;
        $what = implode(', ', array_map(fn($x) => (int)$x['qty'] . ' × ' . h($gear[(string)$x['equipmentId']]['name'] ?? '?'), (array)($b['lines'] ?? [])));
        $del = ($b['by'] ?? '') === 'proprietaire'
            ? '<form method="post" action="' . $self . '" style="margin-left:auto"><input type="hidden" name="t" value="' . h($tok) . '"><input type="hidden" name="action" value="del"><input type="hidden" name="b" value="' . h($bid) . '"><button class="ko" style="width:auto;margin:0;padding:6px 10px">Retirer</button></form>'
            : '<span class="m" style="margin-left:auto;font-size:13px">noté par ' . h($company) . '</span>';
        $blocksHtml .= '<div class="row"><label>' . fdate((string)$b['start']) . ' → ' . fdate((string)$b['end']) . '<br><span class="m">' . $what . (!empty($b['note']) ? ' · ' . h($b['note']) : '') . '</span></label>' . $del . '</div>';
    }
    $qtyHtml = '';
    foreach ($gear as $id => $g) $qtyHtml .= '<div class="row"><label for="q' . h($id) . '" style="flex:1">' . h($g['name']) . ' <span class="m">(' . $g['qty'] . ')</span></label>'
        . '<input id="q' . h($id) . '" name="q[' . h($id) . ']" type="number" min="0" max="' . $g['qty'] . '" step="1" value="' . (int)($form['q'][$id] ?? 0) . '" style="width:80px;height:auto"></div>';

    page('Ton matériel — ' . $company, '<h1>Ton matériel chez ' . h($company) . '</h1><div class="m">Bonjour ' . h($first) . ' : ici, tu vois ton matériel, les dates où ' . h($company) . ' l\'utilise, et tu bloques les dates où tu t\'en sers.</div>'
        . $msg
        . '<div class="c"><h2 style="margin:0 0 6px;font-size:17px">Ton matériel</h2>' . ($gearHtml ?: '<p class="m">Aucun article pour l\'instant.</p>') . '</div>'
        . '<div class="c"><h2 style="margin:0 0 6px;font-size:17px">Quand ' . h($company) . ' l\'utilise</h2>' . ($busyHtml ?: '<p class="m">Rien de prévu pour l\'instant.</p>') . '</div>'
        . '<div class="c"><h2 style="margin:0 0 6px;font-size:17px">Tes dates</h2>' . ($blocksHtml ?: '<p class="m">Aucune date bloquée.</p>') . '</div>'
        . ($gear ? '<form method="post" action="' . $self . '" class="c"><h2 style="margin:0 0 6px;font-size:17px">Bloquer mon matériel</h2><input type="hidden" name="t" value="' . h($tok) . '"><input type="hidden" name="action" value="block">'
            . '<label for="start">Du</label><input id="start" name="start" type="datetime-local" required value="' . h($form['start']) . '">'
            . '<label for="end">Au</label><input id="end" name="end" type="datetime-local" required value="' . h($form['end']) . '">'
            . '<label for="note">Pour quoi (facultatif)</label><input id="note" name="note" maxlength="200" value="' . h($form['note']) . '" placeholder="ex. mon festival">'
            . '<label class="chk"><input type="checkbox" name="all" value="1"> Tout mon matériel</label>'
            . '<p class="m" style="margin:10px 0 0">Ou choisis les quantités :</p>' . $qtyHtml
            . '<button class="ok">' . ICO_CHECK . 'Bloquer ces dates</button></form>' : ''));
}

/* ================= formulaire d'inscription ================= */
if (isset($_GET['s'])) {
    $key = (string)$_GET['s'];
    if (!preg_match('/^[A-Za-z0-9]{16,64}$/', $key)) page('Lien invalide', '<h1>Lien invalide</h1>', 404);
    $set = find_row($db, 'settings', 'signupKey', $key);
    if (!$set) page('Formulaire fermé', '<h1>Formulaire fermé</h1><p class="m">Ce formulaire n\'est plus actif. Contacte directement l\'organisateur.</p>', 404);
    $s = $set['data'];
    $company = (string)($s['company']['name'] ?? '');
    $functions = array_values(array_filter(array_map(fn($f) => (string)($f['name'] ?? ''), (array)($s['crewFunctions'] ?? []))));
    $head = '<h1>Rejoindre l\'équipe technique</h1><div class="m">' . h($company) . '</div>';
    $err = '';
    if ($post) {
        $f = fn($k, $n = 200) => mb_substr(trim(preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F]/u', '', (string)($_POST[$k] ?? ''))), 0, $n);
        $name = $f('name', 120); $email = $f('email', 160); $phone = $f('phone', 40);
        if ($f('website') !== '' || (time() - (int)($_POST['ts'] ?? 0)) < 3) page('Merci', $head . '<div class="c"><div class="msg ok">Merci !</div></div>'); // robot
        if (!fe_rate('signup', (string)($_SERVER['REMOTE_ADDR'] ?? ''), 10, 3600)) page('Trop d\'envois', $head . '<div class="c"><div class="msg ko">Trop d\'envois depuis cette connexion : réessaie dans une heure.</div></div>', 429);
        if ($name === '') $err = 'Indique ton nom.';
        elseif ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) $err = 'Adresse email invalide.';
        elseif ($email === '' && $phone === '') $err = 'Indique au moins un email ou un téléphone.';
        elseif (empty($_POST['consent'])) $err = 'Coche l\'accord sur l\'utilisation de tes données.';
        if (!$err) {
            $skills = array_values(array_intersect($functions, array_map('strval', (array)($_POST['skills'] ?? []))));
            $other = $f('other', 200);
            if ($other !== '') $skills[] = $other;
            $id = rid(); $u = now_u();
            put_row($db, $set['space'], 'people', $id, array_filter([
                'id' => $id, 'createdAt' => $u, 'name' => $name, 'email' => $email ?: null, 'phone' => $phone ?: null, 'city' => $f('city', 80) ?: null,
                'role' => $skills[0] ?? null, 'skills' => $skills, 'dailyRate' => 0, 'costRate' => max(0, (float)str_replace(',', '.', $f('rate', 12))) ?: null,
                'external' => true, 'status' => $f('status', 30) ?: null, 'vatNumber' => $f('vat', 40) ?: null,
                'notes' => $f('notes', 1500) ?: null, 'pending' => true, 'source' => 'formulaire', 'signedUpAt' => $u,
            ], fn($x) => $x !== null));
            page('Merci', $head . '<div class="c"><div class="msg ok">Merci ' . h(explode(' ', $name)[0]) . ', ta fiche est envoyée ! ' . h($company) . ' te recontactera pour les prochains projets.</div></div>');
        }
    }
    $v = fn($k) => h($_POST[$k] ?? '');
    $sk = '';
    foreach ($functions as $i => $fn) $sk .= '<label class="chk"><input type="checkbox" name="skills[]" value="' . h($fn) . '"' . (in_array($fn, (array)($_POST['skills'] ?? []), true) ? ' checked' : '') . '> ' . h($fn) . '</label>';
    page('Inscription — ' . $company, $head . ($err ? '<div class="msg ko" style="margin-top:12px">' . h($err) . '</div>' : '')
        . '<form method="post" action="' . $self . '" class="c"><input type="hidden" name="ts" value="' . time() . '"><div class="hp"><label>Site web <input name="website" tabindex="-1" autocomplete="off"></label></div>'
        . '<label for="name">Nom et prénom *</label><input id="name" name="name" required maxlength="120" autocomplete="name" value="' . $v('name') . '">'
        . '<label for="email">Email</label><input id="email" name="email" type="email" maxlength="160" autocomplete="email" value="' . $v('email') . '">'
        . '<label for="phone">Téléphone</label><input id="phone" name="phone" type="tel" maxlength="40" autocomplete="tel" value="' . $v('phone') . '">'
        . '<label for="city">Ville</label><input id="city" name="city" maxlength="80" autocomplete="address-level2" value="' . $v('city') . '">'
        . ($sk ? '<label>Ce que tu fais</label>' . $sk : '') . '<label for="other">' . ($sk ? 'Autre spécialité' : 'Spécialité (ce que tu fais)') . '</label><input id="other" name="other" maxlength="200" placeholder="ex. technicien vidéo, cariste…" value="' . $v('other') . '">'
        . '<label for="status">Statut</label><select id="status" name="status"><option value="">—</option><option>Indépendant</option><option>Société</option><option>Salarié (intérim, Smart…)</option><option>Bénévole / étudiant</option></select>'
        . '<label for="rate">Tarif journée souhaité (€ HT)</label><input id="rate" name="rate" inputmode="decimal" maxlength="12" value="' . $v('rate') . '">'
        . '<label for="vat">N° TVA / entreprise</label><input id="vat" name="vat" maxlength="40" value="' . $v('vat') . '">'
        . '<label for="notes">Expérience, matériel maîtrisé, permis…</label><textarea id="notes" name="notes" maxlength="1500">' . $v('notes') . '</textarea>'
        . '<label class="chk" style="margin-top:14px"><input type="checkbox" name="consent" value="1" required> J\'accepte que ' . h($company ?: 'l\'organisateur') . ' garde ces informations pour me proposer des missions (je peux demander leur suppression à tout moment).</label>'
        . '<button>Envoyer ma fiche</button></form>');
}

/* ================= « ma fiche » d'un technicien ================= */
if (isset($_GET['m'])) {
    $tok = (string)$_GET['m'];
    if (!preg_match('/^[A-Za-z0-9]{16,64}$/', $tok)) page('Lien invalide', '<h1>Lien invalide</h1><p class="m">Vérifie que le lien est complet.</p>', 404);
    $row = find_row($db, 'people', 'sheetToken', $tok);
    if (!$row) page('Lien invalide', '<h1>Lien invalide</h1><p class="m">Ce lien n\'est pas (ou plus) actif. Demande un nouveau lien à l\'organisateur.</p>', 404);
    $p = $row['data'];
    $sd = cal_row($db, (string)$row['space'], 'settings', 'main') ?? [];
    $company = (string)($sd['company']['name'] ?? '');
    $functions = array_values(array_filter(array_map(fn($f) => (string)($f['name'] ?? ''), (array)($sd['crewFunctions'] ?? []))));
    $head = '<h1>Ma fiche</h1><div class="m">' . h((string)($p['name'] ?? '')) . ($company !== '' ? ' · ' . h($company) : '') . '</div>';
    $err = '';
    if ($post) {
        if (!hash_equals((string)$p['sheetToken'], (string)($_POST['t'] ?? ''))) page('Erreur', '<h1>Erreur</h1>', 400);
        $f = fn($k, $n = 200) => mb_substr(trim(preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F]/u', '', (string)($_POST[$k] ?? ''))), 0, $n);
        if ($f('website') !== '' || (time() - (int)($_POST['ts'] ?? 0)) < 3) page('Merci', $head . '<div class="c"><div class="msg ok">Fiche enregistrée.</div></div>'); // robot
        $name = $f('name', 120); $email = $f('email', 160); $phone = $f('phone', 40);
        if ($name === '') $err = 'Indique ton nom.';
        elseif ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) $err = 'Adresse email invalide.';
        elseif ($email === '' && $phone === '') $err = 'Indique au moins un email ou un téléphone.';
        if (!$err) {
            $skills = array_values(array_intersect($functions, array_map('strval', (array)($_POST['skills'] ?? []))));
            $other = $f('other', 200);
            if ($other !== '') $skills[] = $other;
            $upd = [
                'name' => $name, 'email' => $email ?: null, 'phone' => $phone ?: null, 'city' => $f('city', 80) ?: null,
                'role' => $skills[0] ?? null, 'skills' => $skills, 'status' => $f('status', 30) ?: null, 'vatNumber' => $f('vat', 40) ?: null,
                'costRate' => max(0, (float)str_replace(',', '.', $f('rate', 12))) ?: null, 'notes' => $f('notes', 1500) ?: null,
            ];
            $prev = [];
            foreach ($upd as $k => $nv) { $old = $p[$k] ?? null; if ($old !== $nv) { $prev[$k] = $old; $p[$k] = $nv; } }
            // les changements partent « à relire » dans FabEvent (avec les anciennes valeurs pour pouvoir annuler)
            if ($prev) $p['sheetReview'] = ['at' => now_u(), 'prev' => $prev];
            put_row($db, $row['space'], 'people', $row['id'], $p);
            page('Merci', $head . '<div class="c"><div class="msg ok">Merci ' . h(explode(' ', $name)[0]) . ', ta fiche est enregistrée !' . ($prev ? ' ' . h($company) . ' relit les changements.' : '') . '</div></div>');
        }
    }
    $cur = fn($k) => (string)($_POST[$k] ?? ($p[$k] ?? ''));
    $v = fn($k) => h($cur($k));
    $skillsNow = (array)($_POST['skills'] ?? ($p['skills'] ?? []));
    $sk = '';
    foreach ($functions as $fn) $sk .= '<label class="chk"><input type="checkbox" name="skills[]" value="' . h($fn) . '"' . (in_array($fn, $skillsNow, true) ? ' checked' : '') . '> ' . h($fn) . '</label>';
    $otherNow = implode(', ', array_values(array_diff((array)($p['skills'] ?? []), $functions)));
    $stOpts = '<option value="">—</option>';
    foreach (['Indépendant', 'Société', 'Salarié (intérim, Smart…)', 'Bénévole / étudiant'] as $o)
        $stOpts .= '<option' . ($cur('status') === $o ? ' selected' : '') . '>' . h($o) . '</option>';
    page('Ma fiche — ' . h((string)($p['name'] ?? '')), $head . ($err ? '<div class="msg ko" style="margin-top:12px">' . h($err) . '</div>' : '')
        . '<form method="post" action="' . $self . '" class="c"><input type="hidden" name="t" value="' . h($tok) . '"><input type="hidden" name="ts" value="' . time() . '"><div class="hp"><label>Site web <input name="website" tabindex="-1" autocomplete="off"></label></div>'
        . '<label for="name">Nom et prénom *</label><input id="name" name="name" required maxlength="120" autocomplete="name" value="' . $v('name') . '">'
        . '<label for="email">Email</label><input id="email" name="email" type="email" maxlength="160" autocomplete="email" value="' . $v('email') . '">'
        . '<label for="phone">Téléphone</label><input id="phone" name="phone" type="tel" maxlength="40" autocomplete="tel" value="' . $v('phone') . '">'
        . '<label for="city">Ville</label><input id="city" name="city" maxlength="80" autocomplete="address-level2" value="' . $v('city') . '">'
        . ($sk ? '<label>Ce que tu fais</label>' . $sk : '') . '<label for="other">' . ($sk ? 'Autre spécialité' : 'Spécialité (ce que tu fais)') . '</label><input id="other" name="other" maxlength="200" value="' . h($_POST['other'] ?? $otherNow) . '">'
        . '<label for="status">Statut</label><select id="status" name="status">' . $stOpts . '</select>'
        . '<label for="rate">Tarif journée souhaité (€ HT)</label><input id="rate" name="rate" inputmode="decimal" maxlength="12" value="' . h($_POST['rate'] ?? ($p['costRate'] ?? '')) . '">'
        . '<label for="vat">N° TVA / entreprise</label><input id="vat" name="vat" maxlength="40" value="' . $v('vatNumber') . '">'
        . '<label for="notes">Expérience, matériel maîtrisé, permis…</label><textarea id="notes" name="notes" maxlength="1500">' . $v('notes') . '</textarea>'
        . '<button>Enregistrer ma fiche</button></form>');
}

/* ================= acceptation d'un devis en ligne ================= */
if (isset($_GET['d'])) {
    $tok = (string)$_GET['d'];
    if (!preg_match('/^[A-Za-z0-9]{16,64}$/', $tok)) page('Lien invalide', '<h1>Lien invalide</h1><p class="m">Vérifie que le lien est complet.</p>', 404);
    $row = find_row($db, 'docs', 'publicToken', $tok);
    if (!$row) page('Lien invalide', '<h1>Devis introuvable</h1><p class="m">Ce lien n\'est pas (ou plus) actif. Demande un nouveau lien à l\'organisateur.</p>', 404);
    $d = $row['data'];
    if (($d['type'] ?? '') !== 'devis') page('Lien invalide', '<h1>Ce lien ne concerne pas un devis.</h1>', 404);
    if (!empty($d['publicDisabled'])) page('Devis hors ligne', '<h1>Ce devis n\'est plus en ligne</h1><p class="m">Demande la dernière version à l\'organisateur.</p>', 410);
    $sn = is_array($d['snapshot'] ?? null) ? $d['snapshot'] : [];
    $set = cal_row($db, $row['space'], 'settings', 'main') ?? [];
    $hist = function (string $event) use (&$d) { $d['history'] = array_slice(array_merge((array)($d['history'] ?? []), [['at' => now_u(), 'event' => $event, 'by' => 'client']]), -100); };
    // mot de passe (facultatif) : vérifié une fois, retenu par un cookie propre à ce devis
    $pw = (string)($d['publicPassword'] ?? '');
    $ck = 'fq_' . substr(hash('sha256', $tok), 0, 12);
    $okCookie = hash('sha256', $tok . '|' . $pw);
    if ($pw !== '' && !hash_equals($okCookie, (string)($_COOKIE[$ck] ?? ''))) {
        $bad = false;
        if ($post && isset($_POST['pw'])) {
            // essais limités (adresse IP et devis) : le mot de passe ne se devine pas à force d'essais
            if (fe_too_many_fails('devis:' . $tok)) page('Devis protégé', '<h1>Devis ' . h((string)($d['number'] ?? '')) . '</h1><div class="c"><div class="msg ko">Trop d\'essais : réessayez dans 15 minutes.</div></div>', 429);
            // majuscules / minuscules et espaces sans importance (ex. « HOTP-2026-002 » = « hotP-2026-002 »)
            $norm = fn(string $v) => strtolower(preg_replace('/\s+/', '', $v));
            if (hash_equals($norm($pw), $norm((string)$_POST['pw']))) {
                setcookie($ck, $okCookie, ['expires' => time() + 30 * 86400, 'path' => '/', 'secure' => fe_https(), 'httponly' => true, 'samesite' => 'Lax']);
                header('Location: ' . strtok((string)($_SERVER['REQUEST_URI'] ?? ''), '#'), true, 303);
                exit;
            }
            fe_fail('devis:' . $tok);
            $bad = true;
        }
        page('Devis protégé', '<h1>Devis ' . h((string)($d['number'] ?? '')) . '</h1><div class="c"><form method="post" action="' . $self . '">'
            . ($bad ? '<div class="msg ko">Mot de passe incorrect.</div>' : '<p class="m">Ce devis est protégé : veuillez saisir le mot de passe reçu avec le lien.</p>')
            . '<label for="pw">Mot de passe</label><input id="pw" name="pw" type="password" autocomplete="off" required autofocus><button>Ouvrir le devis</button></form></div>', $bad ? 403 : 200);
    }
    // ordre des salles choisi dans FabEvent (subOrder) : même ordre ici pour les options
    if (!empty($d['subOrder']) && is_array($d['subOrder']) && is_array($sn['subprojects'] ?? null)) {
        $order = array_values(array_filter(array_map('strval', $d['subOrder'])));
        $subs = $sn['subprojects'];
        usort($subs, function ($a, $b) use ($order) {
            $ka = (string)($a['subId'] ?? $a['name'] ?? '');
            $kb = (string)($b['subId'] ?? $b['name'] ?? '');
            $ia = array_search($ka, $order, true);
            $ib = array_search($kb, $order, true);
            return ($ia === false ? PHP_INT_MAX : $ia) <=> ($ib === false ? PHP_INT_MAX : $ib);
        });
        $sn['subprojects'] = $subs;
    }
    $client = is_array($sn['client'] ?? null) ? (string)($sn['client']['company'] ?? $sn['client']['name'] ?? '') : '';
    $projName = is_array($sn['project'] ?? null) ? (string)($sn['project']['name'] ?? '') : '';
    $head = '<h1>Devis ' . h((string)($d['number'] ?? '')) . '</h1><div class="m">' . h($projName) . ($client !== '' ? ' · ' . h($client) : '') . '</div>';
    // options proposées (hors total), groupées : le client choisit une option par groupe
    $opts = [];
    foreach ((array)($sn['subprojects'] ?? []) as $sp) foreach ((array)($sp['equipment'] ?? []) as $l) if (!empty($l['optional'])) $opts[] = $l;
    $optIds = array_values(array_filter(array_map(fn($l) => (string)($l['optId'] ?? ''), $opts)));
    // demande de modification envoyée par le client (le devis reste en attente)
    if ($post && isset($_POST['remark'])) {
        if (!hash_equals((string)$d['publicToken'], (string)($_POST['t'] ?? ''))) page('Erreur', '<h1>Erreur</h1>', 400);
        $txt = trim(mb_substr((string)$_POST['remark'], 0, 3000));
        if ($txt !== '') {
            $d['clientRemarks'] = array_slice(array_merge((array)($d['clientRemarks'] ?? []), [['at' => now_u(), 'text' => $txt]]), -50);
            $hist('remarque');
            put_row($db, $row['space'], 'docs', $row['id'], $d);
        }
        page('Merci', $head . '<div class="c"><div class="msg ok">Merci, votre demande est transmise. Vous recevrez une nouvelle version du devis.</div></div>');
    }
    $expired = !empty($sn['validUntil']) && substr((string)$sn['validUntil'], 0, 10) < gmdate('Y-m-d') && empty($set['quoteAllowExpired']);
    if (in_array((string)($d['status'] ?? ''), ['accepte', 'refuse'], true))
        page('Devis ' . h((string)($d['number'] ?? '')), $head . '<div class="c"><div class="msg ' . ($d['status'] === 'accepte' ? 'ok' : 'ko') . '">Réponse déjà enregistrée : ' . ($d['status'] === 'accepte' ? 'devis accepté' : 'devis refusé') . '.</div></div>');
    $coName = (string)($set['company']['name'] ?? '');
    $coMail = (string)($set['company']['email'] ?? '');
    // « Répondre à » des mails au client : Paramètres → Ma société → Réponses aux mails (sinon l'email de la société)
    $coReply = trim((string)($set['company']['replyTo'] ?? '')) ?: $coMail;
    /** devis accepté et signé : enregistrement, projet confirmé, confirmation au client (signature jointe), copie à la société */
    header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    $finalize = function (array $p) use (&$d, $db, $row, $hist, $opts, $sn, $head, $coName, $coMail, $coReply, $projName, $client): void {
        $d['status'] = 'accepte';
        $d['signature'] = [
            'name' => $p['name'], 'role' => $p['role'] !== '' ? $p['role'] : null, 'email' => $p['email'], 'emailVerified' => (bool)$p['verified'],
            'at' => now_u(), 'image' => $p['sig'] !== '' ? $p['sig'] : null,
            'ip' => (string)($_SERVER['REMOTE_ADDR'] ?? ''), 'ua' => mb_substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 300),
            'docHash' => hash('sha256', json_encode($sn, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)),
        ];
        $d['signature'] = array_filter($d['signature'], fn($v) => $v !== null);
        unset($d['signPending']);
        $hist('signe');
        $hist('accepte');
        if ($p['comment'] !== '') $d['clientRemarks'] = array_merge((array)($d['clientRemarks'] ?? []), [['at' => now_u(), 'text' => $p['comment']]]);
        $d['acceptedOptions'] = $p['opts'];
        put_row($db, $row['space'], 'docs', $row['id'], $d);
        // devis accepté = projet confirmé (et ses salles non annulées), comme dans FabEvent
        $prData = cal_row($db, (string)$row['space'], 'projects', (string)($d['projectId'] ?? ''));
        $prow = $prData ? ['space' => $row['space'], 'id' => (string)$d['projectId'], 'data' => $prData] : null;
        if ($prow) {
            $pr = $prow['data'];
            if (in_array((string)($pr['status'] ?? ''), ['demande', 'brouillon', 'option'], true)) {
                $pr['status'] = 'confirme';
                $pr['confirmedAt'] = now_u();
                put_row($db, $prow['space'], 'projects', $prow['id'], $pr);
            }
            $q = $db->prepare("SELECT space, id, data FROM changes WHERE space = ? AND tbl = 'subprojects'");
            $q->execute([(string)$row['space']]);
            foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $sr) {
                $sd = json_decode((string)$sr['data'], true);
                if (is_array($sd) && (string)($sd['projectId'] ?? '') === (string)$d['projectId']
                    && in_array((string)($sd['status'] ?? ''), ['demande', 'brouillon', 'option'], true)) {
                    $sd['status'] = 'confirme';
                    put_row($db, $sr['space'], 'subprojects', $sr['id'], $sd);
                }
            }
        }
        $extra = 0; foreach ($opts as $l) if (in_array((string)($l['optId'] ?? ''), $p['opts'], true)) $extra += (float)($l['total'] ?? 0);
        $ttcAll = number_format((float)($sn['totalTTC'] ?? 0) + $extra * (1 + (float)($sn['vatRate'] ?? 0) / 100), 2, ',', ' ') . ' € TTC';
        $chosen = []; foreach ($opts as $l) if (in_array((string)($l['optId'] ?? ''), $p['opts'], true)) $chosen[] = '- ' . (string)($l['name'] ?? '') . ' × ' . (string)($l['qty'] ?? 1);
        $when = gmdate('d/m/Y H:i') . ' (UTC)';
        // confirmation au client, signature en pièce jointe ; copie cachée à la société
        $txt = "Madame, Monsieur,\n\nNous vous confirmons la bonne réception de votre acceptation du devis " . (string)($d['number'] ?? '') . " pour « $projName »" . ($client !== '' ? " ($client)" : '') . ".\n\n"
            . "Montant : $ttcAll\n" . ($chosen ? "Options retenues :\n" . implode("\n", $chosen) . "\n" : '')
            . "\nSigné électroniquement par : " . $p['name'] . ($p['role'] !== '' ? ', ' . $p['role'] : '') . "\nAdresse email : " . $p['email'] . ($p['verified'] ? ' (vérifiée par code)' : '') . "\nDate : $when\n"
            . "Empreinte du devis signé (SHA-256) : " . $d['signature']['docHash'] . "\n"
            . ($p['sig'] !== '' ? "\nVotre signature est jointe à ce message.\n" : '')
            . "\nNous vous remercions pour votre confiance et vous prions d'agréer nos salutations distinguées.\n" . $coName;
        $atts = [];
        if ($p['sig'] !== '' && preg_match('#^data:image/png;base64,([A-Za-z0-9+/=]+)$#', $p['sig'], $m)) $atts[] = ['name' => 'signature-' . preg_replace('/[^\w-]+/', '-', (string)($d['number'] ?? 'devis')) . '.png', 'type' => 'image/png', 'data' => base64_decode($m[1])];
        $sent = send_mail_simple($p['email'], 'Confirmation : devis ' . (string)($d['number'] ?? '') . ' accepté et signé', $txt, $atts, filter_var($coMail, FILTER_VALIDATE_EMAIL) ? $coMail : '', $coReply);
        page('Merci', $head . '<div class="c"><div class="msg ok">Merci ! Le devis est accepté et signé' . ($p['opts'] ? ' avec ' . count($p['opts']) . ' option(s) — total ' . $ttcAll : '') . ' : le projet est confirmé et le matériel réservé.</div>'
            . ($p['sig'] !== '' ? '<p class="m" style="margin-bottom:0">Votre signature :</p><img src="' . h($p['sig']) . '" alt="Signature" style="max-width:100%;max-height:120px;border:1px solid var(--b);border-radius:10px;background:#fff">' : '')
            . '<p class="m">Signé par ' . h($p['name']) . ' le ' . h($when) . '.' . (!empty($sent['ok']) ? ' Une confirmation a été envoyée à ' . h($p['email']) . '.' : '') . '</p></div>');
    };
    if ($post && isset($_POST['code'])) {
        // 2e étape : code reçu par email
        if (!hash_equals((string)$d['publicToken'], (string)($_POST['t'] ?? ''))) page('Erreur', '<h1>Erreur</h1>', 400);
        $sp = is_array($d['signPending'] ?? null) ? $d['signPending'] : null;
        if (!$sp || strtotime((string)$sp['at']) < time() - 1800) page('Code expiré', $head . '<div class="c"><div class="msg ko">Le code a expiré : veuillez recommencer la signature.</div><p><a href="' . $self . '">Revenir au devis</a></p></div>', 410);
        $code = preg_replace('/\D/', '', (string)$_POST['code']);
        if (!hash_equals((string)$sp['codeHash'], hash('sha256', $tok . '|' . $code))) {
            $sp['tries'] = (int)($sp['tries'] ?? 0) + 1;
            if ($sp['tries'] >= 5) unset($d['signPending']); else $d['signPending'] = $sp;
            put_row($db, $row['space'], 'docs', $row['id'], $d);
            if ($sp['tries'] >= 5) page('Code incorrect', $head . '<div class="c"><div class="msg ko">Trop d\'essais : veuillez recommencer la signature.</div><p><a href="' . $self . '">Revenir au devis</a></p></div>', 403);
            $codeForm = true; $codeErr = 'Code incorrect (' . (5 - $sp['tries']) . ' essai(s) restant(s)).';
        } else {
            $finalize(['name' => (string)$sp['name'], 'role' => (string)($sp['role'] ?? ''), 'email' => (string)$sp['email'], 'sig' => (string)($sp['sig'] ?? ''), 'opts' => (array)($sp['opts'] ?? []), 'comment' => (string)($sp['comment'] ?? ''), 'verified' => true]);
        }
    }
    if ($post && !isset($_POST['code'])) {
        if (!hash_equals((string)$d['publicToken'], (string)($_POST['t'] ?? ''))) page('Erreur', '<h1>Erreur</h1>', 400);
        $ans = (string)($_POST['answer'] ?? '');
        if (!in_array($ans, ['accepte', 'refuse'], true)) page('Erreur', '<h1>Erreur</h1>', 400);
        if ($expired) page('Devis expiré', $head . '<div class="c"><div class="msg ko">Ce devis a expiré : veuillez demander une nouvelle version à l\'organisateur.</div></div>', 410);
        $com = trim(mb_substr((string)($_POST['comment'] ?? ''), 0, 2000));
        if ($ans === 'refuse') {
            $d['status'] = 'refuse';
            $hist('refuse');
            if ($com !== '') $d['clientRemarks'] = array_merge((array)($d['clientRemarks'] ?? []), [['at' => now_u(), 'text' => $com]]);
            put_row($db, $row['space'], 'docs', $row['id'], $d);
            page('Merci', $head . '<div class="c"><div class="msg ko">Devis refusé, c\'est noté. N\'hésitez pas à nous contacter si vous avez des questions.</div></div>');
        }
        // acceptation : identification (nom, fonction, email), « lu et approuvé », signature dessinée
        $name = trim(mb_substr((string)($_POST['sname'] ?? ''), 0, 120));
        $role = trim(mb_substr((string)($_POST['srole'] ?? ''), 0, 120));
        $email = strtolower(trim((string)($_POST['semail'] ?? '')));
        $sig = (string)($_POST['sig'] ?? '');
        if ($sig !== '' && (strlen($sig) > 400000 || !preg_match('#^data:image/png;base64,[A-Za-z0-9+/=]+$#', $sig))) $sig = '';
        $accepted = [];
        foreach ((array)($_POST['opt'] ?? []) as $v) { $v = (string)$v; if ($v !== '' && in_array($v, $optIds, true)) $accepted[] = $v; }
        $signErr = $name === '' ? 'Veuillez indiquer votre nom.' : (!filter_var($email, FILTER_VALIDATE_EMAIL) ? 'Veuillez indiquer une adresse email valide.' : (empty($_POST['consent']) ? 'Veuillez cocher « Lu et approuvé ».' : ($sig === '' && !empty($_POST['js']) ? 'Veuillez signer dans le cadre.' : '')));
        if ($signErr === '' && !fe_rate('sign-mail', $tok, 5, 3600)) $signErr = 'Trop de demandes de code pour ce devis : réessayez dans une heure.';
        if ($signErr === '') {
            $pending = ['name' => $name, 'role' => $role, 'email' => $email, 'sig' => $sig, 'opts' => $accepted, 'comment' => $com];
            // code à 6 chiffres envoyé à l'adresse indiquée : il prouve que le signataire la lit
            $code = (string)random_int(100000, 999999);
            $r = send_mail_simple($email, 'Code de signature du devis ' . (string)($d['number'] ?? ''), "Madame, Monsieur,\n\nVoici votre code pour signer le devis " . (string)($d['number'] ?? '') . " (« $projName ») :\n\n    $code\n\nCe code est valable 30 minutes. Si vous n'êtes pas à l'origine de cette demande, ignorez ce message.\n\n$coName", [], '', $coReply);
            if (empty($r['ok'])) $finalize($pending + ['verified' => false]); // pas d'envoi possible : signature sans vérification de l'adresse
            $d['signPending'] = $pending + ['codeHash' => hash('sha256', $tok . '|' . $code), 'at' => now_u(), 'tries' => 0];
            put_row($db, $row['space'], 'docs', $row['id'], $d);
            $codeForm = true; $codeErr = '';
        }
    }
    if (!empty($codeForm)) {
        $sp = (array)($d['signPending'] ?? []);
        page('Code de signature', $head . '<form method="post" action="' . $self . '" class="c"><input type="hidden" name="t" value="' . h($tok) . '">'
            . ($codeErr ? '<div class="msg ko">' . h($codeErr) . '</div>' : '<div class="msg ok">Un code à 6 chiffres vient d\'être envoyé à ' . h((string)($sp['email'] ?? '')) . '.</div>')
            . '<label for="code">Code reçu par email</label><input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength="7" required autofocus>'
            . '<button class="ok">' . ICO_CHECK . 'Confirmer et signer</button>'
            . '<p class="m">Pas reçu ? Vérifiez les courriers indésirables, ou <a href="' . $self . '">recommencez</a>.</p></form>');
    }
    // ouverture de la page : comptée (vues), la première est notée dans l'historique
    if (!$post) {
        $first = empty($d['views']);
        $d['views'] = array_slice(array_merge((array)($d['views'] ?? []), [['at' => now_u()]]), -200);
        if ($first) $hist('ouvert');
        put_row($db, $row['space'], 'docs', $row['id'], $d);
    }
    $welcome = trim((string)($set['quoteWelcome'] ?? ''));
    if ($welcome !== '') $welcome = strtr($welcome, ['{client}' => $client, '{projet}' => $projName, '{numero}' => (string)($d['number'] ?? ''), '{societe}' => (string)($set['company']['name'] ?? '')]);
    $ttc = number_format((float)($sn['totalTTC'] ?? 0), 2, ',', ' ') . ' € TTC';
    $dates = !empty($sn['project']['start']) ? fdate((string)$sn['project']['start']) . ' → ' . fdate((string)($sn['project']['end'] ?? $sn['project']['start'])) : '';
    $valid = !empty($sn['validUntil']) ? fdate((string)$sn['validUntil']) : '';
    // signature dessinée : seul ce script (nonce) est autorisé, l'image de la signature reste en data:
    $nonce = base64_encode(random_bytes(12));
    header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-$nonce'; img-src data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    $signer = (string)($d['contactPerson'] ?? '');
    $signerMail = (string)($sn['contactEmail'] ?? ($sn['client']['email'] ?? ''));
    $terms = trim((string)($sn['terms'] ?? ''));
    // le devis complet, tel qu'affiché dans FabEvent (HTML enregistré à la mise en ligne) : tableaux triables par le client
    $html = (string)($d['publicHtml'] ?? '');
    $html = preg_replace('#<script\b[^>]*>.*?</script>#is', '', $html);
    $html = preg_replace('#\son\w+\s*=\s*("[^"]*"|\'[^\']*\'|[^\s>]+)#i', '', $html);
    $docView = $html === '' ? '' : '<style>main{max-width:900px}.docwrap{overflow-x:auto;margin:0 -16px;padding:0 16px}.docwrap .doc{min-width:640px}.docwrap th{cursor:pointer;user-select:none}.docwrap th[data-dir=asc]::after{content:" \25B2";font-size:.8em}.docwrap th[data-dir=desc]::after{content:" \25BC";font-size:.8em}.sorttools{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;margin:0 0 8px}.sorttools button{width:auto;margin:0;padding:6px 12px;font-size:14px;background:#fff;color:#111827;border:1px solid var(--b)}</style>'
        . '<div class="c"><h2 style="font-size:18px;margin:0 0 6px">Le devis</h2>'
        . '<div class="sorttools" id="sorttools" hidden><span class="m" style="font-size:14px">Cliquez sur le titre d\'une colonne pour trier.</span>'
        . '<label class="chk" style="margin:0;font-size:14px"><input type="checkbox" id="grp" checked> Regrouper par catégorie</label><button type="button" id="unsort">Ordre d\'origine</button></div>'
        . '<div class="docwrap" id="docv">' . $html . '</div></div>';
    // formulaire des options : un choix (radio) par groupe d'options
    $optHtml = '';
    if ($opts) {
        $rate = (float)($sn['vatRate'] ?? 0);
        $groups = [];
        foreach ($opts as $l) $groups[(string)($l['optionGroup'] ?? '')][] = $l;
        $optHtml = '<p style="margin:0 0 6px"><b>Options proposées (hors total)</b> — choisis dans chaque groupe :</p>';
        foreach ($groups as $g => $ls) {
            $gid = 'g' . substr(md5($g), 0, 8);
            $optHtml .= '<p style="margin:10px 0 4px"><b>' . h($g !== '' ? 'Groupe « ' . $g . ' »' : 'Autres options') . '</b></p>';
            $optHtml .= '<div class="row"><input type="radio" name="opt[' . $gid . ']" value="" id="' . $gid . 'x" checked><label for="' . $gid . 'x">Aucune</label></div>';
            foreach ($ls as $l) {
                $id = h((string)($l['optId'] ?? ''));
                $ttcL = number_format((float)($l['total'] ?? 0) * (1 + $rate / 100), 2, ',', ' ') . ' € TTC';
                $optHtml .= '<div class="row"><input type="radio" name="opt[' . $gid . ']" value="' . $id . '" id="' . $gid . '-' . $id . '"><label for="' . $gid . '-' . $id . '"><b>' . h((string)($l['name'] ?? '')) . '</b> × ' . h((string)($l['qty'] ?? 1)) . ' — ' . $ttcL . '</label></div>';
            }
        }
    }
    page('Devis ' . h((string)($d['number'] ?? '')), $head
        . '<div class="c"><p><b>' . h($projName) . '</b>' . ($dates !== '' ? '<br><span class="m">' . $dates . '</span>' : '') . '</p>'
        . '<p>Montant : <b>' . $ttc . '</b>' . ($valid !== '' ? '<br><span class="m">valable jusqu\'au ' . $valid . '</span>' : '')
        . ($opts ? '<br><span class="m">' . count($opts) . ' option(s) proposée(s) au choix, hors total.</span>' : '') . '</p>'
        . (!empty($sn['note']) ? '<p style="white-space:pre-wrap" class="m">' . h((string)$sn['note']) . '</p>' : '')
        . '</div>'
        . ($welcome !== '' ? '<div class="c" style="white-space:pre-wrap">' . h($welcome) . '</div>' : '')
        . $docView
        . ($docView !== '' ? '<script nonce="' . $nonce . '">' . DOC_SORT_JS . '</script>' : '')
        . ($expired
            ? '<div class="c"><div class="msg ko">Ce devis a expiré le ' . $valid . ' : demande une nouvelle version à l\'organisateur.</div></div>'
            : '<form method="post" action="' . $self . '" class="c" id="signf"><input type="hidden" name="t" value="' . h($tok) . '"><input type="hidden" name="js" id="js" value=""><input type="hidden" name="sig" id="sig" value="">'
              . ($optHtml ? '<div class="c" style="margin-top:0">' . $optHtml . '</div>' : '')
              . '<label for="comment">Commentaire (facultatif)</label><textarea id="comment" name="comment" maxlength="2000">' . h((string)($_POST['comment'] ?? '')) . '</textarea>'
              . '<h2 style="font-size:18px;margin:18px 0 0">Accepter et signer</h2>'
              . (!empty($signErr) ? '<div class="msg ko">' . h($signErr) . '</div>' : '<p class="m" style="margin:4px 0 0">Indiquez votre identité et signez : un code de confirmation vous sera envoyé par email.</p>')
              . '<label for="sname">Nom et prénom</label><input id="sname" name="sname" autocomplete="name" maxlength="120" value="' . h((string)($_POST['sname'] ?? $signer)) . '">'
              . '<label for="srole">Fonction (facultatif)</label><input id="srole" name="srole" autocomplete="organization-title" maxlength="120" value="' . h((string)($_POST['srole'] ?? '')) . '" placeholder="ex. Directeur, Responsable événementiel">'
              . '<label for="semail">Adresse email</label><input id="semail" name="semail" type="email" autocomplete="email" maxlength="200" value="' . h((string)($_POST['semail'] ?? $signerMail)) . '">'
              . '<label>Signature</label><div id="padw" style="position:relative"><canvas id="pad" style="width:100%;height:160px;border:1px dashed var(--m);border-radius:10px;background:#fff;touch-action:none;display:block"></canvas>'
              . '<button type="button" id="clr" style="position:absolute;right:6px;top:6px;width:auto;margin:0;padding:6px 10px;font-size:13px;background:#fff;color:var(--m);border:1px solid var(--b)">Effacer</button></div>'
              . '<p class="m" style="margin:4px 0 0;font-size:13px">Signez avec le doigt ou la souris dans le cadre.</p>'
              . ($terms !== '' ? '<details id="cg" class="terms"><summary>Lire les conditions générales</summary><div style="white-space:pre-wrap;font-size:14px;max-height:360px;overflow:auto;padding:8px 0">' . h($terms) . '</div></details>' : '')
              . '<label class="chk"><input type="checkbox" name="consent" value="1"' . (!empty($_POST['consent']) ? ' checked' : '') . '> <span>Lu et approuvé : j\'accepte ce devis' . ($client !== '' ? ' au nom de ' . h($client) : '') . ', ainsi que ses ' . ($terms !== '' ? '<a href="#cg" id="cglink">conditions générales</a>' : 'conditions générales') . '.</span></label>'
              . '<button class="ok" name="answer" value="accepte">' . ICO_CHECK . 'Accepter et signer</button>'
              . '<button class="ko" name="answer" value="refuse" formnovalidate>' . ICO_X . 'Je refuse ce devis</button></form>'
              . '<script nonce="' . $nonce . '">(function(){var c=document.getElementById("pad"),f=document.getElementById("signf"),x=c.getContext("2d"),drawn=false,last=null;'
              . 'document.getElementById("js").value="1";'
              . 'function size(){var r=c.getBoundingClientRect(),k=window.devicePixelRatio||1;c.width=r.width*k;c.height=r.height*k;x.setTransform(k,0,0,k,0,0);x.lineWidth=2.2;x.lineCap="round";x.lineJoin="round";x.strokeStyle="#111";drawn=false;}'
              . 'size();window.addEventListener("resize",function(){if(!drawn)size();});'
              . 'function p(e){var r=c.getBoundingClientRect();return[e.clientX-r.left,e.clientY-r.top];}'
              . 'c.addEventListener("pointerdown",function(e){c.setPointerCapture(e.pointerId);last=p(e);x.beginPath();x.arc(last[0],last[1],1.1,0,7);x.fillStyle="#111";x.fill();drawn=true;e.preventDefault();});'
              . 'c.addEventListener("pointermove",function(e){if(!last)return;var q=p(e);x.beginPath();x.moveTo(last[0],last[1]);x.lineTo(q[0],q[1]);x.stroke();last=q;e.preventDefault();});'
              . 'c.addEventListener("pointerup",function(){last=null;});c.addEventListener("pointercancel",function(){last=null;});'
              . 'document.getElementById("clr").addEventListener("click",function(){x.clearRect(0,0,c.width,c.height);drawn=false;});'
              . 'var cl=document.getElementById("cglink");if(cl)cl.addEventListener("click",function(e){e.preventDefault();var d=document.getElementById("cg");d.open=true;d.scrollIntoView({behavior:"smooth",block:"start"});});'
              . 'f.addEventListener("submit",function(e){var b=e.submitter;if(b&&b.value==="refuse")return;if(!drawn){e.preventDefault();alert("Veuillez signer dans le cadre.");return;}'
              . 'var o=document.createElement("canvas"),k=Math.min(1,600/c.width);o.width=c.width*k;o.height=c.height*k;var y=o.getContext("2d");y.fillStyle="#fff";y.fillRect(0,0,o.width,o.height);y.drawImage(c,0,0,o.width,o.height);document.getElementById("sig").value=o.toDataURL("image/png");});'
              . '})();</script>')
        . '<form method="post" action="' . $self . '" class="c"><input type="hidden" name="t" value="' . h($tok) . '">'
        . '<label for="remark">Demander une modification</label><textarea id="remark" name="remark" maxlength="3000" required placeholder="Ce que vous souhaitez changer dans le devis…"></textarea>'
        . '<button>Envoyer la demande</button></form>');
}

page('FabEvent', '<h1>Lien incomplet</h1><p class="m">Utilise le lien reçu par email.</p>', 404);
