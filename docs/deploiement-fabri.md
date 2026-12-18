# Mettre FabEvent en production sur FABRI.live

FabEvent remplace l'Inventaire et la Checklist (qui passaient par l'API Rentman) : le matériel, les unités,
les checklists et les inventaires sont maintenant dans FabEvent, et se synchronisent entre tous les appareils
grâce à quelques fichiers PHP posés sur l'hébergement.

**FabEvent est autonome** : il ne dépend d'aucune autre partie du site (ni `interne/`, ni `inventaire/`, ni `checklist/`).
On se connecte au serveur avec les **comptes FabEvent** eux-mêmes (écran de connexion de l'application, Paramètres → Utilisateurs).
Le dossier `fabevent/` peut être déposé seul sur n'importe quel hébergement PHP.

## Ce qu'il faut sur l'hébergement

- PHP 8 avec l'extension **pdo_sqlite** (présente chez la plupart des hébergeurs).
- Rien d'autre.

## Installation

1. Récupère le paquet : GitHub → dépôt FabEvent → onglet **Actions** → « Paquet pour l'hébergement FABRI.live »
   → dernière exécution → **Artifacts** → `fabevent-fabri.zip`.
   (Ou en local : `npm run build`, puis copie `dist/` dans `fabevent/` et les fichiers de `server/` dans `fabevent/api/`.)
2. Dépose le dossier `fabevent/` à la racine du site :

   ```
   /fabevent/index.html
   /fabevent/sw.js
   /fabevent/assets/…
   /fabevent/api/_fabevent.php (bibliothèque commune : connexion, données — ne s'ouvre pas dans un navigateur)
   /fabevent/api/auth.php      (connexion avec les comptes FabEvent)
   /fabevent/api/sync.php
   /fabevent/api/mail.php      (envoi des mails depuis FabEvent)
   /fabevent/api/inbox.php     (mails reçus rangés dans les projets — optionnel, voir « Mails reçus » plus bas)
   /fabevent/api/_inbox.php    (bibliothèque des mails reçus — ne s'ouvre pas dans un navigateur)
   /fabevent/api/_soustraitant.php (ce que reçoit un sous-traitant connecté — ne s'ouvre pas dans un navigateur)
   /fabevent/api/public.php    (liens des techniciens : réponse de disponibilité, formulaire d'inscription, mot de passe oublié)
   /fabevent/api/oauth.php     (connexion Google / Microsoft / Apple — optionnel, variables d'env, voir README)
   /fabevent/api/lookup.php    (recherche d'entreprise par numéro de TVA)
   /fabevent/api/rentman.php   (import direct depuis Rentman par la clé API)
   /fabevent/api/mcp.php       (connecter une IA : Claude, ChatGPT… voir Paramètres › Connecter une IA)
   /fabevent/api/_specs.php    (bibliothèque des fiches techniques — ne s'ouvre pas dans un navigateur)
   /fabevent/api/agenda.php    (Mes prestations : lecture de ton Google Agenda, adresse secrète iCal ; aucun réglage serveur)
   /fabevent/api/_agenda.php   (bibliothèque de lecture des agendas .ics — ne s'ouvre pas dans un navigateur ; utilise _specs.php)
   /fabevent/api/_bce.php      (Banque-Carrefour des Entreprises : fiches clients et fournisseurs belges, utilisée par lookup.php — ne s'ouvre pas dans un navigateur)
   /fabevent/api/push.php      (Mes prestations : notifications sur tes appareils — clé VAPID, envoi de test)
   /fabevent/api/prestations-cron.php (Mes prestations : rappels de fin de presta par mail + push — tâche planifiée, voir plus bas)
   /fabevent/api/_webpush.php  (bibliothèque Web Push sans dépendance — ne s'ouvre pas dans un navigateur)
   /fabevent/api/_mail.php     (envoi des mails partagé par mail.php et les tâches planifiées — ne s'ouvre pas dans un navigateur)
   /fabevent/api/diag.php      (diagnostic : ouvre-le dans un navigateur, il doit répondre en JSON)
   /fabevent/api/_site.php     (adresse publique, écrite par la mise en ligne)
   /fabevent/.htaccess         (protections du navigateur et mises à jour immédiates)
   /fabevent/api/mail-config.php   (à créer, voir ci-dessous — jamais dans Git)
   ```

   **Vérifie tout de suite** : ouvre `https://fabri.live/fabevent/api/diag.php` dans un navigateur.
   Il doit répondre en **JSON** (version PHP, extensions ; avant le premier compte ou pour le super admin connecté, aussi les fichiers vus dans `api/`, le dossier de données et les bases).
   Si c'est la page HTML de l'application qui s'affiche, le dossier `api/` n'est pas atteint par le serveur :
   dépose `api-htaccess.example` renommé en `.htaccess` dans `api/` (réécriture SPA), et vérifie qu'aucun
   `ErrorDocument 404` ne renvoie vers l'application pour ce dossier.

3. Ouvre `https://fabri.live/fabevent/`. La synchronisation s'active toute seule (adresse `api/sync.php` à côté
   de l'application) ; son état s'affiche en bas du menu. Il faut **se connecter avec un compte FabEvent** :
   - les comptes déjà créés dans FabEvent (Paramètres → Utilisateurs) et déjà synchronisés fonctionnent tels quels ;
   - serveur sans aucun compte : l'écran de connexion propose de créer le compte administrateur.
     Si le serveur contient déjà des données, il demande un **code d'installation**, au choix :
     - celui du fichier `code-installation.txt` du dossier de données (voir `diag.php`, champ `data_dir`) ;
     - ou un code que tu choisis : copie `fabevent-config.example.php` en `fabevent/api/fabevent-config.php` par FTP
       et mets `'setup_code' => 'TON-CODE'` (8 caractères min.). Retire-le une fois le compte créé.
   **Super admin défini sur le serveur (recommandé)** : dans `api/fabevent-config.php`, ajoute
   `'super_admin' => ['email' => 'ton-email', 'password' => 'un-mot-de-passe-long', 'name' => 'Ton nom']`
   (12 caractères min.). Ce compte se connecte **toujours**, même si toutes les bases ont été supprimées :
   l'écran de connexion le propose, et son accueil permet de créer les bases et d'y ajouter les utilisateurs.
   Une fois un super admin ou un compte présent, plus personne ne peut créer de « premier compte » sans le code
   d'installation, et une base supprimée ne peut être recréée que par le super admin.
4. **Une seule fois**, depuis l'appareil qui contient les bonnes données :
   Paramètres → Synchronisation → « Envoyer toutes les données de cet appareil ».
   Les autres appareils les reçoivent automatiquement.

### Données et reprise de l'ancienne base

Les données sont dans `fabevent-sync.sqlite`, dans un dossier privé choisi dans cet ordre :
1. `data_dir` de `fabevent/api/fabevent-config.php` s'il existe (`<?php return ['data_dir' => '/chemin/prive'];`) ;
2. `fabevent-prive/`, à côté du dossier du site (hors du web) — sur FABRI.live : `/home/fabrilc/fabevent-prive` ;
3. sinon `fabevent/api/_donnees/` (protégé par un `.htaccess`).

À la première ouverture, si ce dossier n'a pas encore de base, l'**ancienne base** (dossier privé des pages internes,
`fabri-prive/fabevent-sync.sqlite`) y est **copiée une fois** : rien n'est perdu, et FabEvent n'utilise plus
l'ancien emplacement ensuite. `diag.php` indique si cette reprise a eu lieu (`reprise_ancienne_base`).

### Connexion au serveur

- Session de 60 jours par appareil, prolongée à chaque utilisation (cookie limité au dossier `/fabevent/`).
- Si elle disparaît (données du site effacées dans le navigateur, nouvel appareil, mot de passe changé, compte
  désactivé), FabEvent affiche un bandeau « Connexion au serveur FabEvent expirée » avec **Se reconnecter**.
  Les modifications restent sur l'appareil et partent après la reconnexion. En attendant, les mails qui contiennent
  des liens (disponibilités, devis…) ne partent pas, pour que le destinataire ne reçoive jamais un lien « expiré ».
- Rôles : administrateur et entrepôt synchronisent toute la base ; un compte sous-traitant ne reçoit que ses jobs (lieu, horaires, matériel, notes publiques ; jamais les prix ni les notes privées). Il faut relier son compte à sa fiche de l'équipe (Paramètres → Bases et utilisateurs).
- MFA : si le compte a activé le code à 6 chiffres, le serveur le demande aussi.

## Mises à jour automatiques par FTP

Une fois réglé, tu mets en ligne **quand tu le décides**, d'un bouton : GitHub construit le paquet et envoie
**uniquement les fichiers modifiés** dans `fabevent/` sur l'hébergement. Rien ne part tout seul.

1. GitHub → dépôt → **Settings** → **Secrets and variables** → **Actions** → onglet **Secrets** → « New repository secret » :
   - `FTP_SERVER` : l'adresse FTP de l'hébergement (ex. `ftp.fabri.live`) ;
   - `FTP_USERNAME` et `FTP_PASSWORD` : les identifiants FTP.
2. Onglet **Variables** (facultatif — reprends ce qu'utilise FileZilla) :
   - `FTP_PROTOCOL` : `ftps` (défaut, chiffré), `sftp` (si FileZilla se connecte en SFTP, port 22) ou `ftp` ;
   - `FTP_PORT` : seulement s'il n'est pas standard (21 en FTP/FTPS, 22 en SFTP) ;
   - `FTP_DIR` : dossier de FabEvent **tel que FileZilla l'affiche après connexion** (défaut : `www/fabevent`).
     En général un chemin court comme `www/fabevent`, pas `/home/…` ;
   - `FTP_VERIFY_CERT` : `no` seulement si FTPS refuse le certificat de l'hébergeur (nom d'hôte différent).
   - `FABEVENT_URL` : adresse publique de FabEvent (défaut : `https://fabri.live/fabevent`). Sert aux liens envoyés
     par email (mot de passe oublié, invitation, agenda), à la connexion Google / Microsoft / Apple et à la vérification
     après l'envoi. Écrite sur le serveur dans `api/_site.php` ; un `'app_url'` dans `fabevent-config.php` l'emporte.
3. **Mettre en ligne** : onglet **Actions** → « Mettre en ligne (FTP) » → **Run workflow** → branche `main`
   (case « Lancer les tests avant l'envoi » cochée par défaut) → **Run workflow**. Quelques minutes plus tard, c'est en ligne.
   Sur téléphone : appli GitHub → dépôt → Actions → même workflow → Run workflow.

**Avant l'envoi**, GitHub vérifie que rien ne manque dans le paquet : l'application (`index.html`, `sw.js`, `.htaccess`…),
chaque fichier PHP de `api/` (sans erreur de syntaxe) et les modèles de réglages. **Après l'envoi**, il vérifie le site
en ligne : l'application s'ouvre, `api/diag.php` répond en JSON avec les extensions PHP nécessaires (`pdo_sqlite`, `curl`,
`openssl`, `mbstring`) et un dossier de données accessible en écriture, `api/sync.php` répond. En cas de problème,
l'exécution est en rouge avec la cause en clair.

Le `.htaccess` envoyé à la racine de `fabevent/` ajoute des protections du navigateur (pas d'affichage dans le cadre
d'un autre site, types de fichiers respectés) et fait relire la page à chaque ouverture pour que les mises à jour
arrivent tout de suite. Il ne contient rien qui puisse provoquer une erreur chez l'hébergeur (blocs ignorés si le
module Apache manque).

Ne sont jamais envoyés ni supprimés : `api/mail-config.php`, `api/fabevent-config.php` et les données
(`fabevent-prive/` est hors du dossier). Les fichiers de l'application sont remplacés à chaque envoi
(dans `assets/`, les anciens fichiers de build sont retirés).
Les appareils reçoivent la nouvelle version à leur prochaine ouverture de FabEvent.

## Envoi des mails depuis FabEvent

Avec `mail.php`, les devis, factures, bons, plannings et demandes de disponibilité partent **directement** de FabEvent,
pièces jointes comprises (bouton « Envoyer »). Les réponses arrivent à l'adresse de ta société (Paramètres → Ma société).

Les mails partent de **noreply@fabri.live** (par défaut : `noreply@` + domaine du site) et les réponses des
destinataires arrivent à l'adresse « Répondre à » réglée dans Paramètres → Ma société → « Réponses aux mails »
(ex. `nicolas@fabri.live` ; vide = email de la société).

1. Crée la boîte `noreply@fabri.live` chez ton hébergeur (le serveur SMTP doit accepter cette adresse comme expéditeur).
2. Copie `mail-config.example.php` (dans le paquet) en `fabevent/api/mail-config.php` et remplis-le :
   adresse d'expédition, serveur SMTP, port, identifiant et mot de passe de la boîte.
   Sans bloc SMTP, la fonction `mail()` de l'hébergement est utilisée (les mails arrivent moins bien : préfère le SMTP).
3. Vérifie : ouvre un devis → « Envoyer par email » → le bouton « Envoyer » apparaît.

Sans `mail.php` (ou hors connexion), FabEvent propose toujours les autres façons : partage, brouillon .eml, messagerie.

## Mails reçus rangés dans les projets (optionnel)

Une boîte dédiée, par exemple **projets@fabri.live** : mets-la en **Cc** d'un mail, **transfère**-lui un mail ou
**écris**-lui. Le mail devient une note dans le projet correspondant (fiche projet → « Mails reçus ») et ses pièces
jointes vont dans les fichiers du projet.

Le projet est trouvé, dans l'ordre :
1. par son **numéro** dans le sujet (ex. « Re: devis 2026-014 »), dans l'adresse (`projets+2026-014@fabri.live`) ou dans le texte ;
2. par le **client** : une adresse du mail (destinataire, expéditeur, ou celle du mail transféré) est celle d'un contact
   ou d'un de ses interlocuteurs → son projet dont le nom est dans le sujet, sinon son projet en cours ou à venir le plus proche ;
3. sinon le mail attend dans **Emails → Mails reçus à classer** (bulle dans le menu) : tu choisis le projet en un clic.

Seuls les mails envoyés par un compte FabEvent de la base ou par un contact connu sont repris (le spam est ignoré).
Les mails restent dans la boîte (marqués lus). Tant que FabEvent est ouvert quelque part, la boîte est relevée toutes les 2 minutes.

1. Crée la boîte `projets@fabri.live` chez ton hébergeur.
2. Ajoute dans `fabevent/api/mail-config.php` le bloc `'inbox'` (modèle dans `mail-config.example.php`) :
   adresse, serveur IMAP (port 993), identifiant et mot de passe de cette boîte.
3. Vérifie : ouvre **Emails** dans FabEvent → la section « Mails reçus à classer » donne l'adresse. Envoie-toi un mail
   avec `projets@fabri.live` en Cc et le numéro d'un projet dans le sujet : il apparaît dans le projet en moins de 2 minutes.

Facultatif : `'base' => 'principal'` limite le rangement à une base ; `'cronKey' => '…'` (16 caractères ou plus) permet une
relève sans FabEvent ouvert par une tâche planifiée de l'hébergeur : `https://fabri.live/fabevent/api/inbox.php?action=run&key=…`.

## Mes prestations : rappels à la fin de chaque presta (mail + téléphone)

À la **fin prévue** d'une presta, tu es prévenu par **mail** (lien direct vers le formulaire
`https://fabri.live/fabevent/#/prestations/<id>`), par une **notification sur ton téléphone** (même FabEvent fermé)
et dans la **cloche** de FabEvent. Un événement de ton agenda encore « à trier » qui vient de se terminer donne aussi
un rappel « Était-ce une presta ? ». Si la presta n'est toujours pas complétée, **une** relance part le lendemain à 9 h.

Qui envoie quoi :
- **Le serveur** (`api/prestations-cron.php`, tâche planifiée toutes les 5 minutes) : mail + notification push, une
  seule fois par presta (rappels notés dans la base du serveur, table `presta_reminders`), pour les fins passées
  depuis moins de 3 jours. Il lit aussi ton agenda (adresse iCal) pour les événements pas encore importés. Il ne
  modifie jamais tes prestas.
- **L'application** (quand elle est ouverte, toutes les 5 minutes) : relit l'agenda, passe la presta en « À compléter »,
  ajoute la notification dans la cloche et affiche une notification sur l'appareil (si autorisée). Tant que la tâche
  planifiée tourne, elle n'envoie **pas** de mail pour ces rappels (le serveur s'en charge : pas de doublon). Sans tâche
  planifiée, le mail part depuis l'application vers l'adresse de Paramètres → Notifications, mais seulement quand
  FabEvent est ouvert.

