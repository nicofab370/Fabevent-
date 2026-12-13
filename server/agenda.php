<?php
/**
 * FabEvent — « Mes prestations » : lecture de l'agenda du propriétaire (adresse secrète iCal de Google Agenda)
 * pour trier ses événements (presta chez tel client, perso). À déposer à côté de sync.php ; utilise _agenda.php
 * et _specs.php (protection des adresses). Le navigateur ne peut pas lire l'agenda lui-même (CORS).
 *
 *   GET  ?ws=…&from=AAAA-MM-JJ&to=AAAA-MM-JJ   → {ok, events: [{uid, title, location, description, start, end, allDay, stamp}]}
 *        l'adresse de l'agenda est lue dans les réglages synchronisés de la base (settings « main », presta.agendaUrl)
 *   POST {ws, url, from?, to?, company?}       → idem avec l'adresse donnée (réglage pas encore synchronisé)
 *   GET  …&feed=<id>  /  POST {…, company: true} → agenda d'une société (presta.companyAgendas) : tout hôte public https
 *
 * Session FabEvent administrateur de la base requise. 30 lectures par heure et par compte au plus.
 * Fenêtre par défaut : 60 jours passés → 180 jours à venir (400 jours au plus). L'adresse n'est JAMAIS renvoyée
 * (ni dans la réponse, ni dans les messages d'erreur). Erreurs : 404 no_url (pas d'agenda réglé), 400 bad_url,
 * 429 rate, 502 agenda {detail}.
 */
ini_set('display_errors', '0');
require __DIR__ . '/_fabevent.php';
require_once __DIR__ . '/_agenda.php';
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('X-Robots-Tag: noindex, nofollow');

fe_json_post();
$post = ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST';
$body = $post ? json_decode((string)file_get_contents('php://input'), true) : null;
if ($post && !is_array($body)) fe_json(400, ['error' => 'bad_request']);
$in = $post ? $body : $_GET;
$ws = fe_ws($in['ws'] ?? ($_GET['ws'] ?? ''));
if (!$ws) fe_json(400, ['error' => 'bad_ws']);
if (isset($_GET['ws'], $body['ws']) && (string)$_GET['ws'] !== (string)$body['ws']) fe_json(400, ['error' => 'ws_mismatch']);
$U = fe_require($ws);
// les prestations et leurs réglages sont réservés à l'administrateur (comme dans sync.php)
if (($U['role'] ?? '') !== 'admin') fe_json(403, ['error' => 'role']);

// fenêtre (dates locales de Bruxelles)
$bx = new DateTimeZone(FE_AGENDA_TZ);
$day = function ($v, string $def) use ($bx): DateTimeImmutable {
    $s = (string)$v;
    $d = preg_match('/^\d{4}-\d{2}-\d{2}$/', $s) ? DateTimeImmutable::createFromFormat('!Y-m-d', $s, $bx) : false;
    return $d ?: (new DateTimeImmutable('today', $bx))->modify($def);
};
$from = $day($in['from'] ?? '', '-60 days');
$to = $day($in['to'] ?? '', '+180 days')->modify('+1 day');
if ($to <= $from) $to = $from->modify('+1 day');
if ($to > $from->modify('+400 days')) $to = $from->modify('+400 days');

// adresse de l'agenda : donnée (POST) ou réglages synchronisés (le mien, ou celui d'une société : feed)
$feed = (string)($_GET['feed'] ?? '');
$company = $feed !== '' || ($post && !empty($body['company']));
if ($post && isset($body['url'])) {
    $url = trim((string)$body['url']);
} else {
    $q = fe_db()->prepare("SELECT data FROM changes WHERE space = ? AND tbl = 'settings' AND id = 'main'");
    $q->execute([fe_key($ws)]);
    $set = json_decode((string)($q->fetchColumn() ?: ''), true);
    $url = '';
    if ($feed !== '') {
        foreach ((array)(is_array($set) ? ($set['presta']['companyAgendas'] ?? []) : []) as $f) if (is_array($f) && (string)($f['id'] ?? '') === $feed) $url = trim((string)($f['url'] ?? ''));
    } else $url = trim((string)(is_array($set) ? ($set['presta']['agendaUrl'] ?? '') : ''));
}
if ($url === '') fe_json(404, ['error' => 'no_url', 'detail' => 'Aucun agenda réglé : Paramètres → Mes prestations.']);
if (fe_agenda_url($url, $company) === null) fe_json(400, ['error' => 'bad_url', 'detail' => $company ? 'Adresse d\'agenda refusée : colle l\'adresse iCal (https://… ou webcal://…) donnée par la société.' : 'Adresse d\'agenda refusée : colle l\'« adresse secrète au format iCal » de Google Agenda.']);

// mon agenda + ceux des sociétés à chaque lecture : plusieurs lectures d'un coup
if (!fe_rate('agenda', $ws . ':' . (string)$U['id'], 150, 3600)) fe_json(429, ['error' => 'rate', 'detail' => 'Trop de lectures de l\'agenda : réessaie dans un moment.']);

@set_time_limit(40);
try {
    $ics = fe_agenda_fetch($url, $company);
} catch (Throwable $e) {
    fe_json(502, ['error' => 'agenda', 'detail' => $e instanceof RuntimeException ? $e->getMessage() : 'Agenda illisible pour l\'instant.']);
}
$events = fe_ics_parse($ics, $from->getTimestamp(), $to->getTimestamp());
// textes limités (description d'un événement : 2000 caractères)
foreach ($events as &$e) { $e['description'] = mb_substr($e['description'], 0, 2000); $e['title'] = mb_substr($e['title'], 0, 300); $e['location'] = mb_substr($e['location'], 0, 500); }
unset($e);
fe_json(200, ['ok' => true, 'events' => array_slice($events, 0, 2000), 'from' => $from->format('Y-m-d'), 'to' => $to->modify('-1 day')->format('Y-m-d')]);
