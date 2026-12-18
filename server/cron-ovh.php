<?php
/**
 * FabEvent — rappels « Mes prestations » lancés par la tâche planifiée d'OVH.
 *
 * OVH n'accepte que le chemin d'un fichier, sans « ?key=… », et lance PHP d'une façon qui ressemble à une requête web.
 * Dans OVH → Hébergement → Tâches planifiées : commande « www/fabevent/api/cron-ovh.php », PHP 8, toutes les heures.
 *
 * Pas de clé ici : un passage au plus toutes les 10 minutes (un appel plus rapproché, par exemple depuis le web,
 * répond « skipped » sans rien faire). Un rappel n'est de toute façon jamais envoyé deux fois.
 */
define('FE_CRON_OVH', true);
require __DIR__ . '/prestations-cron.php';