Installation :
1. Choisis une clé longue (16 caractères ou plus, ex. `openssl rand -hex 24`) et mets-la dans
   `fabevent/api/mail-config.php` : `'cronKey' => '…'` (à la racine du tableau, ou dans le bloc `'inbox'` : c'est la
   même clé que pour la relève des mails reçus ; `'cronKey'` dans `fabevent-config.php` marche aussi).
2. Chez l'hébergeur (OVH : Hébergement → Tâches planifiées ; cPanel : Tâches Cron), crée une tâche **toutes les 5 minutes** :

   ```
   */5 * * * *  curl -s 'https://fabri.live/fabevent/api/prestations-cron.php?key=TA-CLE' > /dev/null
   ```

   (Si l'hébergeur ne propose qu'une URL à appeler, donne-lui `https://fabri.live/fabevent/api/prestations-cron.php?key=TA-CLE`.)

   **Chez OVH** (hébergement mutualisé), les tâches planifiées n'acceptent ni commande `curl` ni adresse
   (erreur « directories should not contain ':' ») : seulement le **chemin du fichier**. Deux possibilités :
   - **Toutes les 5 minutes (recommandé)** : un service gratuit d'appel d'adresses, par exemple cron-job.org.
     Crée une tâche « toutes les 5 minutes » sur `https://fabri.live/fabevent/api/prestations-cron.php?key=TA-CLE`.
   - **Chez OVH directement** (une fois par heure au plus) : Hébergement → Tâches planifiées → Ajouter,
     commande **`www/fabevent/api/cron-ovh.php`** (le dossier où est FabEvent, sans `https://` ni `?key=`),
     langage PHP 8, fréquence toutes les heures. Ce fichier n'a pas besoin de la clé : OVH lance PHP comme une
     requête web, sans pouvoir donner de clé. Il ne fait au plus qu'un passage toutes les 10 minutes, même appelé
     depuis le web. Les rappels partent avec jusqu'à une heure de retard. Le rapport OVH doit afficher `{"ok":true,…}`.
   Test à la main : l'adresse doit répondre `{"ok":true,"bases":…,"reminders":…}` ; une mauvaise clé répond 403.
