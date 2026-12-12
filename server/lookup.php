<?php
/**
 * FabEvent — recherche d'une société par son n° de TVA dans le registre européen VIES
 * (à déposer à côté de sync.php). Le navigateur ne peut pas interroger VIES directement (CORS) : ce script relaie.
 *
 *   GET ?vat=BE0417497106  → {ok, valid, name, address}   (session FabEvent requise : pas de relais ouvert à tous)
 *   GET ?spec=Shure SM58   → fiche technique trouvée sur le web : {results: [{source, url, title, weight, dims, power, price, images}]}
 *   GET ?img=<url>         → image d'un résultat, relayée (le navigateur ne peut pas la lire directement chez un autre site)
 *   GET ?peppol=<nom ou n°> → annuaire public Peppol (directory.peppol.eu) : {results: [{id, name, country}]}
 *   GET ?bce=<n° d'entreprise ou de TVA belge> → fiche BCE (kbopub) : nom, forme, statut, adresse, contact, TVA, activité
 *   GET ?bcename=<nom>[&cp=1000] → recherche BCE par nom : {results: [{number, name, address, postalCode, city, status, struck}]}
 */
ini_set('display_errors', '0');
require __DIR__ . '/_fabevent.php';
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('X-Robots-Tag: noindex, nofollow');

fe_require(fe_ws($_GET['ws'] ?? '') ?: null);

if (isset($_GET['spec']) || isset($_GET['img'])) {
    require __DIR__ . '/_specs.php';
    if (isset($_GET['img'])) fe_image((string)$_GET['img']);
    $q = trim(mb_substr((string)$_GET['spec'], 0, 160));
    if ($q === '') fe_json(400, ['error' => 'q', 'detail' => 'Indique la marque et le modèle.']);
    @set_time_limit(40);
    fe_json(200, ['ok' => true] + fe_specs($q));
}

if (isset($_GET['peppol'])) {
    $q = trim(mb_substr((string)$_GET['peppol'], 0, 120));
    if ($q === '') fe_json(400, ['error' => 'q', 'detail' => 'Indique le nom ou le n° d\'entreprise.']);
    $ch = curl_init('https://directory.peppol.eu/search/1.0/json?rpc=20&q=' . rawurlencode($q));
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 15, CURLOPT_CONNECTTIMEOUT => 6,
        CURLOPT_HTTPHEADER => ['Accept: application/json'], CURLOPT_USERAGENT => 'FabEvent']);
    $raw = curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    $j = is_string($raw) ? json_decode($raw, true) : null;
    if ($code !== 200 || !is_array($j)) fe_json(502, ['error' => 'peppol', 'detail' => 'Annuaire Peppol indisponible pour l\'instant.']);
    $out = [];
    foreach ((array)($j['matches'] ?? []) as $m) {
        $id = preg_replace('/^iso6523-actorid-upis::/', '', (string)($m['participantID']['value'] ?? ''));
        $ent = (array)(($m['entities'] ?? [])[0] ?? []);
        $name = (string)((($ent['name'] ?? [])[0]['name']) ?? '');
        if ($id !== '') $out[] = ['id' => $id, 'name' => $name, 'country' => (string)($ent['countryCode'] ?? '')];
    }
    fe_json(200, ['ok' => true, 'results' => array_slice($out, 0, 20)]);
}

// Banque-Carrefour des Entreprises (Belgique) : fiche complète par n° d'entreprise / de TVA, ou recherche par nom
if (isset($_GET['bce']) || isset($_GET['bcename'])) {
    require __DIR__ . '/_bce.php';
    $who = (string)(fe_any_session()['id'] ?? fe_ip());
    if (!fe_rate('bce', $who, 120, 3600)) fe_json(429, ['error' => 'rate', 'detail' => 'Trop de recherches à la BCE : réessaie dans un moment.']);
    @set_time_limit(45);
    try {
        if (isset($_GET['bce'])) {
            $n = fe_bce_number((string)$_GET['bce']);
            if (!$n) fe_json(400, ['error' => 'bad_number', 'detail' => 'N° d\'entreprise belge invalide (10 chiffres, ex. 0417.497.106).']);
            $e = fe_bce_entity($n);
            if (!$e) fe_json(404, ['error' => 'unknown', 'detail' => 'Aucune entreprise avec ce numéro à la BCE.']);
            fe_json(200, ['ok' => true] + $e);
        }
        $q = trim(mb_substr((string)$_GET['bcename'], 0, 100));
        if (mb_strlen($q) < 2) fe_json(400, ['error' => 'q', 'detail' => 'Indique au moins 2 lettres du nom.']);
        $cp = preg_replace('/\D/', '', (string)($_GET['cp'] ?? ''));
        fe_json(200, ['ok' => true, 'results' => fe_bce_search($q, strlen($cp) === 4 ? $cp : '')]);
    } catch (Throwable $t) {
        fe_json(502, ['error' => 'bce', 'detail' => $t instanceof RuntimeException ? $t->getMessage() : 'Banque-Carrefour des Entreprises indisponible pour l\'instant.']);
    }
}

$vat = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', (string)($_GET['vat'] ?? '')));
if (!preg_match('/^([A-Z]{2})([0-9A-Z]{2,12})$/', $vat, $m)) fe_json(400, ['error' => 'bad_vat', 'detail' => 'N° de TVA incomplet (ex. BE0417497106).']);
[$_, $cc, $num] = $m;
if ($cc === 'GR') $cc = 'EL';

$url = 'https://ec.europa.eu/taxation_customs/vies/rest-api/ms/' . $cc . '/vat/' . rawurlencode($num);
$ch = curl_init($url);
curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 12, CURLOPT_CONNECTTIMEOUT => 6,
    CURLOPT_HTTPHEADER => ['Accept: application/json'], CURLOPT_USERAGENT => 'FabEvent']);
$raw = curl_exec($ch);
$code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);
$j = is_string($raw) ? json_decode($raw, true) : null;
if ($code !== 200 || !is_array($j)) fe_json(502, ['error' => 'vies', 'detail' => 'Registre TVA européen (VIES) indisponible pour l\'instant : réessaie plus tard.']);
if (!empty($j['userError']) && $j['userError'] !== 'VALID' && $j['userError'] !== 'INVALID')
    fe_json(502, ['error' => 'vies', 'detail' => 'VIES : service du pays ' . $cc . ' indisponible pour l\'instant (' . $j['userError'] . ').']);

fe_json(200, ['ok' => true, 'valid' => !empty($j['isValid']), 'name' => (string)($j['name'] ?? ''), 'address' => (string)($j['address'] ?? '')]);
