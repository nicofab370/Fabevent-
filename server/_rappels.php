<?php
/**
 * FabEvent — récap du matin des tâches (envoyé par le serveur, même si FabEvent n'est ouvert nulle part).
 * Bibliothèque de cron.php. Une fois par jour et par base, à partir de l'heure choisie (Paramètres → Notifications,
 * 7 h par défaut, heure de Bruxelles) : tâches en retard, du jour et à venir (selon « rappel N jours avant »).
 *   - par email à l'adresse des notifications : toutes les tâches ;
 *   - par email à la personne chargée de la tâche (compte FabEvent ou fiche Équipe du même nom) : les siennes ;
 *   - sur les appareils abonnés (notifications) : à chacun ses tâches et celles qui ne sont à personne.
 */

const FE_TZ = 'Europe/Brussels';

function rappel_norm(string $s): string {
    $s = trim($s);
    if (class_exists('Normalizer')) $s = (string)preg_replace('/\p{Mn}+/u', '', (string)Normalizer::normalize($s, Normalizer::FORM_D));
    return mb_strtolower($s, 'UTF-8');
}

/** Lignes d'une base, par table (données synchronisées). */
function rappel_rows(PDO $db, string $ws, array $tables): array {
    $in = implode(',', array_fill(0, count($tables), '?'));
    $q = $db->prepare("SELECT tbl, data FROM changes WHERE space = ? AND tbl IN ($in) AND data IS NOT NULL");
    $q->execute(array_merge([fe_key($ws)], $tables));
    $out = array_fill_keys($tables, []);
    foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $r) { $d = json_decode((string)$r['data'], true); if (is_array($d)) $out[$r['tbl']][] = $d; }
    return $out;
}

/** Échéance d'une tâche (AAAA-MM-JJ) : date fixe, ou N jours avant / après le début / la fin du projet (comme src/tasks.ts). */
function rappel_due(array $t, ?array $p): ?string {
    if (!empty($t['rel']) && $p) {
        $base = substr((string)(($t['rel']['base'] ?? '') === 'end' ? ($p['end'] ?? '') : ($p['start'] ?? '')), 0, 10);
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $base)) return gmdate('Y-m-d', strtotime($base . 'T12:00:00Z') + (int)($t['rel']['days'] ?? 0) * 86400);
    }
    $d = substr((string)($t['due'] ?? ''), 0, 10);
    return preg_match('/^\d{4}-\d{2}-\d{2}$/', $d) ? $d : null;
}

/** Tâches à rappeler : en retard, du jour, ou dans les N jours. */
function rappel_tasks(array $rows, string $today, int $days): array {
    $out = [];
    $add = function (array $t, ?array $p, string $link) use (&$out, $today, $days) {
        if (!empty($t['done']) || trim((string)($t['text'] ?? '')) === '') return;
        $due = rappel_due($t, $p);
        if (!$due) return;
        $left = (int)round((strtotime($due . 'T12:00:00Z') - strtotime($today . 'T12:00:00Z')) / 86400);
        if ($left > $days) return;
        $out[] = ['text' => trim((string)$t['text']), 'due' => $due, 'left' => $left, 'assignee' => trim((string)($t['assignee'] ?? '')),
            'project' => $p ? trim((string)($p['number'] ?? '') . ' ' . (string)($p['name'] ?? '')) : '', 'link' => $link];
    };
    foreach ($rows['projects'] as $p) {
        if (!empty($p['isTemplate']) || ($p['status'] ?? '') === 'annule') continue;
        foreach ((array)($p['tasks'] ?? []) as $t) if (is_array($t)) $add($t, $p, '/projets/' . ($p['id'] ?? ''));
    }
    foreach ($rows['tasks'] as $t) $add($t, null, '/taches');
    usort($out, fn($a, $b) => strcmp($a['due'], $b['due']) ?: strcmp($a['text'], $b['text']));
    return $out;
}

function rappel_date(string $d): string {
    $t = strtotime($d . 'T12:00:00Z');
    $j = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
    return $j[(int)gmdate('w', $t)] . ' ' . gmdate('d/m', $t);
}

/** Texte du récap (email) */
function rappel_text(array $list, string $appUrl, string $hello): string {
    $line = fn($x) => '- ' . ($x['project'] !== '' ? '[' . $x['project'] . '] ' : '') . $x['text'] . ($x['left'] < 0 ? ' (prévue ' . rappel_date($x['due']) . ')' : ($x['left'] > 0 ? ' (' . rappel_date($x['due']) . ')' : '')) . ($x['assignee'] !== '' ? ' — ' . $x['assignee'] : '');
    $parts = [];
    foreach ([['En retard', fn($x) => $x['left'] < 0], ["Aujourd'hui", fn($x) => $x['left'] === 0], ['À venir', fn($x) => $x['left'] > 0]] as [$title, $f]) {
        $l = array_values(array_filter($list, $f));
        if ($l) $parts[] = $title . " :\n" . implode("\n", array_map($line, $l));
    }
    return $hello . "\n\n" . implode("\n\n", $parts) . "\n\nOuvrir FabEvent : " . $appUrl . "#/taches\n\n— Récap envoyé chaque matin par FabEvent (Paramètres → Notifications pour le régler).";
}