3. Dans FabEvent : Paramètres → Mes prestations → adresse des rappels (sinon celle de Paramètres → Notifications).
4. **Sur ton téléphone** : ouvre FabEvent, connecte-toi, puis Paramètres → Mes prestations →
   **« Activer les notifications sur cet appareil »** → autorise → **« Envoyer un test »**.
   - **iPhone / iPad** (iOS 16.4 ou plus) : il faut d'abord, dans Safari, toucher **Partager → « Sur l'écran
     d'accueil »**, puis **ouvrir FabEvent depuis cette icône** (pas depuis Safari) et activer les notifications là.
   - Android (Chrome) et ordinateur (Chrome, Edge, Firefox, Safari) : directement depuis le navigateur.
   - À refaire sur chaque appareil ; « Désactiver » le retire. Un appareil abandonné (abonnement expiré) est écarté
     tout seul par le serveur.

Le serveur crée lui-même ses clés de notification (VAPID) dans le dossier privé des données (`webpush-vapid.json`) :
ne le supprime pas (sinon chaque appareil doit réactiver les notifications). Il faut PHP avec `openssl` et `curl`
(voir `diag.php`).

## Dépannage : la synchro ou les mails ne répondent pas

L'état de la synchro et son message d'erreur exact s'affichent en bas du menu et dans Paramètres → Synchronisation. Pour tester l'API à la main (après connexion à FabEvent dans le même navigateur) :

