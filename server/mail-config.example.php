<?php
/**
 * Réglages d'envoi des emails de FabEvent.
 * Copie ce fichier en « mail-config.php » à côté de mail.php sur l'hébergement, puis remplis-le.
 * Ne mets JAMAIS mail-config.php dans Git : il contient le mot de passe de la boîte mail.
 */
return [
    // adresse d'expédition : « noreply » de ton domaine (par défaut : noreply@<domaine du site>).
    // Le serveur SMTP doit accepter d'envoyer avec cette adresse (en général : la boîte noreply elle-même).
    'from' => 'noreply@fabri.live',
    'fromName' => 'FABRI.live',
    // « Répondre à » : les réponses des destinataires arrivent ici. FabEvent envoie celle de
    // Paramètres → Ma société → « Réponses aux mails » ; celle-ci sert de secours (ex. mot de passe oublié).
    'replyTo' => 'nicolas@fabri.live',
    // serveur SMTP de la boîte (recommandé). Sans ce bloc, la fonction mail() de l'hébergement est utilisée.
    'smtp' => [
        'host' => 'smtp.exemple.be',
        'port' => 587,          // 587 + 'tls' (STARTTLS), ou 465 + 'ssl'
        'secure' => 'tls',
        'user' => 'noreply@fabri.live',
        'pass' => 'mot-de-passe-de-la-boite',
    ],
    // FACULTATIF — mails reçus rangés dans les projets (api/inbox.php).
    // Crée une boîte dédiée (ex. projets@fabri.live) chez ton hébergeur. Mets-la en Cc de tes mails, transfère-lui
    // un mail, ou écris-lui : le mail devient une note dans le projet (numéro du projet dans le sujet, sinon le
    // projet en cours du client), ses pièces jointes vont dans les fichiers du projet. Seuls les mails envoyés par
    // un compte FabEvent ou par un contact connu sont repris. La boîte est relevée quand FabEvent est ouvert.
    'inbox' => [
        'address' => 'projets@fabri.live',
        'host' => 'imap.exemple.be',   // serveur IMAP de la boîte (souvent le même que le SMTP, ou mail.ton-domaine)
        'port' => 993,                 // 993 = SSL
        'user' => 'projets@fabri.live',
        'pass' => 'mot-de-passe-de-la-boite-projets',
        // 'base' => 'principal',     // facultatif : une seule base où ranger (sinon toutes les bases du serveur)
        // 'cronKey' => 'une-longue-cle-aleatoire', // facultatif : relève sans session (tâche planifiée)
        //                                          // https://ton-site/fabevent/api/inbox.php?action=run&key=…
        //                                          // aussi utilisée par les rappels « Mes prestations » :
        //                                          // https://ton-site/fabevent/api/prestations-cron.php?key=…
        //                                          // (sans bloc 'inbox' : mets 'cronKey' à la racine du tableau)
    ],
];
