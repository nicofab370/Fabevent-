<?php
/**
 * FabEvent — Banque-Carrefour des Entreprises (BCE / KBO), recherche publique (kbopub.economie.fgov.be).
 * Bibliothèque utilisée par lookup.php ; jamais appelée directement.
 *
 *   fe_bce_number(string): ?string            « BE 0417.497.106 », « 417497106 » → « 0417497106 » (ou null)
 *   fe_bce_entity(string $number): ?array      fiche d'une entreprise (null : numéro inconnu)
 *   fe_bce_search(string $name, string $cp=''): array   recherche par nom (et code postal), 20 résultats au plus
 *   fe_bce_parse_entity / fe_bce_parse_units / fe_bce_parse_search : lecture des pages HTML (pures, testées)
 *
 * Seul l'hôte public de la BCE est contacté (adresse fixe : aucun relais vers une autre adresse).
 */
if (basename($_SERVER['SCRIPT_FILENAME'] ?? '') === basename(__FILE__)) { http_response_code(404); exit; }

const FE_BCE_BASE = 'https://kbopub.economie.fgov.be/kbopub/';

/** N° d'entreprise belge sur 10 chiffres, depuis un n° de TVA ou un n° d'entreprise saisi n'importe comment. */
function fe_bce_number(string $raw): ?string {
    $s = preg_replace('/[^0-9]/', '', preg_replace('/^\s*BE/i', '', $raw));
    if (!preg_match('/^[01]?\d{9}$/', $s)) return null;
    $n = str_pad($s, 10, '0', STR_PAD_LEFT);
    // contrôle modulo 97 (les 2 derniers chiffres = 97 − (8 premiers mod 97))
    return (97 - ((int)substr($n, 0, 8) % 97)) === (int)substr($n, 8, 2) ? $n : null;
}

function fe_bce_fetch(string $path): string {
    $ch = curl_init(FE_BCE_BASE . $path);
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 20, CURLOPT_CONNECTTIMEOUT => 8,
        CURLOPT_FOLLOWLOCATION => false, CURLOPT_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_MAXFILESIZE => 3000000,
        CURLOPT_HTTPHEADER => ['Accept: text/html', 'Accept-Language: fr'], CURLOPT_USERAGENT => 'Mozilla/5.0 (FabEvent)']);
    $raw = curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    if ($code !== 200 || !is_string($raw) || $raw === '') throw new RuntimeException('Banque-Carrefour des Entreprises indisponible pour l\'instant : réessaie plus tard.');
    return $raw;
}

/** Texte d'un nœud : <br> = retour à la ligne, mentions « Depuis le… » (span.upd) retirées, espaces normalisés. */
function fe_bce_lines(DOMNode $n, bool $keepUpd = false): array {
    $doc = new DOMDocument();
    $doc->appendChild($doc->importNode($n, true));
    $x = new DOMXPath($doc);
    if (!$keepUpd) foreach (iterator_to_array($x->query('//span[contains(concat(" ", normalize-space(@class), " "), " upd ")]')) as $s) $s->parentNode->removeChild($s);
    foreach (iterator_to_array($x->query('//br')) as $br) $br->parentNode->replaceChild($doc->createTextNode("\n"), $br);
    $t = str_replace("\u{00A0}", ' ', $doc->textContent);
    $out = [];
    foreach (preg_split('/\n/', $t) as $l) {
        $l = trim(preg_replace('/\s+/u', ' ', $l));
        if ($l !== '') $out[] = $l;
    }
    return $out;
}

function fe_bce_dom(string $html): DOMXPath {
    $doc = new DOMDocument();
    libxml_use_internal_errors(true);
    $doc->loadHTML('<?xml encoding="UTF-8">' . $html, LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING);
    libxml_clear_errors();
    return new DOMXPath($doc);
}

/** « Grand-Place 1 », « 1000 Bruxelles » (lignes) → rue, code postal, ville (code belge ou néerlandais « 6921 RN »). */
function fe_bce_address(array $lines): array {
    $lines = array_values(array_filter($lines, fn($l) => !preg_match('/^(Depuis|Info suppl|Pas de donn)/iu', $l)));
    foreach ($lines as $i => $l) {
        if ($i > 0 && preg_match('/^(\d{4}(?: ?[A-Z]{2})?|\d{5})\s+(.+)$/u', $l, $m)) {
            return ['address' => implode(', ', array_slice($lines, 0, $i)), 'postalCode' => $m[1], 'city' => $m[2]];
        }
    }
    return ['address' => implode(', ', $lines), 'postalCode' => '', 'city' => ''];
}

const FE_BCE_NONE = 'Pas de données reprises dans la BCE.';