```
https://fabri.live/fabevent/api/diag.php                           → JSON : PHP, extensions ; chemins, fichiers de api/ et bases seulement pour le super admin connecté (ou avant le premier compte)
https://fabri.live/fabevent/api/auth.php?action=status&ws=principal  → {"session":true|false,"users":true|false,…}
https://fabri.live/fabevent/api/sync.php?action=ping&ws=principal    → {"ok":true,"user":"…","ws":"…"}
https://fabri.live/fabevent/api/mail.php?action=status  → {"ok":true,"mode":"smtp|mail|outbox","from":"…"}
```

- **L'URL de l'API renvoie la page HTML de FabEvent** (et pas du JSON) : c'est la réécriture SPA (ou un `ErrorDocument 404`) qui répond — le dossier `api/` n'est pas atteint à cette adresse. `diag.php` dit en JSON quels fichiers PHP voient réellement dans `api/` ; s'il répond aussi en HTML, le problème est la réécriture elle-même (voir `api-htaccess.example`). FabEvent affiche ce diagnostic (« API non atteinte… ») dans Paramètres → Synchronisation.
- **404** : le dossier `fabevent/api/` n'est pas (ou plus) déposé — reprendre le paquet de l'onglet Actions.
- **Erreur 500 sur tous les scripts** : `_fabevent.php` manque dans `api/` (il est dans le paquet).
- **401** : pas de session FabEvent sur ce navigateur pour cette base — FabEvent affiche « Se reconnecter » ; se connecter avec son compte FabEvent.
- **403** : action réservée au personnel (le compte connecté est un sous-traitant : il ne reçoit que ses jobs).
- **{"error":"storage"}** : `pdo_sqlite` absent, ou le dossier de données (`data_dir` dans `diag.php`) non écrivable par PHP.
- **diag.php en JSON mais une extension à `false`** (`pdo_sqlite`, `curl`, `openssl`…) ou `data_writable: false` : activer l'extension / rendre le dossier écrivable chez l'hébergeur.
- **Mail** : `?action=status` doit répondre ok ; sinon crée `api/mail-config.php` (SMTP recommandé, voir `mail-config.example.php`). Sans SMTP, la fonction `mail()` de l'hébergement est utilisée (livraison moins fiable).
- **App servie depuis une autre origine que l'API** (ex. GitHub Pages + API sur fabri.live) : il faut des en-têtes CORS côté API, en tête de `fabevent/api/.htaccess` :
  `Access-Control-Allow-Origin: <origine exacte de l'app>`, `Access-Control-Allow-Credentials: true`, `Access-Control-Allow-Headers: Content-Type`, et répondre **204** aux requêtes `OPTIONS`. En hébergement direct (`fabri.live/fabevent/`), même origine : rien à faire.
