<?php
/**
 * FabEvent — réglages facultatifs du serveur. Copier en « fabevent-config.php » dans fabevent/api/ (jamais dans Git).
 * Sans ce fichier, tout fonctionne avec les valeurs par défaut.
 */
return [
    // dossier privé des données (par défaut : fabevent-prive/ à côté du dossier du site, hors du web)
    // 'data_dir' => '/home/monsite/fabevent-prive',

    // code d'installation choisi par toi (8 caractères min.) : demandé une seule fois pour créer le premier compte
    // administrateur sur un serveur qui a déjà des données. À retirer une fois le compte créé.
    // 'setup_code' => 'CHOISIS-UN-CODE',

    // adresse publique de FabEvent (dossier qui contient api/), utilisée pour les liens envoyés par email
    // (mot de passe oublié, invitation, agenda) et pour la connexion Google / Microsoft / Apple.
    // La mise en ligne par GitHub l'écrit déjà (api/_site.php, variable FABEVENT_URL, défaut
    // https://fabri.live/fabevent) : ne la mets ici que pour la remplacer.
    // 'app_url' => 'https://fabri.live/fabevent',

    // super admin défini ici, hors de l'application : il se connecte TOUJOURS (même quand le serveur n'a plus
    // aucune base) avec cet email et ce mot de passe, et crée les bases depuis son accueil. Mot de passe :
    // 12 caractères min., en clair ou empreinte (php -r 'echo password_hash("…", PASSWORD_DEFAULT);').
    // Ce mot de passe reste valable même si tu en choisis un autre dans l'application.
    // 'super_admin' => ['email' => 'ton-email@exemple.be', 'password' => 'UN-MOT-DE-PASSE-LONG', 'name' => 'Ton nom'],

    // autre façon (sans mot de passe ici) : la liste des emails super admin ; le compte doit déjà exister.
    // Sans aucun des deux réglages : le premier administrateur de la base « principal », retenu une fois pour toutes.
    // 'super_admins' => ['ton-email@exemple.be'],

    // recherche de la fiche technique des articles (Matériel → « Chercher la fiche technique ») : sans réglage, FabEvent
    // interroge DuckDuckGo puis Bing. Pour une recherche plus fiable, une clé Brave Search API (offre gratuite :
    // https://brave.com/search/api/) :
    // 'search_key' => 'TA-CLÉ-BRAVE',

    // rarement utile : ancien fichier de base à reprendre une seule fois au premier démarrage
    // (les emplacements habituels sont déjà essayés d'eux-mêmes)
    // 'old_data_files' => ['/chemin/vers/fabevent-sync.sqlite'],
];
