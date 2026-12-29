<?php
/** Faux Recommand pour les tests : les réponses suivent docs.recommand.eu. La clé choisit le cas (key_reelle, key_test…). */
header('Content-Type: application/json');
$file = sys_get_temp_dir() . '/faux-recommand-' . $_SERVER['SERVER_PORT'] . '.json';   // envois reçus par ce serveur
$db = json_decode((string)@file_get_contents($file), true) ?: ['docs' => [], 'keys' => []];
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if ($path === '/__reset') { @unlink($file); exit('{}'); }
if ($path === '/__docs') exit(json_encode($db['docs']));
$key = (string)($_SERVER['PHP_AUTH_USER'] ?? '');
$say = function (int $code, array $j) { http_response_code($code); echo json_encode($j); exit; };
if (!str_starts_with($key, 'key_') || ($_SERVER['PHP_AUTH_PW'] ?? '') !== 'secret_bon') $say(401, ['success' => false, 'errors' => ['root' => ['Unauthorized']]]);
if ($path === '/api/core/auth/verify') {
    $perms = ['exchange.companies.read', 'exchange.documents.read'];
    if ($key !== 'key_sansdroit') $perms[] = 'exchange.documents.send';
    $say(200, ['success' => true, 'teams' => [['id' => 'team_1', 'name' => 'Test', 'permissions' => $perms, 'resourceScopes' => []]]]);
}
if ($path === '/api/v1/playgrounds/current') {
    if ($key === 'key_panne') $say(500, ['success' => false]);
    if ($key !== 'key_playground') $say(404, ['success' => false]);
    $say(200, ['success' => true, 'playground' => ['id' => 'team_1', 'isPlayground' => true]]);
}
if ($path === '/api/v1/companies') {
    $say(200, ['success' => true, 'companies' => [
        ['id' => 'c_autre', 'name' => 'Autre SRL', 'vatNumber' => 'BE0999999922', 'enterpriseNumber' => '0999999922', 'isVerified' => true, 'isSmpRecipient' => false],
        ['id' => 'c_moi', 'name' => 'Ma Boîte SRL', 'vatNumber' => 'BE0123456749', 'enterpriseNumber' => '0123456749', 'isVerified' => $key === 'key_reelle', 'isSmpRecipient' => $key === 'key_recoit'],
    ]]);
}
$in = json_decode((string)file_get_contents('php://input'), true) ?: [];
if ($path === '/api/v1/verify-document-support') $say(200, ['success' => true, 'isValid' => ($in['peppolAddress'] ?? '') !== '0208:1234567894']);
if ($path === '/api/v1/c_moi/send') {
    $to = $in['recipient'];
    $idem = (string)($_SERVER['HTTP_IDEMPOTENCY_KEY'] ?? '');
    $hash = sha1(json_encode($in));
    $keep = function () use (&$db, $file) { file_put_contents($file, json_encode($db)); };
    if (isset($db['keys'][$idem])) {
        if ($db['keys'][$idem]['hash'] !== $hash) $say(422, ['success' => false, 'code' => 'idempotency_conflict', 'errors' => ['root' => ['Idempotency-Key already used']]]);
        if ($db['keys'][$idem]['res']) $say(200, $db['keys'][$idem]['res']);
    }
    if ($to === '0208:1234567894') $say(422, ['success' => false, 'errors' => ['root' => ['Recipient not found']], 'deliveryFailure' => ['channel' => 'peppol', 'category' => 'recipient_not_found', 'message' => 'x'], 'outcomeUnknown' => false]);
    if ($to === '0208:1000000005') $say(400, ['success' => false, 'errors' => ['document' => ['[BR-16] An Invoice shall have at least one Invoice line']]]);
    // réponse perdue et document introuvable, au premier essai seulement
    if ($to === '0208:1000000002' && !isset($db['keys'][$idem])) { $db['keys'][$idem] = ['hash' => $hash, 'res' => null]; $keep(); http_response_code(504); exit('<html>Gateway Timeout</html>'); }
    if ($to === '0208:1000000004') usleep(700000);
    preg_match('#<cbc:ID>([^<]*)</cbc:ID>#', $in['document'], $m);
    $id = 'doc_' . (count($db['docs']) + 1);
    $res = ['success' => true, 'id' => $id, 'sentOverPeppol' => true, 'deliveryStatus' => 'pending', 'deliveries' => []];
    $db['docs'][] = ['id' => $id, 'to' => $to, 'number' => $m[1]];
    $db['keys'][$idem] = ['hash' => $hash, 'res' => $res];
    $keep();
    if ($to === '0208:1000000001') { http_response_code(502); exit('<html>Bad Gateway</html>'); }   // partie, mais réponse perdue
    $say(200, $res);
}
$show = fn(array $d) => ['id' => $d['id'], 'parsed' => ['invoiceNumber' => $d['number']], 'deliveryStatus' => $d['to'] === '0208:1000000003' ? 'failed' : 'delivered',
    'deliveries' => $d['to'] === '0208:1000000003' ? [['status' => 'failed', 'failure' => ['category' => 'recipient_rejected', 'message' => 'x']]] : []];
if ($path === '/api/v1/documents') $say(200, ['success' => true, 'documents' => array_map($show, $db['docs']), 'pagination' => []]);
foreach ($db['docs'] as $d) if ($path === '/api/v1/documents/' . $d['id']) $say(200, ['success' => true, 'document' => $show($d)]);
$say(404, ['success' => false]);