- PHP 8 recommandé, avec `pdo_sqlite`, `curl` et `openssl`.

## Liens des techniciens

`public.php` sert ces pages **sans connexion**, protégées par une clé secrète dans le lien :

- **Demande de disponibilité** : chaque technicien reçoit son lien et répond « disponible / pas disponible », poste par poste.
  La réponse arrive dans FabEvent (pastilles « disponible / pas disponible / en attente » sur le poste).
- **Formulaire d'inscription** : Équipe → « Ouvrir le formulaire d'inscription » donne un lien à envoyer ou à mettre sur ton site.
  Les fiches remplies arrivent dans « Inscriptions à valider ». « Fermer le formulaire » désactive le lien.
- **Agenda en ligne** : Équipe → « Lien agenda » sur une personne copie son lien. Elle s'abonne en un clic
  (Google Agenda, iPhone/Mac, Outlook, ou toute appli qui accepte un agenda « par URL ») : ses postes y arrivent
  tout seuls et se mettent à jour (horaires, lieu, trajet compris). Projet en demande / brouillon / option :
  « [Option] … » (provisoire) ; confirmé : événement confirmé ; annulé ou planning provisoire non communiqué : absent.
  Google actualise les agendas abonnés toutes les quelques heures ; iPhone/Mac selon le réglage de l'abonnement.
  « Désactiver le lien d'agenda » (fiche de la personne) coupe l'ancien lien.
