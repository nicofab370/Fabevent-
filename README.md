# FabEvent

Gestion de location de matériel et de prestation technique, inspirée de Rentman mais plus simple.
Application web installable (PWA) qui **fonctionne hors ligne** : les données sont stockées dans le navigateur.

## Lancer

```bash
npm install
npm run dev       # développement : http://localhost:5173
npm run build     # version de production dans dist/ (hébergeable sur n'importe quel hébergement statique)
npm test          # tests unitaires des calculs (TVA, disponibilités, heures sup., Peppol…)
npm run test:e2e  # parcours complet dans un navigateur (nécessite Playwright et Chromium)
npm run test:parallele  # tout en même temps : build unique, parcours découpé en 4 parties, combinaisons en 2, unitaires, sous-traitant, base supprimée (environ 7 min au lieu de 20) ; --tout pour toutes les suites, --parties=3, --max=3
npm run test:parcours  # nouveautés en contexte : import Rentman, catégories, réservations ailleurs, coût et heures des techniciens
npm run test:calculs  # montants de bout en bout : Finances = devis sur chaque projet, offert, autoliquidation, TVA 6 %, Peppol, acompte et avoir partiel, paiements, rappel, sous-location
npm run test:affichage  # chaque page, fiche, onglet et fenêtre, sur téléphone et sur ordinateur (long : environ une heure)
npm run test:combinaisons  # base vide, tablette, petit téléphone, thème sombre, textes très longs, menus, rechargement direct, rôles restreints, retour arrière
npm run test:securite  # tentatives d'attaque sur le serveur et injection de code dans chaque champ de l'application
```

**Interface** : thème clair et coloré inspiré des outils de planification modernes (menu latéral blanc, bleu vif pour les actions, statuts en cases de couleur pleine, cartes du tableau de bord à bandeau bleu, groupes à liseré de couleur, planning en pastilles pastel), police Inter embarquée (aucun appel externe, fonctionne hors ligne), thème clair ou sombre selon l’appareil. Toutes les couleurs sont des variables CSS en tête de `src/styles.css` (`--accent`, `--band`, `--side`, `--bg`…).

**Paramètres en sous-menus** : Ma société (en-tête, dépôts, propriétaires), Matériel et équipe (codes, champs personnalisés, fonctions et tarifs, postes, types de projet), Facturation (moments, tarification), Réglages avancés (notifications, devis en ligne, séries, mails, rôles, webhooks…), Synchro et sauvegardes (avec la version), Imports Rentman, Bases et utilisateurs (super admin, démo, bases, comptes), Assistant IA. Un seul bouton « Enregistrer » pour les quatre premières rubriques : passer de l'une à l'autre garde ce qui a été modifié.

