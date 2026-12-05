<?php
/**
 * FabEvent — ce que reçoit un sous-traitant connecté (rôle « subcontractor ») : ses jobs, et rien d'autre.
 * Bibliothèque utilisée par sync.php (ne s'ouvre pas dans un navigateur).
 *
 * Il reçoit, pour les projets où il a un poste (du mois passé à l'avenir, hors projets annulés et modèles) :
 *  - ses postes et ceux de ses collègues sur les mêmes salles (fonction, horaires ; jamais de tarif ni de coût) ;
 *  - le projet : nom, numéro, dates, lieu, notes PUBLIQUES (les notes privées et les mails reçus restent au bureau) ;
 *  - les salles (horaires, créneaux internes), le matériel prévu (désignation, quantité ; jamais de prix) ;
 *  - le lieu : adresse, infos pratiques (accès, parking, électricité, contact sur place), remarques « feuille de route » ;
 *  - les véhicules du job (nom, plaque) ; le nom et le téléphone des collègues ; sa propre fiche.
 * Jamais : clients, devis, factures, prix, coûts, marges, notes privées, mails, autres projets, réglages de la société.
 * Tout est recalculé à chaque fois (la vue remplace sa copie) : un poste retiré disparaît de son appareil.
 */

/** Garde seulement ces champs */
function sub_pick(array $d, array $keys): array {
    $o = [];
    foreach ($keys as $k) if (array_key_exists($k, $d) && $d[$k] !== null) $o[$k] = $d[$k];
    return $o;
}

/** Enregistrements vivants d'une table : id → données */
function sub_rows(PDO $db, string $key, string $tbl): array {
    $q = $db->prepare('SELECT id, data, u FROM changes WHERE space = ? AND tbl = ? AND data IS NOT NULL');
    $q->execute([$key, $tbl]);
    $out = [];
    foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $r) {
        $d = json_decode((string)$r['data'], true);
        if (is_array($d)) $out[(string)$r['id']] = $d + ['__u' => (string)$r['u']];
    }
    return $out;
}

/** Notes de projet montrées à l'équipe : celles imprimées sur la feuille de route ou le bon de sortie */
function sub_public_notes($list): array {
    if (!is_array($list)) return [];
    $out = [];
    foreach ($list as $n) {
        if (!is_array($n)) continue;
        $on = is_array($n['on'] ?? null) ? $n['on'] : [];
        if (!empty($n['public']) || in_array('feuille_route', $on, true) || in_array('bon_sortie', $on, true)) $out[] = sub_pick($n, ['id', 'title', 'text', 'on', 'public']);
    }
    return $out;
}

