<?php
/** Faux Recommand pour les tests : les réponses suivent docs.recommand.eu. La clé choisit le cas (key_reelle, key_test…). */
header('Content-Type: application/json');
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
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
$say(404, ['success' => false]);