/** Fiche d'une entreprise (page toonondernemingps.html). null si la page n'en contient pas. */
function fe_bce_parse_entity(string $html): ?array {
    $x = fe_bce_dom($html);
    $f = [];
    foreach ($x->query('//tr[td]') as $tr) {
        $tds = $x->query('./td', $tr);
        if ($tds->length < 2) continue;
        $label = trim(preg_replace('/\s+/u', ' ', str_replace("\u{00A0}", ' ', $tds->item(0)->textContent)));
        if (!preg_match('/^(.+?)\s*:$/u', $label, $m)) continue;
        if (!isset($f[$m[1]])) $f[$m[1]] = $tds->item(1);
    }
    if (!isset($f['Numéro d\'entreprise'])) return null;
    $first = function (string $k) use ($f): string {
        if (!isset($f[$k])) return '';
        $l = fe_bce_lines($f[$k]);
        $v = $l[0] ?? '';
        return $v === FE_BCE_NONE ? '' : $v;
    };
    $number = preg_replace('/\D/', '', explode(' ', $first('Numéro d\'entreprise'))[0] ?? '');
    $type = $first('Type d\'entité');
    $addr = isset($f['Adresse du siège']) ? fe_bce_address(fe_bce_lines($f['Adresse du siège'])) : ['address' => '', 'postalCode' => '', 'city' => ''];
    $text = str_replace("\u{00A0}", ' ', $x->document->textContent);
    $text = preg_replace('/\s+/u', ' ', $text);
    $activity = '';
    foreach (['2025', '2008', '2003'] as $v) {
        if (preg_match('/TVA ?' . $v . '\s+(\d{2}\.\d{3}) - (.+?)\s*Depuis/u', $text, $m) || preg_match('/ONSS ?' . $v . '\s+(\d{2}\.\d{3}) - (.+?)\s*Depuis/u', $text, $m)) {
            $activity = $m[1] . ' – ' . trim($m[2]);
            break;
        }
    }
    $units = 0;
    if (isset($f['Nombre d\'unités d\'établissement (UE)']) && preg_match('/\d+/', $f['Nombre d\'unités d\'établissement (UE)']->textContent, $m)) $units = (int)$m[0];
    $web = $first('Adresse web');
    return [
        'number' => strlen($number) === 10 ? $number : str_pad($number, 10, '0', STR_PAD_LEFT),
        'name' => $first('Dénomination'),
        'abbreviation' => $first('Abréviation'),
        'status' => $first('Statut'),
        'situation' => $first('Situation juridique'),
        'struck' => isset($f['Radiation d\'office']),
        'person' => stripos($type, 'physique') !== false,
        'legalForm' => preg_replace('/\s*\(\d+\)$/', '', $first('Forme légale')),
        'start' => $first('Date de début'),
        'address' => $addr['address'], 'postalCode' => $addr['postalCode'], 'city' => $addr['city'],
        'phone' => $first('Numéro de téléphone'),
        'email' => $first('E-mail'),
        'website' => $web === '' ? '' : (preg_match('#^https?://#i', $web) ? $web : 'https://' . $web),
        'vat' => (bool)preg_match('/Assujetti(e)? à la TVA/u', $text),
        'activity' => $activity,
        'units' => $units,
    ];
}

/** Unités d'établissement (page vestiginglijst.html) : numéro, statut, nom, adresse. */
function fe_bce_parse_units(string $html): array {
    $x = fe_bce_dom($html);
    $out = [];
    foreach ($x->query('//table[@id="vestiginglist"]/tbody/tr') as $tr) {
        $tds = $x->query('./td', $tr);
        if ($tds->length < 6) continue;
        $out[] = ['number' => preg_replace('/\D/', '', $tds->item(2)->textContent), 'status' => trim($tds->item(1)->textContent),
            'name' => implode(' ', fe_bce_lines($tds->item(4)))] + fe_bce_address(fe_bce_lines($tds->item(5)));
    }
    return $out;
}

/** Résultats d'une recherche par nom (page zoeknaamfonetischform.html). */
function fe_bce_parse_search(string $html): array {
    $x = fe_bce_dom($html);
    $out = [];
    foreach ($x->query('//tr[td[@class="benaming"]]') as $tr) {
        $tds = $x->query('./td', $tr);
        $link = $x->query('.//a[contains(@href, "toonondernemingps.html")]', $tr)->item(0);
        if (!$link || $tds->length < 6) continue;
        $kind = fe_bce_lines($tds->item(1));
        $num = $x->query('./td[3]', $tr);
        $out[] = [
            'number' => str_pad(preg_replace('/\D/', '', $link->textContent), 10, '0', STR_PAD_LEFT),
            'person' => str_contains($kind[0] ?? '', 'PP'),
            'status' => $kind[1] ?? '',
            'struck' => $num->length && str_contains($num->item(0)->textContent, 'radi'),
            'name' => implode(' ', fe_bce_lines($tds->item(4))),
        ] + fe_bce_address(fe_bce_lines($tds->item(5)));
    }
    return $out;
}

function fe_bce_entity(string $number): ?array {
    $e = fe_bce_parse_entity(fe_bce_fetch('toonondernemingps.html?lang=fr&ondernemingsnummer=' . $number));
    if ($e && $e['address'] === '' && $e['units'] > 0) {
        // indépendant (personne physique) : pas d'adresse de siège publique, on prend celle de son établissement actif
        try {
            foreach (fe_bce_parse_units(fe_bce_fetch('vestiginglijst.html?lang=fr&ondernemingsnummer=' . $number)) as $u) {
                if ($u['address'] === '' || ($u['status'] !== '' && stripos($u['status'], 'actif') === false)) continue;
                $e['address'] = $u['address']; $e['postalCode'] = $u['postalCode']; $e['city'] = $u['city'];
                break;
            }
        } catch (Throwable $t) { /* adresse de l'établissement indisponible : la fiche reste utile */ }
    }
    return $e;
}

function fe_bce_search(string $name, string $cp = ''): array {
    $q = http_build_query(['searchWord' => $name, '_oudeBenaming' => 'on', 'pstcdeNPRP' => $cp, 'postgemeente1' => '',
        'ondNP' => 'true', '_ondNP' => 'on', 'ondRP' => 'true', '_ondRP' => 'on', 'rechtsvormFonetic' => 'ALL',
        '_vest' => 'on', 'filterEnkelActieve' => 'true', '_filterEnkelActieve' => 'on', 'actionNPRP' => 'Rechercher', 'lang' => 'fr']);
    return array_slice(fe_bce_parse_search(fe_bce_fetch('zoeknaamfonetischform.html?' . $q)), 0, 20);
}