function sub_snapshot(PDO $db, string $key, array $U): array {
    $out = [];
    $emit = function (string $t, array $d) use (&$out) {
        $u = (string)($d['__u'] ?? $d['updatedAt'] ?? '');
        unset($d['__u']);
        $out[] = ['t' => $t, 'id' => (string)$d['id'], 'd' => $d, 'u' => $u !== '' ? $u : gmdate('Y-m-d\TH:i:s.000\Z')];
    };
    // sa propre fiche (sans le mot de passe des autres : il n'y a qu'elle)
    $users = sub_rows($db, $key, 'users');
    if (isset($users[(string)$U['id']])) $emit('users', $users[(string)$U['id']]);
    $pid = (string)($U['personId'] ?? '');
    $settings = sub_rows($db, $key, 'settings')['main'] ?? [];
    $co = is_array($settings['company'] ?? null) ? $settings['company'] : [];
    $emit('settings', ['id' => 'main', 'updatedAt' => (string)($settings['updatedAt'] ?? ''), '__u' => (string)($settings['__u'] ?? ''),
        'company' => sub_pick($co, ['name', 'phone', 'email', 'address', 'street', 'postalCode', 'city', 'country', 'logo']),
        'depots' => array_values(array_map(fn($d) => sub_pick(is_array($d) ? $d : [], ['id', 'name', 'address']), is_array($settings['depots'] ?? null) ? $settings['depots'] : []))]);
    if ($pid === '') return $out;

    $projects = sub_rows($db, $key, 'projects');
    $limit = gmdate('Y-m-d', time() - 31 * 86400);
    $crew = sub_rows($db, $key, 'crew');
    $subIds = [];
    foreach ($crew as $c) {
        if ((string)($c['personId'] ?? '') !== $pid) continue;
        $p = $projects[(string)($c['projectId'] ?? '')] ?? null;
        if (!$p || !empty($p['isTemplate']) || ($p['status'] ?? '') === 'annule') continue;
        if (substr((string)($c['end'] ?? ''), 0, 10) < $limit) continue;
        $subIds[(string)$c['subprojectId']] = (string)$c['projectId'];
    }
    if (!$subIds) { $emit('people', sub_pick(sub_rows($db, $key, 'people')[$pid] ?? ['id' => $pid], ['id', 'name', 'email', 'phone', '__u'])); return $out; }
    $projIds = array_flip(array_values($subIds));

    $people = sub_rows($db, $key, 'people');
    $personIds = [$pid => true];
    foreach ($crew as $c) {
        if (!isset($subIds[(string)($c['subprojectId'] ?? '')])) continue;
        // postes de la salle : le sien en détail, ceux des collègues (fonction, horaires)
        $mine = (string)($c['personId'] ?? '') === $pid;
        $emit('crew', sub_pick($c, array_merge(['id', 'createdAt', 'updatedAt', '__u', 'projectId', 'subprojectId', 'personId', 'periodId', 'function', 'start', 'end', 'final', 'travel'], $mine ? ['notes'] : [])));
        if (!empty($c['personId'])) $personIds[(string)$c['personId']] = true;
    }
    foreach ($personIds as $id => $_) if (isset($people[$id])) $emit('people', sub_pick($people[$id], array_merge(['id', 'createdAt', 'updatedAt', '__u', 'name', 'phone', 'role'], $id === $pid ? ['email'] : [])));

    $venues = [];
    foreach ($projIds as $id => $_) {
        $p = $projects[$id];
        $p['noteList'] = sub_public_notes($p['noteList'] ?? null);
        if (!$p['noteList']) unset($p['noteList']);
        $emit('projects', sub_pick($p, ['id', 'createdAt', 'updatedAt', '__u', 'number', 'name', 'status', 'start', 'end', 'venue', 'venueId', 'spotId', 'color', 'typeName', 'notes', 'noteList', 'distanceKm', 'travelMinutes', 'depotId', 'language']));
        if (!empty($p['venueId'])) $venues[(string)$p['venueId']] = true;
    }
    foreach (sub_rows($db, $key, 'subprojects') as $sp) {
        if (!isset($subIds[(string)$sp['id']])) continue;
        // créneaux masqués sur les documents internes : pas pour l'équipe non plus
        if (is_array($sp['periods'] ?? null)) $sp['periods'] = array_values(array_filter($sp['periods'], fn($x) => is_array($x) && empty($x['hideInternal'])));
        if (is_array($sp['groups'] ?? null)) $sp['groups'] = array_values(array_map(fn($g) => sub_pick(is_array($g) ? $g : [], ['id', 'name', 'order']), $sp['groups']));
        $emit('subprojects', sub_pick($sp, ['id', 'createdAt', 'updatedAt', '__u', 'projectId', 'name', 'venue', 'status', 'start', 'end', 'prepStart', 'returnEnd', 'spotId', 'periods', 'groups', 'order', 'notes']));
    }
    $eqIds = [];
    foreach (sub_rows($db, $key, 'lines') as $l) {
        if (!isset($subIds[(string)($l['subprojectId'] ?? '')]) || !empty($l['optional'])) continue;
        // désignation et quantité : jamais de prix, de remise ni de remarque destinée au client
        $emit('lines', sub_pick($l, ['id', 'createdAt', 'updatedAt', '__u', 'projectId', 'subprojectId', 'equipmentId', 'name', 'qty', 'group', 'groupId', 'order', 'parentLineId', 'kitPart', 'periodIds']) + ['unitPrice' => 0, 'discount' => 0]);
        if (!empty($l['equipmentId'])) $eqIds[(string)$l['equipmentId']] = true;
    }
    $cats = [];
    foreach (sub_rows($db, $key, 'equipment') as $id => $e) {
        if (!isset($eqIds[$id])) continue;
        $emit('equipment', sub_pick($e, ['id', 'createdAt', 'updatedAt', '__u', 'name', 'brand', 'model', 'summary', 'categoryId', 'kind', 'photo']));
        if (!empty($e['categoryId'])) $cats[(string)$e['categoryId']] = true;
    }
    $allCats = sub_rows($db, $key, 'categories');
    foreach (array_keys($cats) as $id) if (!empty($allCats[$id]['parentId'])) $cats[(string)$allCats[$id]['parentId']] = true;   // catégorie principale
    foreach ($allCats as $id => $c) if (isset($cats[$id])) $emit('categories', sub_pick($c, ['id', 'createdAt', 'updatedAt', '__u', 'name', 'parentId', 'order']));
    foreach (sub_rows($db, $key, 'contacts') as $id => $c) {
        if (!isset($venues[$id])) continue;
        // le lieu : adresse et infos pratiques ; seulement les remarques prévues pour la feuille de route
        $c['comments'] = array_values(array_filter(is_array($c['comments'] ?? null) ? $c['comments'] : [], fn($x) => is_array($x) && !empty($x['onRoadmap'])));
        $emit('contacts', sub_pick($c, ['id', 'createdAt', 'updatedAt', '__u', 'type', 'company', 'phone', 'address', 'postalCode', 'city', 'country', 'venueInfo', 'spots', 'comments', 'travelMinutes', 'distanceKm']));
    }
    $vehicles = [];
    foreach (sub_rows($db, $key, 'vehicleAssignments') as $v) {
        if (!isset($subIds[(string)($v['subprojectId'] ?? '')])) continue;
        $emit('vehicleAssignments', sub_pick($v, ['id', 'createdAt', 'updatedAt', '__u', 'projectId', 'subprojectId', 'vehicleId', 'periodId', 'start', 'end', 'trips', 'driverId']) + ['price' => 0, 'billable' => false]);
        $vehicles[(string)($v['vehicleId'] ?? '')] = true;
    }
    foreach (sub_rows($db, $key, 'vehicles') as $id => $v) if (isset($vehicles[$id])) $emit('vehicles', sub_pick($v, ['id', 'createdAt', 'updatedAt', '__u', 'name', 'plate', 'seats']));
    return $out;
}