- **Mot de passe oublié** : sur l'écran de connexion de FabEvent, « Mot de passe oublié ? » envoie à l'email du compte
  un lien `public.php?pw=…` (jeton à usage unique, valable 2 h, stocké en SQLite). Le nouveau mot de passe y est haché
  comme dans l'application (SHA-256 `sel:motdepasse`) et écrit dans la table `users` synchronisée : il arrive sur tous
  les appareils à la prochaine synchronisation. Sans serveur, un administrateur redéfinit le mot de passe d'un compte
  dans Paramètres → Utilisateurs (« Mot de passe… »).

## Comment ça marche

- Chaque appareil garde toutes les données et fonctionne **hors ligne** (dépôt sans réseau, camion…).
- Les modifications partent 2 secondes après avoir été faites, puis toutes les 20 secondes, et dès que le réseau revient.
- Si deux appareils modifient la même fiche, la modification la plus récente l'emporte.
- Les numéros (factures, devis, projets) sont attribués par le serveur quand il est joignable : pas de doublon.
  Hors ligne, la numérotation locale prend le relais.
- Chaque base FabEvent (« principal », bases de société…) a ses propres comptes et ses propres données sur le serveur.
- Les données sont dans `fabevent-sync.sqlite`, dans le dossier privé de FabEvent (voir plus haut).
  Sauvegarde ce fichier avec le reste de l'hébergement.

## Ce qui remplace l'Inventaire et la Checklist

| Avant (Rentman) | Maintenant (FabEvent) |
|---|---|
| Checklist importée d'un projet Rentman | Entrepôt → un sous-projet → sortie / retour |
| Checklist depuis un bon PDF / Word / texte | Entrepôt → **Checklists libres** |
| Déclarer perdu (mouvement de stock Rentman, remarque datée) | Bilan du retour → Déclarer perdu (historique daté dans FabEvent) |
| Inventaire, écarts envoyés à Rentman | Inventaire → Appliquer les écarts |
| Codes en plus (fichier codes-….json) | Codes en plus sur l'article ou l'unité (fiche, ou « Associer » au scan) |
| Unité perdue / à réparer / en réparation (remarque Rentman) | État de l'unité + historique, Maintenance → Unités signalées |
| Scanner ZXing (/assets/zxing) | Scanner intégré à FabEvent (même moteur, hors ligne) |

Une fois FabEvent en place, les dossiers `inventaire/` et `checklist/` et le jeton Rentman ne sont plus nécessaires,
et FabEvent ne dépend pas non plus de `interne/`.