**Sécurité** (vérifiée par `npm run test:securite`, qui joue l'attaquant) :
- **Bases étanches** : une session ouverte sur une base ne lit ni n'écrit dans une autre, même en visant l'autre base dans le corps de la requête.
- **Rôles** : un magasinier ou un sous-traitant ne change ni son rôle ni la fiche d'un autre, et ne supprime aucun compte. Le magasinier écrit son travail (matériel, sorties, inventaire, transferts, étiquettes, numérotation) mais ni les documents (devis, factures), ni les coûts, ni l'équipe, ni les réglages de la société (IBAN, gabarits, mails) ; le sous-traitant n'écrit que sa propre fiche et ne reçoit que ses jobs. Les mots de passe (empreintes) et secrets MFA des autres ne sont jamais envoyés aux appareils. Un administrateur ne choisit le mot de passe que d'un utilisateur propre à sa base : jamais celui d'une personne qui a déjà un compte ou une fiche dans une autre base.
- **Mots de passe** : 8 caractères minimum ; 10 essais ratés par quart d'heure, par adresse IP et par compte visé (quelle que soit l'adresse de l'attaquant) ; mot de passe d'un devis en ligne limité de la même façon.
- **Liens envoyés par email** (mot de passe oublié, invitation, agenda) : construits sur l'adresse du serveur (`'app_url'` dans `api/fabevent-config.php` si elle est renseignée), jamais sur l'en-tête de la requête qu'un attaquant choisit. Demandes limitées (pas d'avalanche d'emails), même réponse que le compte existe ou non.
- **Autres sites** : cookies de session HttpOnly et SameSite ; les actions n'acceptent que des requêtes JSON (un formulaire piégé sur un autre site est refusé) ; la connexion Google / Microsoft / Apple ne renvoie son code qu'à l'adresse de FabEvent (`FABEVENT_APP_ORIGIN`, sinon `'app_url'` ou l'adresse du serveur), exige un email vérifié chez le fournisseur et ne contourne pas la double authentification.
- **Injection de code** : tout texte saisi est affiché comme du texte (pages, documents, étiquettes, pages publiques) ; les gabarits HTML des documents sont nettoyés (balises actives, `on…=`, liens `javascript:`, contournements connus). Le test place du code dans chaque champ de chaque fiche et vérifie que rien ne s'exécute.
- **Serveur** : les fichiers relayés depuis Rentman sont toujours téléchargés, jamais exécutés ; la recherche de fiches techniques n'atteint jamais le réseau local ni le serveur lui-même (chaque redirection est vérifiée, l'adresse IP est figée) ; `diag.php` ne montre les chemins et les bases qu'au super admin (ou avant le premier compte). Après la suppression de toutes les bases, personne ne peut « créer le premier compte » sans le code d'installation, et une base supprimée ne se recrée que par le super admin.
- Limite connue : les mots de passe sont hachés en SHA-256 salé (calcul identique hors ligne sur l'appareil). Si la base du serveur était volée, un mot de passe court se devinerait plus vite qu'avec un hachage lent : choisis des mots de passe longs.

**Version** : le n° de version de FabEvent est le **n° de la pull request GitHub** fusionnée (ex. `v39` = PR #39), affiché dans Paramètres et en bas du menu.

## Utilisateurs, rôles et multi-sociétés

**Comptes locaux** (Paramètres → Utilisateurs, admin seulement) : la base se verrouille par un écran de connexion (mot de passe haché SHA-256 salé, jamais stocké en clair). Trois rôles :
- **Administrateur** : tout.
- **Entrepôt** : entrepôt (préparation des sorties/retours), checklists, inventaire, transferts, pénuries, liste du matériel avec **ajout et modification d'équipements mais sans les prix** (réservés à l'admin).
- **Sous-traitant** : lié à une personne de l'équipe ; il se connecte et arrive sur **Mes jobs** : pour chaque projet où il a un poste, ses horaires, le lieu (adresse, itinéraire, accès et parking, électricité, contact sur place), le matériel prévu (désignation et quantité), les **notes publiques**, ses collègues et les véhicules ; plus **Mon planning** (calendrier filtré sur ses jobs). Jamais de prix, de coût, de client, de note privée, de mail ni d'autre projet : avec le serveur, `sync.php` ne lui envoie que cette vue, nettoyée (`server/_soustraitant.php`), recalculée à chaque changement (un poste retiré disparaît de son appareil).
- **Notes publiques / privées** (fiche projet) : les notes publiques (et les notes imprimées sur la feuille de route ou le bon de sortie, ou cochées « Visible par l'équipe ») sont vues par l'équipe et les sous-traitants ; les **notes privées** restent au bureau, avec les **mails reçus** du projet.

Les comptes sont synchronisés avec la base (`users` dans la synchro) : mêmes identifiants sur tous les appareils de la société.

**Connexion au serveur** : le serveur (`api/auth.php`) vérifie les **comptes FabEvent** eux-mêmes (mot de passe, code MFA si activé) et ouvre une session de 60 jours par appareil. FabEvent ne dépend d'aucune autre partie du site (pas de pages internes) : le dossier `fabevent/` fonctionne seul.

**Plusieurs sociétés sur le même serveur** : chaque base (Paramètres → « Nouvelle base pour une autre société ») a ses propres comptes et ses propres données côté serveur ; une session ouverte sur une base ne donne pas accès aux autres. Pour séparer complètement, une install par société (dossier de données distinct : `data_dir` dans `api/fabevent-config.php`).

**Connexion externe (Google / Microsoft / Apple)** : si un serveur `oauth.php` est déployé à côté de `sync.php`, l'écran de connexion propose les boutons des fournisseurs configurés. Déroulement : popup → fournisseur (state + PKCE) → retour serveur → code à usage unique → profil vérifié renvoyé à l'application, qui rattache le compte local **par email** (un email inconnu crée un compte désactivé, à valider par un admin). Config serveur (variables d'environnement, HTTPS obligatoire) :
- Google : `FABEVENT_OAUTH_GOOGLE_CLIENT_ID` / `FABEVENT_OAUTH_GOOGLE_CLIENT_SECRET` (redirect autorisé : `https://<hôte>/fabevent/api/oauth.php?action=callback&provider=google`)
- Microsoft : `FABEVENT_OAUTH_MICROSOFT_CLIENT_ID` / `_SECRET` (+ `_TENANT`, `common` par défaut)
- Apple (Sign in with Apple) : `FABEVENT_OAUTH_APPLE_CLIENT_ID` (Service ID), `_TEAM_ID`, `_KEY_ID`, `_PRIVATE_KEY` (contenu du `.p8` ou chemin du fichier)
- `FABEVENT_APP_ORIGIN` : origine(s) de l'app autorisée(s) pour le retour (ex. `https://nicofab370.github.io`, plusieurs séparées par des virgules), sinon l'adresse `'app_url'` de `api/fabevent-config.php`, sinon l'adresse du serveur. Jamais une autre origine. L'email doit être vérifié chez le fournisseur ; pour Microsoft, indiquer l'annuaire de la société (`FABEVENT_OAUTH_MICROSOFT_TENANT`) : avec `common`, la connexion est refusée faute d'email vérifié. Un compte protégé par MFA n'ouvre pas de session par ce biais (mot de passe + code).

**MFA (double authentification)** : Paramètres → Utilisateurs → « Activer MFA » sur un compte : QR code `otpauth://` à scanner (Google Authenticator, Microsoft Authenticator, Authy…) + confirmation par un premier code. Ensuite, chaque connexion demande le code à 6 chiffres (TOTP RFC 6238, fenêtre ±30 s) après le mot de passe. L'admin peut réinitialiser ou désactiver le MFA d'un compte.

**Mon compte (menu de l'avatar)** : un clic sur l'avatar en haut à droite ouvre le menu du compte connecté : nom, email, rôle et base ; **Mon profil** (nom affiché ; si le compte est relié à une personne de l'équipe, **Ma fiche technicien** : nom sur les plannings, téléphone, email de contact, ville, contact d'urgence, date de naissance, permis, statut, société, n° TVA, IBAN — jamais ses tarifs ; un non-administrateur envoie ses changements « à relire » dans Équipe, comme par le lien « ma fiche ») ; **Changer le mot de passe** (l'actuel est demandé, 8 caractères min. ; avec le serveur, le nouveau vaut pour toutes ses bases, cet appareil reste connecté et les autres doivent se reconnecter) ; **Double authentification** (activer, réinitialiser ou désactiver son MFA) ; **Déconnecter mes autres appareils** (avec le serveur) ; **Se déconnecter**. Serveur : `auth.php?action=password {current, password}`, `?action=my_person` (GET/POST, sa fiche) et `?action=logout_others`.

**Mot de passe oublié** : sur l'écran de connexion, « Mot de passe oublié ? » envoie à l'email du compte un lien de réinitialisation via `public.php` (`POST ?action=reset_request {email}` → lien `?pw=<jeton>`, jeton à usage unique valable 2 h en SQLite, même config mail que `mail.php`). Le nouveau mot de passe est haché comme dans l'app (SHA-256 `sel:motdepasse`) et écrit dans la table `users` synchronisée : il arrive sur tous les appareils à la prochaine synchro (l'écran de connexion se resynchronise tout seul). Sans serveur configuré, un administrateur redéfinit le mot de passe d'un compte dans Paramètres → Utilisateurs (« Mot de passe… »).

**Comptes et bases (serveur FabEvent)** : les comptes sont séparés des bases. Un compte = un email et un mot de passe, pour toutes ses bases ; ses bases sont celles où son email a été ajouté comme utilisateur. À la connexion, elles s'ouvrent toutes (sélecteur « Base : … » en haut du menu), et une base ajoutée plus tard apparaît d'elle-même, sans se reconnecter. Un compte sans aucune base voit un accueil simple (« Aucune base ne t'est encore attribuée », bouton « Vérifier à nouveau »). **Super admin** (l'administrateur du serveur, **une seule personne** : celui de `'super_admin' => ['email' => …, 'password' => …]` dans `api/fabevent-config.php`, qui se connecte toujours, même quand le serveur n'a plus aucune base, et crée les bases depuis son accueil ; sinon les emails de `'super_admins'`, sinon le premier administrateur de la base principale, retenu une fois pour toutes — un administrateur ajouté plus tard à la base principale ne le devient pas). Il a sa fiche **Super admin** en haut des Paramètres, invisible pour tous les autres : onglet **Bases** (chaque base, ses comptes et leur rôle ; créer une base et l'attribuer à un email ; ajouter un compte à une base par email, avec invitation ; changer son rôle ; le retirer ; renvoyer une invitation ; **supprimer une base du serveur**, définitif, en tapant son identifiant, y compris la base par défaut « principal » ; le super admin reste administrateur du serveur) et onglet **Comptes** (chaque personne, ses bases et ses pouvoirs dans chacune, MFA, invitation en attente ; attribuer une base, changer un rôle, retirer d'une base). Le contenu des bases (projets, clients, matériel…) reste invisible pour lui. Garde-fous : le dernier administrateur d'une base ne peut pas être rétrogradé ni retiré, et le super admin reste administrateur de la base principale. **L'administrateur d'une base** ajoute ses propres utilisateurs par email (Paramètres › Utilisateurs de cette base, sans mot de passe) et peut supprimer sa base du serveur. Un nouvel utilisateur reçoit une **invitation** par email : un lien (7 jours) pour créer son mot de passe s'il n'a pas encore de compte, sinon un simple message (la base apparaît dans son compte). Les appareils d'une base supprimée effacent leur copie à la synchronisation suivante. **Base supprimée puis recréée sous le même nom** : chaque création donne à la base une nouvelle « génération » ; un appareil qui avait encore l'ancienne copie (sans s'être synchronisé entre la suppression et la recréation) la remplace par la nouvelle base à sa synchronisation suivante, et le serveur refuse les modifications envoyées depuis l'ancienne copie : rien de l'ancienne base (équipe, matériel, projets…) ne réapparaît. Sécurité : seul le titulaire change le mot de passe et le MFA de son compte (l'administrateur d'une autre base ne peut ni prendre un compte ni lui imposer un MFA) ; un ancien compte (mot de passe enregistré dans chaque base) devient compte global à sa première connexion si ses mots de passe concordent, sinon « Mot de passe oublié ». Sans serveur, les bases restent locales à l'appareil comme avant (« Supprimer » n'efface que l'appareil).

Côté client, une « base » = un espace de travail local (Paramètres › Bases et utilisateurs : créer/ouvrir/supprimer, y compris la base par défaut « principal » ; s'il n'en reste aucune, une base vide est recréée) ; chaque base a sa société (Paramètres → Ma société) et éventuellement sa propre synchro. **« Nouvelle base pour une autre société… »** crée une base 100 % isolée : IndexedDB séparée, comptes utilisateurs séparés, adresse de synchro propre par base, et côté serveur un espace dédié (`<espace-login>/<nom-de-base>` — les deux bases ne se voient jamais, même sur la même install). Les sous-traitants d'une société n'ont un compte que dans l'espace de cette société.

## Fonctionnalités

**Projets** — fiche organisée en onglets, sur le modèle du « projet standard » de Rentman :
- *Général* : nom, type (avec couleur), statut, numéro, référence externe, client et personne de contact, lieu (itinéraire),
  avancée du projet, résumé du planning, tâches, notes, fichiers joints, bons de sortie et feuilles de route.
- *Planning* : tous les sous-projets et leurs créneaux. *Équipement* : groupes (par type, emplacement ou jour) rattachés à des créneaux.
- *Équipe & transport* : postes et véhicules par créneau, disponibilités, envoi du planning à chaque personne.
- *Coûts supplémentaires* (refacturés ou non, bon de commande), *Finances & documents* (marge par catégorie, déjà facturé),
  *Sous-locations & commandes*, *Registre* (historique des modifications).
- Projets découpés en **sous-projets** (une salle, une scène, une zone, un jour…), chacun avec son matériel, son équipe et ses véhicules. Duplication d'un sous-projet.
- **Horaires par sous-projet** : montage, Prestation J1, J2… La première prestation a lieu le même jour que le montage ; chaque bloc se décale de ±1 jour d'un clic., démontage. Le matériel est bloqué du premier au dernier créneau ;
  seuls les jours de prestation sont facturés (une fin de soirée après minuit compte pour la veille). Les postes de l'équipe se rattachent à un créneau.
- Statuts, duplication de projet, interlocuteur client.
- Onglet Finances : chiffre d'affaires, coûts (personnel, sous-locations, consommables, frais divers), marge.

**Matériel et stock**
- Catalogue, catégories, kits, accessoires ajoutés automatiquement (gratuits ou facturés) — proposés **à cocher** lors de l'ajout dans un projet (tous cochés par défaut).
- Fiche produit : modification **directement dans la page** (plus de fenêtre séparée) ; **autres codes (alias)** reconnus au scan (ancienne étiquette, référence fournisseur…).
- Location (prix/jour × coefficient de durée) ou consommable (vendu à la pièce, déduit du stock quand le projet est terminé).
- Suivi par numéro de série en option, frise de disponibilité sur 4 semaines, alertes de manque.
- Lignes en option sur le devis (hors total).

**Entrepôt**
- Préparation et retour par scan (douchette USB ou caméra du téléphone sur Chrome Android) ou par comptage.
- Détection des manquants au retour, déclaration de casse (crée une réparation).
- **Listes de colisage par date de départ** (montage), marquées « préparées » puis « chargées ».

**Sous-location** : depuis un manque en un clic, bon de commande, email au fournisseur. Une fois confirmée, elle compte dans les disponibilités.

**Maintenance** : réparations (le matériel est indisponible tant qu'elles sont ouvertes) et contrôles périodiques.

**Documents figés et versionnés** (rien n'est jamais écrasé)
- Devis, facture d'acompte, facture (acomptes déduits automatiquement ; un avoir partiel sur un acompte ne réduit que sa part), avoir, bon de sortie, feuille de route sans prix.
- **Reste à payer** : un seul calcul partout (fiche de la facture, tableau de bord, export comptable, factures échues, rappels) : total TTC, moins les acomptes déduits, les avoirs émis sur la pièce et les paiements reçus.
- **TVA par taux** : un article à taux particulier (6 %…) donne le détail de la TVA par taux sur le document (remises réparties au prorata), le même total dans l'onglet Finances, et une remise par taux dans le fichier Peppol (règles EN 16931). Les Finances suivent aussi le régime du projet (autoliquidation, export : TVA 0) et le projet offert (0 €, coûts conservés).
- Impression / PDF, export HTML, email, **export Peppol BIS 3.0 (UBL)** pour les factures et les avoirs.
- **Ordre des salles personnalisable par document** : sur la page du document, « Ordre des salles » déplace chaque sous-projet (↑ / ↓, ou réinitialiser à l'ordre du projet) ; l'ordre choisi s'affiche, s'imprime, s'exporte (PDF / HTML / XML Peppol) et s'envoie tel quel, sans changer les montants.
- **Récap de facturation par projet** (Export comptable, carte « Ce qui est facturé par projet ») : total HT, déjà facturé (factures + acomptes, avoirs déduits), reste à facturer ; en rouge quand **l'évènement est passé** et qu'il reste à facturer, avec bouton « Facturer le reste » ; les projets offerts sont listés à 0 €.
- **Projets offerts (gratuits)** : case « Projet offert (gratuit) » à la création ou dans l'onglet Général du projet (badge « offert » dans la liste) — les devis/factures générés sont à **0 €** avec la mention « Projet offert » sur le document.
- **Devis acceptables en ligne** : bouton « Lien d'acceptation en ligne » (lien public `public.php?d=…`) — le client voit le montant TTC
  et accepte / refuse ; accepté = document « accepté » et projet confirmé (comme un accepté saisi à la main).
- **Groupes d'options au choix du client** : une ligne « en option » peut porter un **groupe d'options** (ex. « Son », « Levage ») ; le devis
  groupe les options, et sur le lien public le client choisit **une option par groupe** (radios) — les options retenues sont enregistrées
  sur le devis (`acceptedOptions`) et passent en lignes facturées dans le projet.

**Transport chiffré à la distance** : distance dépôt → lieu calculée automatiquement (OpenStreetMap, connexion requise) ou saisie à la main ;
prix d'un véhicule = forfait journalier × jours + km (distance × 2 × allers-retours) × prix au km (par véhicule ou par défaut).

**Dépôts et transferts** : plusieurs dépôts, stock par dépôt, dépôt de départ par projet, transferts définitifs ou temporaires
(proposés automatiquement en cas de manque), bon de transfert.

**Modèles de documents** : deux couleurs (principale + secondaire contrastante pour les titres de section), sections affichables choisies par type de document ; style commun éditable en HTML (en-tête, mise en page, pied de page, CSS) avec une liste de variables
cliquables ({{client.nom}}, {{total.ttc}}…) et de blocs générés ({{bloc.salles}}, {{bloc.totaux}}…) ; titre et textes par type de document ;
options d'affichage (couleur, police, colonnes, lignes à 0 €) ; aperçu en direct. Le modèle est figé dans chaque document émis.

**Équipe et véhicules** : postes, tarif facturé / coût, indisponibilités, conflits, agenda personnel `.ics`.

**Planning** mensuel et export `.ics` avec lien direct vers chaque projet. Clic sur un jour : « + Rendez-vous » ou « + Projet » pré-rempli à cette date.

**Recherche globale** (Ctrl+K / Cmd+K) : projets, matériel (articles et unités), contacts, personnes, documents — Entrée ouvre le résultat.
**Badges d'alerte** dans le menu : pénuries, retours en retard, contrôles à venir, postes à pourvoir.

**Comptabilité et rapports**
- Toutes les factures d'une période en un seul PDF, journal des ventes en CSV.
- Chiffre d'affaires par mois, meilleurs clients, matériel le plus rentable et taux d'utilisation.

**Facturation belge** : régimes de TVA (normal, autoliquidation UE, exonéré, hors UE) par client ou par projet, avec mention légale ;
communication structurée +++…+++ et QR code de virement sur les factures (le bloc paiement est toujours imprimé, même sur les anciens modèles personnalisés) ; factures échues et rappels de paiement (3 niveaux) ;
remises par défaut du client.

**Planning avancé** : décaler un projet (durée ou nouvelle date), modèles de projet, projets récurrents.

**Matériel** : étiquettes imprimables (planches A4, rouleau), articles de remplacement proposés en cas de manque,
archivage, photos, inventaire par scan avec mise à jour du stock, valeur du parc.
Scan de l'étiquette **article** sur une ligne sérialisée : s'il n'y a **qu'une seule unité**, elle est comptée d'office ;
s'il y en a **plusieurs**, un sélecteur propose de choisir laquelle a été scannée.
Dans l'inventaire d'un kit, les articles à numéro de série se comptent aussi à la main (+ / −, ou en touchant le numéro de l'unité).

**Étiquettes** : 11 formats standard (planches A4 de 8 à 65 étiquettes, rouleaux 50 × 25, 62 × 29, 57 × 32, 102 × 51 mm,
drapeau pour câble) et 6 mises en page : QR à gauche, QR au-dessus, QR seul, code-barres Code 128 pour douchette,
texte en grand, drapeau pour câble. Modèles personnels : taille, colonnes, lignes, marges, espaces, champs imprimés et
leur ordre (nom, code, n° de série, catégorie, emplacement, contenu, société), taille du texte, cadre et texte libre, avec un aperçu
à taille réelle. Les modèles sont enregistrés dans les paramètres (synchronisés). « Commencer à l'étiquette n° » réutilise une planche entamée.

**Fichiers** : PDF, images et textes joints s'ouvrent dans FabEvent (aperçu page par page, aussi sur iPhone), sans téléchargement.

**Postes et techniciens** :
- **Listes de postes préétablies** avec leur tarif client prévu (« Enregistrer ces postes comme liste », puis « Ajouter cette liste » dans un autre projet). Le coût client prévu s'affiche par sous-projet.
- Les postes sans technicien sont mis en évidence (bandeau, compteur).
- **Tarifs d'un technicien selon la fonction** (vidéo, son, road…).
- **Envoi du planning à tous**, provisoire compris si souhaité. FabEvent retient ce qui a été envoyé, signale les horaires de début et de fin changés depuis (« à renvoyer »), et le mail les marque « MODIFIÉ ».

**Coûts supplémentaires** : fournisseur en texte libre, imprimé sur les devis/factures et le bon de commande quand il est renseigné (absent des documents s'il est vide), montants saisis HTVA ou TVAC.
**Documents du projet** : le plus récent de chaque type, les anciens avec « Plus anciens ».

**Téléphone** : boutons et champs à la taille du doigt, textes sur plusieurs lignes, grands tableaux en fiches.
Audit automatique de chaque page sur téléphone (390 px) et sur ordinateur (1400 px) : `npm run test:mobile` (rapide) ou `npm run test:affichage` (complet : aussi chaque fiche, chaque onglet et chaque fenêtre ouverte par un bouton, texte coupé et erreurs JavaScript).

**Icônes** : un seul jeu d'icônes dessinées au trait (SVG, `src/components/Icon.tsx`), à la couleur et à la taille du texte ; aucun emoji dans l'interface.

**Mails depuis la plateforme** : devis, factures, bons, plannings, demandes de dispo partent directement de FabEvent. Feuille de route et bon de sortie : envoyés aux techniciens concernés, pas au client. Destinataires : ceux liés au projet (client, lieu, équipe) proposés d'abord. Planning : un mail à chacun, ou un seul email commun (un .ics par personne). avec leurs
pièces jointes (serveur `mail.php` sur l'hébergement, SMTP). Destinataires depuis le carnet d'adresses (contacts, interlocuteurs,
services, techniciens), copie, **modèles de mail par type** (Modèles → Mails, ou « Enregistrer comme modèle » : les noms, dates
et montants deviennent des variables). Sans serveur : partage, brouillon .eml ou messagerie.

**Mails reçus rangés dans les projets** (optionnel, `inbox.php`) : une boîte dédiée (ex. `projets@fabri.live`, bloc `'inbox'` de
`mail-config.php`) que tu mets en Cc, à qui tu transfères ou écris un mail. Le serveur la relève par IMAP (sans extension PHP),
range chaque mail dans le projet dont le numéro est dans le sujet, l'adresse `projets+NUMÉRO@` ou le texte, sinon dans le projet
en cours du client reconnu par une adresse du mail (y compris celle d'un mail transféré) ; les pièces jointes vont dans les
fichiers du projet. Sinon : « À classer » dans Emails (bulle dans le menu). Lecteur liste + mail ouvert (non lus en gras,
pièces jointes ouvertes dans FabEvent) dans la fiche projet et dans Emails (onglets « À classer » / « Triés », déplacer vers un
autre projet) ; une alerte (cloche, et email si réglé) pour chaque mail reçu, rangé ou non. Seuls les comptes FabEvent et les
contacts connus sont repris. Détails : `docs/deploiement-fabri.md`.

**Rappels des tâches** : la veille et le jour même (réglable), puis en retard, dans la cloche et par email (à toi et à la
personne chargée de la tâche) ; récap du matin envoyé par le serveur même FabEvent fermé (`cron.php`, tâche planifiée de
l'hébergeur) ; notifications sur le téléphone / l'ordinateur (Web Push, `push.php`, sans bibliothèque ; iPhone : FabEvent
ajouté à l'écran d'accueil). Détails : `docs/deploiement-fabri.md`.

**Équipe** :
- **Formulaire d'inscription public** (lien `public.php?s=…`, fiches « à valider ») et **lien « ma fiche » par personne** (`public.php?m=…`) :
  le technicien met à jour lui-même ses coordonnées, fonctions et tarif ; les changements arrivent « à relire » (garder, ou annuler pour revenir aux valeurs d'avant).
- « Demander les dispos » sur un ou plusieurs postes : chaque technicien reçoit un lien et répond en un clic, poste par poste.
  La réponse revient sur le poste (en attente, disponible, pas disponible, avec son mot), et on peut aussi la noter à la main.
- Les personnes disponibles sont proposées en premier.
- « Attribuer » envoie au technicien les détails du poste par mail : lieu, adresse, horaires, contact sur place, agenda .ics.
- « Remplacer » : un technicien confirmé qui n'est plus disponible est noté « pas dispo », prévenu, puis remplacé.
- **Formulaire d'inscription** public pour ajouter des techniciens à la base (fiches à valider).

**Devis** : les options dans une section à part, avec leur total. **Feuille de route** : contacts du client et du lieu.
**Projet** : client et lieu modifiables depuis leur champ (bouton Modifier), distance calculée depuis l'adresse du dépôt, suppression
d'un sous-projet (avec avertissements). **Liste de sortie** libre → « Créer un projet avec cette liste ».

**Import du devis d'un fournisseur** (fiche d'une sous-location, « Importer le devis du fournisseur ») : PDF, Word, Excel, CSV ou texte, lu sur l'appareil (sans IA, rien n'est envoyé). FabEvent reconnaît le fournisseur parmi les contacts (nom ou n° de TVA ; sinon il propose de le créer — jamais ton propre nom ni le client du projet), la période de location, le n° du devis, les lignes (quantité, désignation, référence, coût total HT ; en-têtes de colonnes en français, néerlandais ou anglais, ou lignes « 2 x … 45,00 ») et contrôle la somme avec le total HT annoncé. Chaque ligne est associée à la ligne de la sous-location qui lui ressemble (manque du projet) ou ajoutée ; tout est modifiable avant « Appliquer », et le devis peut être joint aux fichiers du projet. Un PDF scanné (image) n'est pas lisible.

**Fiche publique du matériel (QR)** (Matériel › Étiquettes, case « QR = lien vers la fiche publique ») : le QR de l'étiquette ouvre, avec l'appareil photo de n'importe quel téléphone et **sans connexion**, la fiche de l'article servie par `public.php?f=<clé de la base>&c=<code>` : photo, désignation, code (et n° d'unité, avec un avertissement si elle est hors service), **colisage** (contenu fourni, composants du kit, accessoires ajoutés d'office, poids, dimensions et volume, rangement par caisse, consommation), **informations d'utilisation** (champ dédié de la fiche article) et **documents** joints à l'article (notice, fiche technique… : PDF et images s'ouvrent, le reste se télécharge). Jamais de prix, de client, de projet, d'emplacement ni de notes internes. Il faut une base synchronisée avec un serveur ; sans serveur, le QR ouvre la fiche dans FabEvent. Le scanner FabEvent lit les deux sortes de liens.

**Étiqueteuse Brother PT-P750W** (Matériel › Étiquettes, format « ruban TZe ») : QR du code interne (ex. `F-S-0010-03`
pour une unité) + code + nom, sur ruban de 6 à 24 mm.
- *Impression directe en USB* (WebUSB : Chrome / Edge sur macOS, Linux, ChromeOS, Android avec câble OTG) : FabEvent
  suit la *Raster Command Reference PT-E550W/P750W/P710BT v1.01* de Brother. Il lit d'abord le statut (largeur du ruban,
  erreurs) et refuse d'imprimer si quelque chose ne va pas. Les étiquettes partent une par une : la suivante n'est envoyée
  qu'après le statut « impression terminée », sinon tout s'arrête.
  - zone imprimable officielle par ruban (12 mm : 70 points centrés) ;
  - marge d'avance de 2 mm et lignes compressées de 17 octets au plus ;
  - coupe de chaque étiquette, avec demi-découpe et impression chaînée en option ;
  - bouton « Étiquette d'essai » ;
  - la machine sort toujours au moins 24,5 mm de ruban (position du coupe-ruban).

  Le bouton Editor Lite doit être éteint.
  Sous Windows, le pilote Brother garde la machine : installer WinUSB avec Zadig, ou utiliser l'impression via le pilote.
- *Depuis l'article* (avec le **choix du modèle**, comme sur la page Étiquettes : mes modèles, planches, rouleaux, PT-P750W, Dymo ; aperçu sur l'article) : « Imprimer l'étiquette » sur la fiche, « Étiquette » sur chaque unité, et « Enregistrer et
  imprimer l'étiquette » dans la modification (aussi à la création) : choix des unités et du nombre d'exemplaires.
- *Image PNG au format exact du ruban* (180 dpi) pour l'app Brother iPrint&Label (iPhone, Wi-Fi Direct) ou P-touch Editor.
- *Impression via le pilote Brother* (page au format longueur × largeur du ruban).

**Sous-traitants et marge** : le client paie la fonction (catalogue de tarifs dans Paramètres), quel que soit le prestataire ;
chaque technicien ou sous-traitant a son propre coût, qui ne joue que sur la marge (affichée poste par poste, candidats triés par coût).

**Sociétés de sous-traitance** : chaque technicien externe peut être rattaché à sa société ; bons de commande RH regroupés
par fournisseur (impression, email), coûts par fournisseur dans les finances. Planification **provisoire ou finale** des postes
(seuls les postes finals sont envoyés aux techniciens).

**Documents en français, néerlandais ou anglais** selon le client ou le projet. **Facture d'un sous-projet** (facture partielle),
la facture finale excluant les sous-projets déjà facturés. **Champs personnalisés** (projets, contacts, matériel) utilisables dans les documents,
**étiquettes** et filtres, **rendez-vous** hors projet dans le planning, **export CSV** de toutes les listes, **modification groupée** du matériel (les informations communes aux articles cochés sont pré-remplies, seules celles qu'on change sont appliquées : catégorie, dépôt, type, prix ou variation en %, prix d'achat, valeur de remplacement, poids, contrôle, emplacement, archivage, étiquettes à ajouter ou retirer, photo, contenu fourni, notes, champs personnalisés).
Filtre **par dépôt** dans la liste du matériel et dans « + Matériel » d'un projet (seul le matériel présent dans ce dépôt, disponibilité calculée dans ce dépôt). Les filtres de catégorie regroupent les catégories en double (même nom et même chemin, créées par deux imports ou deux appareils) et proposent « Sans catégorie ».

**Catégories sur autant de niveaux qu'on veut** (Son › Micro › Sans fil › Main…) : dans « Catégories », « + » ajoute une sous-catégorie à n'importe quel niveau, « Dans » la déplace sous une autre, les branches se replient ; **remanier après coup** : glisser une catégorie par sa poignée sur une autre pour la ranger dessous (ou sur la zone du haut pour en faire une catégorie principale), cocher plusieurs catégories pour les déplacer d'un coup, ou « Fusionner dedans » pour réunir des doublons (le matériel et les sous-catégories suivent) ; supprimer une catégorie fait remonter son matériel et ses sous-catégories d'un niveau. Filtrer sur une catégorie montre aussi tout ce qui est dessous ; les choix de matériel d'un projet ont une ligne de pastilles par niveau. L'import Rentman garde les dossiers imbriqués tels quels. **Parcourir** (à gauche de la liste du matériel) : un niveau principal par **propriétaire** (Mon matériel, puis le matériel de chaque propriétaire) ou par **dépôt**, puis les catégories, sous-catégories… avec le nombre d'articles ; ce niveau principal n'est pas une catégorie à créer, il vient de qui possède le matériel et d'où il se trouve. Filtre « Propriétaire » dans la barre de recherche.
**Kit fixe (caisse montée) dans un projet** : c'est la caisse qui est réservée et dont on vérifie la disponibilité ; les lignes de son contenu affichent « dans la caisse » et ne comptent pas en manque, et dans le détail de disponibilité d'un composant, la part bloquée dans les caisses apparaît comme « dans les kits fixes » (et non « réparation / transfert »).

**Matériel ajouté à un projet rangé dans sa catégorie** : un article ajouté à un sous-projet va dans le groupe de sa catégorie principale (Son, Lumière…), créé au besoin, donc dans la bonne section du devis ; le « groupe par défaut » d'un article reste prioritaire. Pareil pour le matériel ajouté par une IA (outil `ajouter_materiel`, qui renvoie le groupe).
**Dépôts et propriétaires** : la disponibilité compte tous les dépôts ensemble ; un projet ne choisit plus de dépôt et aucun transfert n'est nécessaire pour qu'un article soit disponible. Sur la fiche d'un article en vrac, le stock se donne en **lots** : combien, où (dépôt) et à qui (moi ou un propriétaire), par exemple « 24 Dépôt Liège à moi · 2 Dépôt Namur à moi · 6 Dépôt Namur à Paul » ; pour le matériel suivi par n° de série, chaque unité a son dépôt et son propriétaire. **Liste de sortie** : pour chaque ligne qui ne vient pas entièrement de chez moi, elle indique où aller chercher (« 6 Dépôt Liège + 2 Dépôt Namur », avec ce qui est à un propriétaire) : d'abord le dépôt principal, puis les autres dépôts dans l'ordre des Paramètres, et dans chaque dépôt mon matériel avant celui des propriétaires ; vue « Par lieu » dépôt par dépôt. **Regrouper chez moi** (bouton de la liste de sortie d'un projet) : le matériel rangé ailleurs est ramené à l'avance au dépôt principal à la date choisie ; jusqu'à la fin du projet il compte comme étant chez moi, puis il repart à sa place sans rien à saisir. **Propriétaires** (Paramètres › Propriétaires du matériel, et Matériel › Propriétaires) : leur matériel et où il est, les dates où ils l'utilisent (bloquées pour mes projets, au plus ce qui est à eux), et quand mes projets ont besoin de leur matériel (au-delà de mon stock) avec une estimation du montant ; leur matériel est exclu de la valeur de mon parc. La page Transferts n'est plus dans le menu (les transferts existants restent valables) ; un inventaire ou un transfert qui corrige le stock d'un dépôt garde la répartition par propriétaire en retirant d'abord mon matériel. **Lien du propriétaire** (Matériel › Propriétaires › « Créer son lien », avec le serveur FabEvent) : une page privée (public.php?o=…) où il voit son matériel, les dates où mes projets l'utilisent (sans noms de clients ni de projets), ses dates, et où il bloque lui-même les dates où il s'en sert ; il ne bloque que son matériel, au plus ce qui est à lui, et pas sur des dates où il est déjà utilisé (le refus lui dit quand et l'invite à me contacter) ; il peut retirer les dates qu'il a lui-même bloquées. Ses blocages arrivent dans FabEvent comme les miens, avec une notification. FabEvent publie pour lui une fiche réduite, mise à jour toutes les 10 minutes ; « Couper le lien » la retire du serveur. La démo contient un propriétaire (Paul, au dépôt de Namur) et ses dates bloquées. **Changer de propriétaire en lot** : sur la page d'un propriétaire, cocher des articles puis « Changer de propriétaire » (vers un autre propriétaire ou vers moi) ; ou dans la liste du matériel, « Modifier en groupe… » › Propriétaire (« tout le stock », « mes pièces » ou « les pièces de X » passent à quelqu'un d'autre). Le lieu de chaque pièce ne change pas ; pour le matériel numéroté, ce sont ses unités qui changent de propriétaire.
**Étiqueteuses dans les modèles** : support « ruban » (largeur du ruban, longueur au choix) en plus des planches A4 et des rouleaux. Modèles standard pour la **Brother PT-P750W** sur tous les rubans TZe (3,5, 6, 9, 12, 18, 24 mm ; zone imprimable d'après la table Brother), la **Dymo LabelManager** (rubans D1 6 à 24 mm) et la **Dymo LabelWriter** (11355, 11352, 11354, 30332, 99010, 99012, 99014, S0904980). Un modèle PT-P750W s'imprime en USB directement (l'étiquette du modèle est convertie à 180 dpi, aperçu noir et blanc de ce qui sort), en image PNG ou via le pilote ; un modèle Dymo via le pilote Dymo ou en image PNG pour Dymo Connect. Le ruban de 3,5 mm est reconnu par la machine.
**Code automatique d'un article sérialisé** : un article suivi par n° de série sans code interne reçoit un code logique, comme un nouvel article (dépôt-catégorie-numéro, ex. F-S-0042) ; ses unités sans code prennent ce code suivi de leur numéro #x (#3 → F-S-0042-03). Fait au démarrage, après un import, après une synchronisation et avant d'ajouter la première unité ; les codes existants ne changent jamais.

**Passer un article en vrac au suivi par n° de série** : en cochant « Suivi par numéro de série » sur un article en vrac, le stock existant devient à l'enregistrement autant d'unités numérotées (#1, #2…), avec le code de l'article suivi du numéro (F-S-0042-01…) comme code-barres et n° de série provisoire, réparties dans les dépôts comme le stock. Les vrais numéros de série se complètent ensuite sur la fiche de chaque unité ; les unités déjà connues ne sont pas recréées.

**Plans des dépôts** (menu Matériel › Plans des dépôts) : le plan de chaque dépôt vu de dessus, avec ses étagères, racks, palettes et zones au sol, que l'on ajoute, glisse et redimensionne (grille de 1 m, aligné sur 10 cm), tourne ou duplique, sur un fond de plan facultatif (image ou photo du plan). Chaque étagère a une **vue de face** en niveaux (1 = en bas) et en cases (1 = à gauche), avec les articles rangés dans chaque case ; toucher une case permet d'y ranger des articles. Un article à place fixe se place depuis le plan, depuis sa fiche (« Placer sur le plan ») ou depuis le formulaire (bouton « Plan » à côté de l'emplacement) ; son emplacement texte en découle (« Rack S · niveau 3 »), pour les étiquettes et les listes. Retaper l'emplacement à la main retire la place sur le plan ; renommer une étagère ou changer ses niveaux met à jour les articles rangés. La fiche de l'article, la page ouverte en scannant son étiquette et la fiche « Infos » de la liste de sortie et de l'inventaire montrent le mini-plan avec l'étagère qui clignote et la case surlignée. Recherche d'un article sur le plan. **Liste de sortie et de retour** : bouton « Ordre de passage » pour ranger la liste étagère par étagère, dans l'ordre de passage du dépôt (rangée par rangée, ou ordre choisi par étagère) ; les accessoires et le contenu des kits restent sous leur article. **Inventaire** : filtre par étagère ou zone (ou « sans place »), compté case par case. **Étages** : un dépôt peut avoir plusieurs étages (rez-de-chaussée, mezzanine, 1er étage, sous-sol…), chacun avec son plan et ses étagères ; en modification du plan : ajouter, renommer, monter / descendre ou supprimer un étage. Les étages s'affichent en onglets, le plus haut en premier, et la recherche d'un article indique à quel étage il se trouve. L'emplacement d'un article rangé à un étage nommé commence par l'étage (« Mezzanine · Valises micros · niveau 2 ») ; le rez-de-chaussée d'origine garde des emplacements courts. La liste de sortie en ordre de passage commence par le rez-de-chaussée puis monte, et l'inventaire se filtre étage par étage, étagère par étagère. Le plan se synchronise entre appareils comme le reste. La démo contient le plan du dépôt de Liège, avec une mezzanine.
**Marque, modèle, description courte** : sur la fiche d'un article, la désignation se compose toute seule (« Shure SM58s (Micro dynamique Switch) ») tant qu'elle n'est pas écrite à la main (« Recomposer » pour y revenir) ; « Découper » remplit les trois champs à partir d'une désignation existante (marques en plusieurs mots reconnues). Marques déjà saisies proposées, recherche sur la marque, le modèle et la description, colonnes dans l'export CSV et l'import (désignation composée si le fichier n'en a pas), marque et description dans la modification groupée.
**Kits et quantités** : dans la liste du matériel, le contenu de chaque kit s'affiche sous le kit (repliable, case « Contenu des kits »), avec pour chaque élément la quantité par kit, le stock et la dispo sur la période, et le nombre de kits que cela permet ; le kit affiche le nombre de kits complets, et l'élément qui limite le kit est signalé. Sur la fiche d'un kit : tableau du contenu (par kit, en stock, sortis ou réservés aujourd'hui, disponibles, kits possibles) ; sur la fiche d'un élément : « Inclus dans les kits » avec la quantité par kit.
**Catégories du matériel** (Matériel › « Catégories », ou Paramètres › Matériel › « Organiser les catégories ») : autant de niveaux que voulu (catégorie › sous-catégorie › sous-sous-catégorie…, « + » sur chaque ligne), déplacer dans une autre catégorie (« Dans »), **ordre choisi** avec les flèches ↑ ↓ parmi les voisines (repris dans les listes, filtres et menus ; les catégories non classées suivent par ordre alphabétique, « Remettre par ordre alphabétique »), lettre des codes, suppression sans perdre le matériel.

**Choisir du matériel** (ajout au projet, kits, accessoires, remplacements, transferts, plans de l'entrepôt, étiquettes) : pastilles de catégories sur tous les niveaux, filtre « Mon matériel / Matériel de … » et filtre par dépôt, et liste **regroupée par propriétaire ou par dépôt** (un article réparti est rangé sous celui qui en a le plus). Le regroupement choisi est retenu d'une fenêtre à l'autre ; les filtres repartent à zéro pour ne jamais cacher du matériel par oubli.

**Catégories qui sont des propriétaires** (Catégories › « Mes catégories principales sont des propriétaires ») : pour un import où le propriétaire est la catégorie principale (« MiiL › Lumière › Spot », « Fabri › Son › Console »), chaque catégorie choisie devient un propriétaire (ou « mon matériel ») : son matériel lui est attribué, puis la catégorie est retirée et ses sous-catégories réunies par nom avec les autres (MiiL › Son + Fabri › Son → Son ; accents et majuscules ignorés, lettre et compte comptable repris). Le filtre « Mon matériel / Matériel de MiiL » marche ensuite partout.

**Logo du propriétaire sur les étiquettes** : un logo par propriétaire (Paramètres › Propriétaires du matériel). Les fiches techniques projecteur l'impriment, avec son nom en dessous, sur le matériel de ce propriétaire (le logo de ma société pour mon matériel) ; option « Logo du propriétaire de l'article » dans tout modèle avec un logo, variable {proprietaire}.

**Codes du matériel** (Paramètres › Matériel) : 1re lettre du code au choix **dépôt** (défaut) ou **propriétaire** — la mienne (F) ou celle de chaque propriétaire (P-L-0042 : matériel de Paul) ; le propriétaire d'un article est celui de tout son stock (sinon moi), une unité suivie par n° de série prend la lettre de son propriétaire (le rang reste commun : F-L-0042-01, P-L-0042-02). 2e lettre = la **catégorie** : lettre réglable pour chaque catégorie et sous-catégorie (vide = celle de la catégorie au-dessus), ajout d'une catégorie avec sa lettre, exemple de code et alerte si une lettre est déjà prise. Les codes déjà attribués ne changent jamais.

**Fiche technique projecteur** (modèles standard « Fiche technique projecteur — 89 × 36 mm », avec ou sans QR, rouleau Dymo LabelWriter 99012 ou toute imprimante) : cadre arrondi, logo de la société et son nom à gauche, nom de l'article en grand, n° d'unité encadré sur 3 chiffres (variable {unite3} : « #052 »), encadré Fabricant / Modèle / Consommation / Poids (une ligne sans valeur n'est pas imprimée). À dupliquer dans l'éditeur graphique pour changer le format ou ajouter une ligne (ex. « Version : {perso_version} » avec un champ personnalisé « Version » sur le matériel).

**Modèles d'étiquettes** (Modèles de documents → onglet Étiquettes) : modèles rangés par format (taille, planche A4 ou rouleau), « + Modèle pour ce format », modèle « Par défaut » proposé d'office sur la page Étiquettes, modèles standard inutiles **masqués** (un par un ou « Masquer ce format », réaffichables) et tes modèles supprimés depuis la liste, aperçu sur un vrai article à l'échelle voulue. Réglages : mise en page **libre** (QR, code-barres ou les deux, à gauche, à droite, au-dessus ou en dessous, taille de 30 à 200 % plafonnée à la place disponible, sans bordure blanche perdue : le QR remplit la place laissée par le texte ; avec le code à gauche ou à droite, chaque information va **à côté du code ou dessous** sur toute la largeur, et le texte d'à côté peut être **tourné** d'un quart de tour, lettres couchées), police, taille générale, alignement horizontal et vertical, marge intérieure, espace code / texte, pour chaque information taille, gras, italique, majuscules, sur une ou plusieurs lignes, préfixe (« S/N : »…), textes libres en haut et en bas, cadre (épaisseur), coins arrondis, logo de la société, « Centrer sur la feuille ».
**Éditeur graphique d'étiquettes** (mise en page « Éditeur graphique ») : zones de texte, QR, code-barres, logo et cadres / traits **indépendants**, placés à la souris ou au doigt : glisser pour déplacer (aimanté aux bords et au centre, repères rouges), poignées carrées pour la largeur et la hauteur, poignée ronde pour la **rotation libre** (aimantée tous les 45°, Maj = sans aimant), réglages au millimètre (X, Y, largeur, hauteur, angle), flèches du clavier, dupliquer, premier plan / arrière-plan, annuler (Ctrl+Z). Chaque zone de texte a sa taille, sa police, gras, italique, majuscules, alignements, une ou plusieurs lignes, blanc sur noir ; un texte trop long est réduit jusqu'à tenir dans sa zone. **Variables de l'article** dans le texte (et dans le contenu du QR / code-barres) : {nom}, {article}, {unite}, {code}, {serie}, {marque}, {modele}, {description}, {categorie}, {emplacement}, {depot}, {contenu}, {poids}, {dimensions}, {puissance}, {intensite}, {valeur}, {prix}, {pays}, {controle}, {remarques}, {societe}, {date} et les champs personnalisés du matériel ({perso_…}) ; une zone dont les variables sont vides n'est pas imprimée. Passer un modèle existant à l'éditeur graphique reprend ses informations comme point de départ. Fonctionne sur planche A4, rouleau et étiqueteuse (PT-P750W en USB comprise).
**PDF vectoriel** : « Télécharger le PDF » et les PDF joints aux mails sont de vrais PDF vectoriels (texte sélectionnable et net à tout zoom, fichier léger) : le document est mis en page par le navigateur comme l'aperçu, avec une police intégrée (Liberation Sans, métriques d'Arial), puis chaque texte, fond, cadre, trait et image est redessiné à sa place ; les pages sont coupées entre deux lignes, jamais au milieu. En cas de problème, le PDF image (avec texte sélectionnable invisible) prend le relais.
**Matériel regroupé dans les documents** : dans chaque sous-projet, le matériel du devis, de la facture et des autres documents est rangé par défaut selon les catégories (groupes) de la page Équipement du projet, dans le même ordre, le matériel sans groupe à la fin sous « Autres » ; chaque article est suivi du contenu de son kit. Au choix dans Modèles de documents (bloc des sous-projets) : par catégorie de la page Équipement du projet, par catégorie du catalogue (« Son », « Son › Micro »…), ou dans l'ordre du projet.

**Devis avec prix par catégorie** : bouton « + Devis (prix par catégorie) » (onglet Finances du projet), ou réglage « Prix du matériel » dans les options d'un devis, d'une facture ou d'un contrat : le matériel est listé sans prix, seul le total de chaque catégorie de la page Équipement est indiqué sur sa ligne de titre. Le personnel, le transport, les options proposées et les totaux restent détaillés.

**Navigation** : menu en sous-menus repliables (Projets, Matériel, Équipe, Carnet d'adresses, Gestion, Configuration ; le sous-menu de la page ouverte reste déplié, les autres gardent leur état) ; un rôle restreint garde une liste simple. Barre du haut avec **Retour** (page précédente), **Annuler** (Ctrl+Z), **Disponibilité** et **Notifications**, sur ordinateur comme sur téléphone. Sur téléphone, le menu se ferme avec la croix, le bouton du menu ou en touchant à côté. Les **filtres des listes** (recherche, catégorie, dépôt, statut, étiquette, période…) sont retenus pendant la session : en revenant sur une liste, ils sont toujours sélectionnés.
**Mails aux clients vouvoyés** : devis, factures, acomptes, avoirs, rappels et contrats commencent par « Bonjour Madame Dupont » (formule d'appel de la personne de contact + nom), sinon « Madame, Monsieur », et se terminent par une formule de politesse ; variable {salutation} pour tes propres modèles. La page du devis en ligne vouvoie aussi le client.
**Devis en ligne signé** : le mail d'un devis contient toujours le lien du devis en ligne et son mot de passe (le devis est mis en ligne à l'ouverture du mail). Mot de passe : les 3 premières lettres du client suivies du n° de projet (ex. hotP-2026-002), sans tenir compte des majuscules. Sur la page en ligne, le client consulte le devis complet, figé à la mise en ligne (la même version que le PDF envoyé ; pour une modification, « Régénérer » crée une nouvelle version avec son propre lien), trie chaque tableau en cliquant sur une colonne (le contenu d'un kit reste sous son kit ; tri dans chaque catégorie ou sur toute la liste ; « Ordre d'origine »), lit les conditions générales en cliquant dessus, puis accepte en s'identifiant : nom, fonction, adresse email, « Lu et approuvé », signature dessinée au doigt ou à la souris. Un code à 6 chiffres est envoyé à son adresse (30 minutes, 5 essais) ; une fois le code saisi, le devis est accepté et signé, le projet confirmé, et le client reçoit une confirmation avec sa signature jointe (copie cachée à l'adresse de la société). Dans FabEvent : signature sur le devis (aperçu, impression, PDF), détails dans « Devis en ligne » (nom, fonction, date, adresse vérifiée, IP, empreinte SHA-256 du devis signé) et notification. Si le serveur ne peut pas envoyer le code, la signature est enregistrée avec l'adresse marquée « non vérifiée ».
**Étiquette générale d'un article sérialisé** : en plus des étiquettes de chaque unité, l'étiquette au code de l'article (sans numéro d'unité) pour un bac, une étagère ou un flight case, depuis la page Étiquettes (ligne « étiquette générale ») ou la fiche article.
**Numéro d'unité #x** : chaque unité d'un article sérialisé a un numéro fixe dans son article (#1, #2…), attribué à la création (le plus grand + 1, jamais réutilisé ni décalé si une unité est supprimée), modifiable sur la fiche de l'unité (doublon signalé). Les unités existantes, importées ou reçues d'un autre appareil sont numérotées automatiquement. Le numéro s'affiche sur la fiche article, l'inventaire (pastilles), les kits, la checklist, la maintenance et il est imprimé sur l'étiquette (« Lyre wash #3 »).
**Où est le matériel** (projet, lignes de matériel et « + Matériel ») : pastilles sous la disponibilité, avec les quantités sur la période : autre ligne de ce sous-projet, autre sous-projet de ce projet, en option dans un autre projet (projet pas encore confirmé), réservé dans un autre projet (confirmé ou réservé à la main), réparation ou transfert. Un clic ouvre le détail : stock, cette ligne, chaque catégorie, disponible, puis la liste avec un lien vers chaque projet et le nom du sous-projet.

**Équipe** : postes à la journée ou à l'heure avec heures supplémentaires majorées, temps de trajet dans les horaires
communiqués, documents du personnel avec date d'expiration.

**Statuts comme Rentman (2026)** : Demande, Brouillon, En attente, Confirmé, En cours, Exécution terminée, Terminé, Annulé.
Un devis émis met le projet « en attente », un devis accepté le confirme, la première sortie d'entrepôt le passe « en cours »
et le retour complet en « exécution terminée ». Tous les projets non annulés comptent dans les disponibilités, mais seuls les
projets confirmés (ou un sous-projet « matériel réservé ») passent en priorité : la page **Pénuries** distingue les manques réels de la
simple concurrence entre options. L'entrepôt voit les sous-projets confirmés et ceux marqués « prêtes pour la préparation ».

**Facturation par moments** : moments paramétrables (ex. 30 % à la confirmation, solde après la prestation), choisis par type
de projet, par client ou par projet ; échéancier dans l'onglet Finances et liste **À facturer** (rouge si en retard) avec
facturation en un clic ou « facturé en externe ». Délai de paiement par client, **caution** (hors total) et **assurance du matériel**
(% de la location), **conditions générales** imprimées après les devis, **coût réel** par catégorie pour la marge réelle.

**Matériel par ligne** : horaire propre à une ligne (l'article n'est bloqué et facturé que sur ses créneaux), remarque pour le
client (devis, facture) et remarque pour l'entrepôt (bon de sortie). **Notes de projet** imprimées sur les documents choisis.
Champs personnalisés en **liste déroulante**, affichables en colonne et en filtre dans la liste des projets.
**Matériel sous-loué hors parc** (onglet Équipement, bouton « + Sous-loué » de chaque groupe) : pour un article que tu n'as pas (ex. un projecteur 20k chez Audeo). On indique la désignation, la quantité, le prix client par jour (coefficient de durée appliqué comme les autres lignes), le fournisseur (créable sur place) et le coût que le fournisseur te facture ; la fenêtre montre prix client, coût et marge. La ligne va sur le devis au prix client ; une sous-location (bon de commande au fournisseur) est créée au prix coûtant sur les dates du sous-projet, ou complétée si une sous-location est déjà ouverte chez ce fournisseur pour ce sous-projet. Le coût entre dans la marge du projet (Finances). Sur la ligne : « sous-loué SL-… chez Audeo · coût · marge » et « modifier » (prix, coût, fournisseur). Changer la quantité ou le nom de la ligne met la sous-location à jour (coût au prorata) ; retirer la ligne la retire de la sous-location (supprimée si elle est vide et encore « demandée »). Une ligne libre existante peut aussi être sous-louée (« sous-louer cette ligne »). Une copie de projet ou de sous-projet ne reprend pas le lien.
**Champ personnalisé « Lieu »** (Paramètres › Champs personnalisés, type « Lieu (lien Google Maps) ») : pour un parking, une entrée artistes, un quai de déchargement… On y colle une adresse, des coordonnées (50.63, 5.57) ou un lien Google Maps, avec une **note** (code de la barrière, hauteur maximale, à qui s'adresser). Un champ « Lieu » des projets se remplit sur le projet, un champ des contacts sur la fiche du lieu (il vaut alors pour tous les projets de ce lieu ; celui du projet passe avant s'ils ont le même nom). Le lien Google Maps du lieu et de chaque champ rempli, avec sa note, apparaît : dans la carte « Lieu de la prestation » du projet, sur la feuille de route et le bon de sortie (liens cliquables), dans les mails aux techniciens (demande de disponibilité, confirmation de poste, planning du projet et planning groupé : bloc « Plans d'accès », ou variable {plans} dans un modèle) et dans l'agenda iCal de chaque technicien.
**TVA par défaut : 21 %** (Belgique). Une base qui avait encore l'ancien défaut de 20 % passe à 21 % une seule fois ; un autre taux choisi n'est pas touché.

**Base des lieux** : chaque lieu a ses infos pratiques (accès et déchargement, électricité, contact sur place, dimensions)
et des commentaires datés, ajoutés depuis la fiche du lieu ou depuis un projet (rattachés au projet). Un commentaire peut être
marqué *important* (alerte sur tous les projets de ce lieu) ou *sur la feuille de route* (imprimé, avec les infos pratiques,
sur la feuille de route et le bon de sortie). Recherche dans les commentaires, historique des projets du lieu, export CSV.

**Endroits d'un lieu** : un lieu peut regrouper plusieurs endroits (bâtiments, scènes, salles d'un hôtel…), chacun avec
sa propre adresse et ses infos pratiques. On choisit l'endroit pour tout le projet (adresse, itinéraire et distance suivent)
ou pour chaque sous-projet ; la feuille de route indique l'adresse de chacun.

**Services et interlocuteurs des clients** : une société peut avoir plusieurs services (Communication, Culture…), chacun avec
ses coordonnées (adresse de facturation, email) et ses personnes. Sur un projet, un seul menu propose les personnes rangées
par service, ou un service sans personne précise ; « + » ajoute une personne (et au besoin son service) sans quitter le projet.
Le devis et la facture reprennent le service, son adresse et l'interlocuteur ; la recherche des contacts trouve aussi les personnes.

**Glisser-déposer du matériel** : dans l'onglet Équipement, un catalogue latéral (recherche, catégories, disponibilité) se
glisse vers n'importe quel groupe d'un sous-projet ; une ligne se glisse vers un autre groupe ou un autre sous-projet.
Sur tablette, le bouton « + » ajoute au groupe sélectionné.

**Postes, puis attribution** : on prévoit d'abord les postes du projet (« 3 × Technicien sur le montage », tarif client, transport),
puis on attribue les techniciens à part — dans l'onglet du projet ou, pour tous les projets, dans le menu **Attribution**
(postes jour par jour, techniciens disponibles en premier puis du moins cher au plus cher).

**Champs numériques** : un champ vidé reste vide (plus de « 0 » qui traîne), et son contenu est sélectionné au clic.

**Emails avec pièces jointes** : un lien « mailto: » ne peut pas joindre de fichier ; FabEvent génère donc un vrai PDF
(hors ligne aussi) et propose, selon l'appareil : le **partage** natif (téléphone, tablette, Mac, Windows) vers Mail, Outlook, Gmail… ;
un **brouillon .eml** prêt à envoyer (Outlook, Apple Mail, Thunderbird) avec destinataire, texte et pièces jointes ; ou le
téléchargement des fichiers puis l'ouverture de la messagerie (Gmail web). Devis et factures en PDF (+ XML Peppol pour les
factures), bons de commande de sous-location et RH en PDF, planning du technicien en `.ics`. Un devis ou une facture envoyé
passe au statut « Envoyé ».

**Entrepôt (Checklist FABRI.live reprise)** : checklist de sortie puis de retour par sous-projet.
- Scan à la douchette ou à la caméra (ZXing intégré, fonctionne sur iPhone et hors ligne). Une unité sérialisée ne compte qu'une fois.
- Article en vrac scanné : « combien ? », le reste par défaut (ou « chaque scan compte 1 »).
- Kit scanné : tout son contenu d'un coup ; un composant scanné seul est reconnu dans son kit (jamais proposé « en plus »). Hors liste : « ajouter en plus », déjà compté. Sortir plus que prévu demande confirmation et ne change pas le nombre prévu (6/5).
- Catégories et kits repliables avec leur compteur (« KIT · 3/5 »), filtres Tout / Restant / Fait, recherche.
- On touche une ligne pour la cocher, − / + pour une partie, pour la fiche.
- Au retour :
  - bandeau « N pas encore rentrés » ;
  - une unité non sortie avec le projet est refusée ;
  - bilan avec cases à cocher : ce qui revient plus tard reste déclarable, rien n'est déclaré deux fois ;
  - pertes avec historique daté.
- Menu : tout replier, tout décocher, imprimer A4 (état actuel ou vierge à remplir).

**Checklists libres** importées d'un bon PDF, Word, HTML (export Rentman) ou de texte collé :
- accueil en cartes avec la progression ;
- mode édition (corriger l'import, kits) ;
- renommer, dupliquer à zéro, exporter, supprimer. **Inventaire** repris de l'Inventaire FABRI.live :
- liste par catégorie avec la progression, vues Tout / À compter / Écarts ;
- comptage d'un article en plusieurs endroits (5 au dépôt + 3 dans le camion), « Conforme », « Corriger le total » ;
- unités à numéro de série en pastilles, avec un scan limité à l'article ;
- kits comptés kit par kit (le kit se valide tout seul quand tout y est) ;
- « chaque scan compte 1 » ou bien le scan ouvre l'article pour taper la quantité ;
- scan « Infos » pour tout voir sans rien compter ;
- écarts appliqués article par article, unités non vues déclarées perdues ou en réparation ;
- nouvel article créé sur place, avec les doublons possibles proposés ;
- mouvements de stock datés et fiche article (« où est cet article ? »).

**Codes du matériel** : chaque nouvel article reçoit un code `F-S-0010` (lettre du dépôt de base, lettre de la catégorie —
S son, V vidéo, L lumière, IT informatique, R rigging, K kit… —, numéro unique jamais réutilisé). Chaque unité à numéro de série
reçoit `F-S-0010-03` (au-delà de 99 unités : 0A, 0B… FF). La lettre est demandée à la création d'un dépôt ; les lettres des
catégories et la génération des codes manquants sont dans Paramètres.

**Synchronisation automatique** entre appareils via `server/sync.php` sur l'hébergement (connexion avec les comptes
FabEvent, autonome), hors ligne d'abord, numéros de facture sans doublon : voir [docs/deploiement-fabri.md](docs/deploiement-fabri.md).

**Démo** : Paramètres → « Ouvrir la base de démo » crée une base séparée avec des clients, du matériel, une équipe et 8 projets fictifs (réinitialisable).

**Données** : import CSV (exports Rentman), plusieurs bases, sauvegarde et restauration.

**Importer depuis Rentman (Paramètres › Imports Rentman)** : les deux imports au même endroit, par la clé API et depuis les exports CSV (l'ancienne page « Import » du menu y mène). Import par la clé API, avec le serveur FabEvent : 1. la clé API (Rentman › Configuration › Extensions › API) est vérifiée auprès de Rentman puis gardée sur le serveur pour cette base (api/rentman.php) : jamais réaffichée ni envoyée aux appareils ; « Remplacer » ou « Oublier la clé ». 2. Choisir ce qu'on lit : contacts, matériel, équipe, véhicules, projets, devis et factures, sous-locations, réparations, fichiers (ce dont un choix a besoin est ajouté : un projet amène ses contacts, son matériel, son équipe). 3. Aperçu, onglet par onglet : chaque fiche, « nouveau » ou « déjà dans FabEvent », recherche, tout cocher / décocher, décocher les projets avant une date ; **attribuer** au matériel coché un propriétaire, un dépôt ou une catégorie, et aux contacts cochés un type (client, lieu, fournisseur). Ce qui dépend d'une fiche suit son choix (sous-projets, lignes, postes, coûts, devis et fichiers d'un projet décoché ne viennent pas ; un lien vers une fiche non importée est retiré, la ligne reste). 4. Importer (fichiers téléchargés à ce moment, seulement ceux cochés). Rien n'est effacé, rien n'est modifié dans Rentman. L'ancien import par fichier d'export reste possible (même aperçu). **Équipe dans les devis** : le prix client de chaque poste Rentman est repris (total du poste, prix fixe, prix à l'heure ou par personne, remise comprise) pour que le devis FabEvent arrive au même montant ; le coût aussi (celui du technicien affecté, sinon celui du poste). Les postes sans prix ou sans coût dans Rentman sont signalés.

**Connecter une IA (Paramètres › Connecter une IA)**, avec le serveur FabEvent : `api/mcp.php` est un serveur **MCP** (Model Context Protocol, transport HTTP) auquel se branchent Claude (claude.ai, l'app, Claude Code), ChatGPT ou tout outil compatible. Un **jeton par IA**, propre à la base : « lecture seule » ou « lecture et écriture », affiché une seule fois à sa création (avec l'adresse à coller dans Claude › Connecteurs et la commande Claude Code), supprimable à tout moment ; la liste montre qui l'a créé et sa dernière utilisation. Réservé aux administrateurs de la base. Outils en lecture : chercher (contacts, matériel, projets, équipe, véhicules), projets d'une période, détail d'un projet (sous-projets, matériel, postes, coûts, documents et leurs totaux), disponibilité d'un article sur des dates (même règle que l'application, tout le parc), planning de l'équipe et postes à pourvoir, lire une fiche, réglages utiles (dépôts, fonctions et tarifs). En écriture : créer un contact (pas de doublon), créer un projet (numéro suivant sans doublon, sous-projet « Principal », réglages par défaut du client), ajouter du matériel (prix du catalogue, remise du client, manque signalé), ajouter des postes (tarif de la fonction, conflits du technicien signalés), changer le statut, ajouter une note. Ce que l'IA écrit passe par la synchronisation comme un appareil de plus (les appareils le reçoivent, le serveur note « IA : nom du jeton ») ; rien n'est supprimé. Les mots de passe, les comptes, les mails et les liens privés (jetons des pages publiques) ne sont jamais lus.

**Repris de Rentman (version 68)** :
- **Notifications** (cloche) : devis expirés, factures échues, devis accepté, refusé, consulté ou commenté en ligne, statut changé, nouvelle note, stock critique, contrat ou document du personnel qui expire, tâche en retard, bon de commande à approuver. Envoi par email possible (Paramètres → Notifications).
- **Devis en ligne** : vues du client, historique, mot de passe, mise hors ligne, demande de modification, commentaire à l'acceptation, texte d'accueil, devis expiré bloqué (sauf réglage).
- **Paiements partiels** datés, avec leur mode ; la facture passe « payée » d'elle-même.
- **Contacts** : avertissement affiché quand on choisit le contact, note ajoutée à chaque nouveau projet, adresses postale et de facturation (reprise sur les factures et dans Peppol), email et téléphone 2, site, IBAN, BIC, n° comptable, bon de commande permanent, remises par partie, assurance, recherche dans l'annuaire Peppol, dossiers, formule d'appel des interlocuteurs.
- **Équipe** : partage groupé du planning sur une période (point jaune et astérisques sur ce qui a changé), contrat, contact d'urgence, permis, société, dépôt habituel, inactif, planifiable plusieurs fois en même temps, historique des missions, indisponibilités répétées chaque semaine, catégories de documents.
- **Postes** copiés sur plusieurs créneaux, listes de postes sur chaque créneau du même type, créneaux visibles ou non sur les documents du client et internes.
- **Matériel** : stock critique et mouvements programmés (page Pénuries : consommables à racheter), fournisseurs et leurs prix, pays d'origine, rangé par N (caisses et volume de transport), unité, article de surface (prix au m²), intensité, masqué à l'ajout, groupe par défaut, prix cible, grille de coefficients, compte comptable.
- **Projets** : chargé de projet (filtre), tâches avec personne, priorité et échéance relative (page Tâches), suggestions « souvent loué avec », liste du carnet ATA, conditions supplémentaires, contrat de location.
- **Vérification rapide de disponibilité** (sablier), **jours importants** (planning et créneaux), **tableau de bord à widgets** (plusieurs tableaux, finances, chiffre d'affaires, agenda, tâches), **statistiques configurables** (par type, client, chargé de projet, statut, catégorie, fournisseur ; enregistrables, CSV).
- **Bons de commande** avec approbation (montant approuvé, nouvelle approbation si dépassé, jamais supprimés), **registre des emails envoyés** (page et fiches), copies cachées par type, signature commune.
- **Paramètres** : séries de numéros par type de projet, grilles de coefficients, comptes comptables (ventilation par compte dans l'export comptable), modes de paiement, rôles personnalisés (pages et droits), webhooks (Zapier, Make).
- **Listes** : colonnes au choix (clic droit sur un titre), périodes prédéfinies (semaine prochaine, ce mois…).
- **Import Rentman** : avertissements et notes des contacts, adresses, grilles de coefficients, comptes, tâches, paiements, champs du matériel et de l'équipe. Inventaire des champs utilisés : option « inventaire » du workflow d'export.

## Feuille de route

1. Serveur de synchronisation : plusieurs appareils, collègues avec droits, agenda en abonnement automatique,
   liens de partage pour sous-traitants, acceptation de devis en ligne.