/** Titre / texte court d'une notification sur l'appareil */
function rappel_push(array $list): array {
    $late = count(array_filter($list, fn($x) => $x['left'] < 0));
    $today = count(array_filter($list, fn($x) => $x['left'] === 0));
    $soon = count($list) - $late - $today;
    $bits = array_filter([$today ? "$today aujourd'hui" : '', $late ? "$late en retard" : '', $soon ? "$soon à venir" : '']);
    $first = $list[0];
    return ['title' => 'Tâches : ' . implode(', ', $bits), 'body' => implode("\n", array_map(fn($x) => '• ' . $x['text'] . ($x['project'] !== '' ? ' (' . $x['project'] . ')' : ''), array_slice($list, 0, 4))) . (count($list) > 4 ? "\n…" : ''),
        'link' => count($list) === 1 ? $first['link'] : '/taches', 'tag' => 'fabevent-taches'];
}

/**
 * Récap du matin de toutes les bases. $now : heure locale (tests) ; $force : sans attendre l'heure (une fois par jour quand même).
 * Renvoie [base => {emails, push}] pour les bases traitées.
 */
function rappels_run(PDO $db, ?DateTimeImmutable $now = null, bool $force = false): array {
    $now = $now ?: new DateTimeImmutable('now', new DateTimeZone(FE_TZ));
    $today = $now->format('Y-m-d');
    $db->exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    $appUrl = preg_replace('#/api$#', '/', rtrim(fe_api_base(), '/'));
    $done = [];
    foreach (array_keys(fe_all_bases()) as $ws) {
        $ws = (string)$ws;
        $rows = rappel_rows($db, $ws, ['projects', 'tasks', 'people', 'settings']);
        $set = [];
        foreach ($rows['settings'] as $x) if (($x['id'] ?? '') === 'main') $set = $x;
        if (!empty($set['digestOff']) || in_array('tache', (array)($set['notifOff'] ?? []), true) && in_array('tache_rappel', (array)($set['notifOff'] ?? []), true)) continue;
        $hour = isset($set['digestHour']) ? max(0, min(23, (int)$set['digestHour'])) : 7;
        if (!$force && (int)$now->format('G') < $hour) continue;
        $mk = 'digest:' . $ws;
        $q = $db->prepare('SELECT v FROM meta WHERE k = ?');
        $q->execute([$mk]);
        if ((string)($q->fetchColumn() ?: '') === $today) continue;
        $db->prepare('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)')->execute([$mk, $today]);

        $list = rappel_tasks($rows, $today, max(0, (int)($set['taskRemindDays'] ?? 1)));
        $res = ['tasks' => count($list), 'emails' => 0, 'push' => 0];
        if ($list) {
            $company = trim((string)($set['company']['name'] ?? ''));
            $subject = '[FabEvent] Tâches du ' . rappel_date($today) . ($company !== '' ? ' — ' . $company : '');
            // adresses par nom : fiche Équipe, puis compte FabEvent (prioritaire)
            $mails = [];
            foreach ($rows['people'] as $p) if (!empty($p['email']) && !empty($p['name'])) $mails[rappel_norm((string)$p['name'])] ??= (string)$p['email'];
            foreach (fe_users($ws) as $u) if (!empty($u['email']) && !empty($u['name']) && !empty($u['active'])) $mails[rappel_norm((string)$u['name'])] = (string)$u['email'];
            $main = trim((string)($set['notifEmail'] ?? ''));
            if ($main !== '' && filter_var($main, FILTER_VALIDATE_EMAIL) && send_mail_simple($main, $subject, rappel_text($list, $appUrl, 'Bonjour,'))['ok']) $res['emails']++;
            if (empty($set['taskAssigneeOff'])) {
                $by = [];
                foreach ($list as $x) if ($x['assignee'] !== '' && isset($mails[rappel_norm($x['assignee'])])) $by[$mails[rappel_norm($x['assignee'])]][] = $x;
                foreach ($by as $to => $l) {
                    if (strcasecmp($to, $main) === 0 || !filter_var($to, FILTER_VALIDATE_EMAIL)) continue;
                    if (send_mail_simple($to, $subject, rappel_text($l, $appUrl, 'Bonjour ' . $l[0]['assignee'] . ',')) ['ok']) $res['emails']++;
                }
            }
            if (function_exists('push_to_base')) {
                $res['push'] = push_to_base($ws, function (array $u) use ($list) {
                    $mine = array_values(array_filter($list, fn($x) => $x['assignee'] === '' || rappel_norm($x['assignee']) === rappel_norm((string)($u['name'] ?? ''))));
                    return $mine ? rappel_push($mine) : null;
                });
            }
        }
        $done[$ws] = $res;
    }
    return $done;
}
