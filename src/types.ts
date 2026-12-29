import type { PeppolSend } from './peppolState';

export type ID = string;

/** place d'un article sur le plan d'un dépôt */
/** une partie du stock d'un article en vrac : quantité, lieu (dépôt), propriétaire (absent = moi) */
export interface StockLot { depotId: ID; ownerId?: ID; qty: number }
/** propriétaire de matériel que je gère sans qu'il soit à moi */
export interface EquipmentOwner {
  id: ID;
  name: string;
  contactId?: ID;
  /** lettre du propriétaire en tête des codes du matériel (codes « propriétaire-catégorie-numéro ») */
  letter?: string;
  /** logo du propriétaire (image, data URL) : imprimé sur les étiquettes de son matériel */
  logo?: string;
  /** lien privé du propriétaire (public.php?o=…) : il voit son matériel et mes réservations, et bloque ses dates */
  token?: string;
}
/**
 * Fiche publiée pour le lien du propriétaire (rien d'autre n'est lisible par le lien) :
 * son matériel et les périodes où mes projets l'utilisent, sans noms de clients ni de projets
 */
export interface OwnerPortal extends Base {
  ownerId: ID;
  token: string;
  ownerName: string;
  company: string;
  gear: { id: ID; name: string; qty: number }[];
  busy: { equipmentId: ID; start: string; end: string; qty: number }[];
}
/** le propriétaire utilise son matériel : indisponible pour mes projets pendant ces dates */
export interface OwnerBlock extends Base {
  ownerId: ID;
  start: string;
  end: string;
  note?: string;
  lines: { equipmentId: ID; qty: number }[];
  /** bloqué par le propriétaire lui-même, depuis son lien */
  by?: 'proprietaire';
}

export interface ShelfPlace { planId: ID; shelfId: ID; level?: number; col?: number }
/** étagère (ou rack, palette, zone au sol) dessinée sur le plan du dépôt, vue de dessus ; positions en cm */
export interface Shelf {
  id: ID;
  name: string;
  x: number; y: number; w: number; h: number;
  /** rotation en degrés (multiple de 90) */
  rot?: number;
  /** niveaux (étages) et cases par niveau, pour la vue de face */
  levels: number;
  cols: number;
  color?: string;
  /** ordre de passage pour la sortie du matériel (sinon de gauche à droite, de haut en bas) */
  order?: number;
}
/** plan d'un dépôt : dimensions en cm, image de fond (plan scanné, photo), étagères */
export interface StoragePlan extends Base {
  depotId: ID;
  name?: string;
  /** étage du bâtiment (rez-de-chaussée, mezzanine, 1er étage…) : un plan par étage ; absent = rez-de-chaussée */
  floor?: string;
  /** ordre des étages d'un dépôt (0 = le plus bas) */
  floorOrder?: number;
  width: number;
  height: number;
  background?: string;
  shelves: Shelf[];
}

export interface Base {
  id: ID;
  createdAt: string;
  updatedAt: string;
}

/** Régime de TVA d'un client ou d'un projet. */
export type VatRegime = 'normal' | 'autoliquidation' | 'exonere' | 'hors_ue';
export const VAT_REGIME_LABELS: Record<VatRegime, string> = {
  normal: 'TVA normale',
  autoliquidation: 'Autoliquidation (client assujetti UE)',
  exonere: 'Exonéré de TVA',
  hors_ue: 'Hors UE (export de services)',
};

export type Lang = 'fr' | 'nl' | 'en';
export const LANG_LABELS: Record<Lang, string> = { fr: 'Français', nl: 'Nederlands', en: 'English' };

/** Champ personnalisé (Paramètres) ajouté aux projets, contacts ou articles. */
export interface CustomField {
  id: ID;
  label: string;
  entity: 'projet' | 'contact' | 'materiel';
  /** lieu : adresse, coordonnées ou lien Google Maps (parking, entrée artistes…), affiché en lien cliquable */
  type: 'texte' | 'oui_non' | 'nombre' | 'date' | 'liste' | 'lieu';
  /** valeurs proposées (type liste) */
  choices?: string[];
  /** affiché en colonne et en filtre dans la liste */
  inList?: boolean;
}
export type CustomValues = Record<ID, string | number | boolean | undefined>;

/** Rendez-vous hors projet (repérage, réunion…). */
export interface Appointment extends Base {
  title: string;
  start: string;
  end: string;
  location?: string;
  personIds?: ID[];
  notes?: string;
  /** projet auquel le rendez-vous se rapporte (repérage, réunion de production…) */
  projectId?: ID;
  /** coût interne HT (pour moi, pas facturé au client) : compté dans les coûts et la marge du projet relié */
  cost?: number;
}

export type ContactType = 'client' | 'fournisseur' | 'soustraitant' | 'lieu' | 'autre';
export const CONTACT_TYPES: Record<ContactType, string> = {
  client: 'Client',
  fournisseur: 'Fournisseur',
  soustraitant: 'Sous-traitant',
  lieu: 'Lieu',
  autre: 'Autre',
};

/** Commentaire sur un lieu (accès, électricité, retour d'expérience…). */
export interface VenueComment {
  id: ID;
  at: string;
  text: string;
  /** projet pendant lequel la remarque a été faite */
  projectId?: ID;
  /** affiché en alerte sur les projets de ce lieu */
  important?: boolean;
  /** imprimé sur la feuille de route et le bon de sortie */
  onRoadmap?: boolean;
}

/** Informations pratiques d'un lieu. */
export interface VenueInfo {
  access?: string;
  power?: string;
  onSite?: string;
  capacity?: string;
}
export const VENUE_INFO_LABELS: Record<keyof VenueInfo, string> = {
  access: 'Accès et déchargement', power: 'Électricité', onSite: 'Contact sur place', capacity: 'Salle : dimensions, capacité, accroche',
};

export interface Contact extends Base {
  type: ContactType;
  company: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  address?: string;
  postalCode?: string;
  city?: string;
  country?: string;
  vatNumber?: string;
  siret?: string;
  peppolId?: string;
  persons?: ContactPerson[];
  /** régime de TVA appliqué par défaut à ses projets */
  vatRegime?: VatRegime;
  /** remises par défaut (%) : sur le matériel (par ligne) et sur le total du projet */
  discounts?: { equipment?: number; total?: number };
  /** langue des documents envoyés à ce client */
  language?: Lang;
  tags?: string[];
  custom?: CustomValues;
  notes?: string;
  /** délai de paiement propre au client (jours) */
  paymentDays?: number;
  /** moments de facturation par défaut de ses projets */
  moments?: ID[];
  /** lieu : informations pratiques et commentaires */
  venueInfo?: VenueInfo;
  comments?: VenueComment[];
  /** lieu : endroits (bâtiments, scènes, salles…), chacun pouvant avoir sa propre adresse */
  spots?: VenueSpot[];
  /** client : services (communication, RH, événementiel…) avec leurs interlocuteurs */
  departments?: Department[];
  /** factures (et acomptes, avoirs, rappels) adressées à ce service, quel que soit le service du projet */
  billingDepartmentId?: ID;
  /** personne à l'attention de qui les factures sont envoyées */
  billingPersonId?: ID;
  /** avertissement affiché en évidence quand on choisit ce contact (ex. « paie en retard, exiger un acompte ») */
  warning?: string;
  /** note ajoutée automatiquement à chaque nouveau projet de ce client */
  autoProjectNote?: string;
  email2?: string;
  phone2?: string;
  website?: string;
  iban?: string;
  bic?: string;
  /** numéro du client dans la comptabilité */
  accountingCode?: string;
  /** n° de bon de commande permanent du client (repris sur ses projets) */
  purchaseNumber?: string;
  /** adresse postale et adresse de facturation, si différentes de l'adresse principale (visite) */
  postalAddress?: PostalAddress;
  billingAddress?: PostalAddress;
  /** remises par défaut sur les autres parties du projet (%) */
  partDiscounts?: Partial<Record<DiscountPart, number>>;
  /** taux d'assurance propre au client (% de la location) */
  insurancePct?: number;
  /** temps de trajet depuis le dépôt (min) et distance (km), pour un lieu */
  travelMinutes?: number;
  distanceKm?: number;
  /** dossier de classement (Clients réguliers, Fournisseurs son…) */
  folder?: string;
  /** Mes prestations : règles de facturation de mes prestations chez ce client (tarif, trajet, repas, facturation) */
  prestaRules?: ClientPrestaRules;
}

export interface PostalAddress { address?: string; postalCode?: string; city?: string; country?: string }

/** Endroit d'un lieu : bâtiment, scène, salle, entrée… (adresse propre ou celle du lieu). */
export interface VenueSpot {
  id: ID;
  name: string;
  address?: string;
  postalCode?: string;
  city?: string;
  info?: VenueInfo;
}

/** Service d'une société cliente. Ses coordonnées remplacent celles de la société sur les documents. */
export interface Department {
  id: ID;
  name: string;
  email?: string;
  phone?: string;
  address?: string;
  postalCode?: string;
  city?: string;
}

export interface ContactPerson {
  id?: ID;
  /** service de la société (vide = général) */
  departmentId?: ID;
  name: string;
  role?: string;
  email?: string;
  phone?: string;
  /** formule d'appel (Madame, Monsieur, Cher service…) utilisée dans les mails : {formule} */
  title?: string;
}

export interface Category extends Base {
  name: string;
  /** catégorie au-dessus (Son › Micro › Sans fil…), autant de niveaux que voulu */
  parentId?: ID;
  /** ordre choisi parmi ses voisines (même catégorie au-dessus) ; sans ordre : par ordre alphabétique, après les catégories classées */
  order?: number;
  /** lettre(s) dans les codes du matériel : S son, V vidéo, L lumière, IT informatique, R rigging… */
  letter?: string;
  /** compte comptable des articles de la catégorie (sinon celui de la location ou de la vente) */
  ledger?: ID;
  /** grille de coefficients des articles de la catégorie (sinon la grille par défaut) */
  factorGroupId?: ID;
}

interface KitItem {
  equipmentId: ID;
  qty: number;
}

interface Accessory extends KitItem {
  /** true = ajouté gratuitement, false = facturé à son prix */
  free: boolean;
  /** true = facultatif : proposé dans le sélecteur mais PAS ajouté automatiquement avec l'article */
  optional?: boolean;
}

/** location = facturé par jour et revient ; vente = consommable vendu à l'unité */
type EquipmentKind = 'location' | 'vente';

/** Dépôt / emplacement de stock. Le premier de la liste est le dépôt principal. */
interface Depot {
  id: ID;
  name: string;
  /** lettre des codes du matériel basé dans ce dépôt (F-S-0010) */
  letter?: string;
  street?: string;
  postalCode?: string;
  city?: string;
  country?: string;
}

export type TransferStatus = 'planifie' | 'effectue' | 'annule';
export const TRANSFER_LABELS: Record<TransferStatus, string> = { planifie: 'Planifié', effectue: 'Effectué', annule: 'Annulé' };

/** Déplacement de matériel entre dépôts : définitif (sans date de retour) ou temporaire. */
export interface Transfer extends Base {
  number: string;
  fromDepotId: ID;
  toDepotId: ID;
  start: string;
  /** retour au dépôt d'origine ; vide = transfert définitif */
  end?: string;
  status: TransferStatus;
  /** unitIds : unités choisies (articles sérialisés), rangées au dépôt d'arrivée quand le transfert définitif est effectué */
  lines: { equipmentId: ID; qty: number; unitIds?: ID[] }[];
  /** transfert définitif effectué : le stock a été déplacé (stock propre des dépôts, unités choisies) */
  applied?: boolean;
  projectId?: ID;
  notes?: string;
}

export interface Equipment extends Base {
  /** désignation affichée partout (composée de la marque, du modèle et de la description courte, ou écrite à la main) */
  name: string;
  /** marque (ex. Shure), modèle (ex. SM58s), description courte (ex. Micro dynamique Switch) */
  brand?: string;
  model?: string;
  summary?: string;
  /** quantités dans les dépôts secondaires (matériel en vrac) ; le dépôt principal a le reste */
  stock?: Record<ID, number>;
  /**
   * matériel en vrac : qui possède quoi, où (« 8 chez moi à moi, 6 au dépôt B au propriétaire ») ;
   * la quantité et le stock par dépôt en découlent ; absent = tout est à moi
   */
  lots?: StockLot[];
  /** calculé, jamais enregistré : quantité par dépôt */
  _stock?: Record<ID, number>;
  /** articles de remplacement proposés en cas de manque */
  alternatives?: ID[];
  /** archivé : masqué des listes et des choix, l'historique est conservé */
  archived?: boolean;
  /** photo (image réduite) */
  photo?: string;
  tags?: string[];
  custom?: CustomValues;
  kind?: EquipmentKind;
  trackSerials?: boolean;
  accessories?: Accessory[];
  /** coût d'achat unitaire (consommables) */
  costPrice?: number;
  inspectionMonths?: number;
  code?: string;
  categoryId?: ID;
  quantity: number;
  dailyPrice: number;
  replacementValue?: number;
  weight?: number;
  /** dimensions hors tout (cm) : longueur, largeur, hauteur ; le volume en est déduit */
  dims?: { l: number; w: number; h: number };
  /** consommation électrique maximale (W) */
  power?: number;
  isKit: boolean;
  kitItems: KitItem[];
  /**
   * kit fixe (caisse montée) : article à part entière, avec son propre stock (nombre de caisses montées) ;
   * ses composants y sont bloqués (plus disponibles seuls). Sinon kit virtuel : ensemble de composants.
   */
  kitType?: 'fixe';
  /** kit fixe : vérifier son contenu à la sortie et au retour (sinon on scanne la caisse seule) */
  kitCheck?: boolean;
  barcode?: string;
  /** dépôt de base (première lettre du code) */
  homeDepotId?: ID;
  /**
   * élément d'accessoire (chargeur, dock, housse…) : hors inventaire, hors catalogue et hors disponibilités,
   * il n'existe que comme accessoire d'autres articles (lignes cochées à la sortie et au retour)
   */
  accessoryOnly?: boolean;
  /** contenu fourni avec l'article, sans fiche ni stock à part (ex. PC : chargeur, dock USB-C) */
  contents?: { name: string; qty: number }[];
  /** codes en plus (code-barres du fabricant, ancienne étiquette…) qui désignent aussi l'article */
  extraCodes?: string[];
  /** taux de TVA spécifique de l'article (%) : sinon c'est le taux du client / projet qui s'applique */
  vatRate?: number;
  /** mouvements de stock (ajout, inventaire, perte…), le plus récent en dernier */
  stockLog?: { at: string; delta: number; text: string; projectId?: ID }[];
  location?: string;
  /** place fixe sur le plan du dépôt : étagère, niveau (1 = en bas) et case (1 = à gauche) ; `location` en est le texte */
  place?: ShelfPlace;
  notes?: string;
  /** informations d'utilisation (mise en service, précautions…) : visibles par tous sur la fiche publique du QR */
  usageInfo?: string;
  /** seuil de réapprovisionnement (consommables) */
  criticalStock?: number;
  /** mouvements de stock programmés (livraison attendue, sortie prévue…) */
  plannedStock?: { id: ID; date: string; delta: number; text: string }[];
  /** fournisseurs de l'article et leur prix (sous-location ou achat) */
  suppliers?: { contactId: ID; price?: number; ref?: string }[];
  /** pays d'origine (code ISO, pour le carnet ATA) */
  originCountry?: string;
  /** rangé par N dans une caisse : sert au nombre de caisses et au volume de transport */
  packedPer?: number;
  /** unité de mesure (pièce par défaut) */
  unit?: string;
  /** article de surface : prix au m², la quantité est calculée à partir de largeur × hauteur */
  isSurface?: boolean;
  /** intensité (A) */
  amps?: number;
  /** caché dans la fenêtre d'ajout d'un projet (reste utilisable en entrepôt) */
  hideInPicker?: boolean;
  /** groupe d'équipement par défaut dans un projet (Son, Lumière…) */
  defaultGroup?: string;
  /** prix cible interne (informatif) */
  targetPrice?: number;
  /** compte comptable propre à l'article */
  ledger?: ID;
  /** grille de coefficients propre à l'article */
  factorGroupId?: ID;
}

/**
 * Statuts de gestion de projet (comme Rentman depuis 2026) :
 * demande → brouillon → en attente (devis envoyé) → confirmé → en cours (1er article sorti)
 * → exécution terminée (tout est rentré) → terminé (tout est bouclé). Annulé à tout moment.
 * L'état du matériel (préparé, sorti, rentré) est suivi ligne par ligne dans l'entrepôt.
 */
export type ProjectStatus = 'demande' | 'brouillon' | 'option' | 'confirme' | 'en_cours' | 'execute' | 'termine' | 'annule';
export const STATUS_LABELS: Record<ProjectStatus, string> = {
  demande: 'Demande',
  brouillon: 'Brouillon',
  option: 'En attente',
  confirme: 'Confirmé',
  en_cours: 'En cours',
  execute: 'Exécution terminée',
  termine: 'Terminé',
  annule: 'Annulé',
};
/** Statuts dont le matériel et les personnes sont décomptés des disponibilités. */
export const RESERVING: ProjectStatus[] = ['demande', 'brouillon', 'option', 'confirme', 'en_cours', 'execute'];
/** Statuts où le matériel est réservé ferme (prioritaire sur les demandes et projets en attente). */
export const FIRM: ProjectStatus[] = ['confirme', 'en_cours', 'execute'];
/** Projet accepté par le client (apparaît dans « À facturer »). */
export const CONFIRMED: ProjectStatus[] = ['confirme', 'en_cours', 'execute', 'termine'];

export type DepositStatus = 'aucune' | 'demandee' | 'payee' | 'remboursee';
export const DEPOSIT_LABELS: Record<DepositStatus, string> = {
  aucune: 'Pas de caution', demandee: 'Demandée', payee: 'Payée', remboursee: 'Remboursée',
};

/** Note de projet et documents sur lesquels elle s'imprime. */
export interface ProjectNote {
  id: ID;
  title: string;
  text: string;
  /** types de documents qui affichent la note (vide = note interne) */
  on: DocType[];
  /** vue par l'équipe et les sous-traitants connectés (aussi quand elle est imprimée sur la feuille de route ou le bon de sortie) */
  public?: boolean;
}

/** Moment de facturation : quand et quelle part du projet facturer. */
export interface InvoiceMoment {
  id: ID;
  name: string;
  /** part du total du projet (%) */
  percent: number;
  /** accord = à la confirmation ; avant = avant le premier jour ; fin = après le dernier jour */
  trigger: 'accord' | 'avant' | 'fin';
  /** décalage en jours (ex. 14 jours avant le premier jour) */
  days?: number;
}
export const MOMENT_TRIGGERS: Record<InvoiceMoment['trigger'], string> = {
  accord: 'À la confirmation', avant: 'Avant le premier jour', fin: 'À la fin du projet',
};

/** parties du projet sur lesquelles une remise peut porter */
export type DiscountPart = 'materiel' | 'personnel' | 'transport' | 'frais';
export const DISCOUNT_PARTS: Record<DiscountPart, string> = { materiel: 'Matériel', personnel: 'Personnel', transport: 'Transport', frais: 'Frais supplémentaires' };

export interface Project extends Base {
  number: string;
  name: string;
  clientId?: ID;
  venue?: string;
  status: ProjectStatus;
  start: string;
  end: string;
  discount: number;
  /** projet offert (gratuit) : les documents générés sont à 0 € */
  free?: boolean;
  /** interlocuteur chez le client (nom affiché sur les documents) */
  contactPerson?: string;
  contactPersonId?: ID;
  /** service du client qui commande */
  departmentId?: ID;
  /** endroit du lieu (bâtiment, scène…) */
  spotId?: ID;
  /** type de projet (paramétrable) */
  typeName?: string;
  color?: string;
  /** référence externe, ex. n° de bon de commande du client */
  externalRef?: string;
  /** lieu de prestation (contact de type « lieu ») */
  venueId?: ID;
  vatRegime?: VatRegime;
  /** modèle de projet (n'apparaît pas dans les listes) */
  isTemplate?: boolean;
  /** langue des documents (sinon celle du client) */
  language?: Lang;
  tags?: string[];
  custom?: CustomValues;
  /** dépôt d'où part le matériel */
  depotId?: ID;
  /** distance aller dépôt → lieu (km) et temps de trajet (min) */
  distanceKm?: number;
  travelMinutes?: number;
  tasks?: Task[];
  /** notes publiques : feuille de route, bon de sortie, équipe et sous-traitants connectés */
  notes?: string;
  /** notes privées : bureau seulement (jamais montrées aux sous-traitants ni imprimées) ; les mails reçus s'y ajoutent */
  privateNotes?: string;
  /** notes imprimées sur certains documents */
  noteList?: ProjectNote[];
  /** caution demandée au client (non soumise à TVA) */
  deposit?: { amount: number; status: DepositStatus };
  /** remises sur une partie seulement (%), avant la remise globale : matériel, personnel, transport, frais */
  partDiscounts?: Partial<Record<DiscountPart, number>>;
  /** assurance du matériel loué, en % du prix de location */
  insurancePct?: number;
  /** moments de facturation choisis (sinon ceux du client ou du type de projet) */
  moments?: ID[];
  /** facturé en dehors de FabEvent : n'apparaît plus dans « À facturer » */
  externalInvoiced?: boolean;
  /** date de confirmation (moment « à la confirmation ») */
  confirmedAt?: string;
  /** coûts réels saisis après le projet, par catégorie de l'onglet Finances */
  actualCosts?: Record<string, number>;
  /** éditions successives d'un même évènement : identifiant du projet de la 1re édition */
  editionOf?: ID;
  /** chargé de projet (utilisateur ou personne de l'équipe) */
  manager?: string;
  /** conditions supplémentaires imprimées sur les devis (sinon celles du type de projet) */
  extraTermsId?: ID;
}

export interface Task {
  id: ID;
  text: string;
  done: boolean;
  due?: string;
  /** personne chargée de la tâche (nom), vide = tout le monde */
  assignee?: string;
  priority?: 'basse' | 'normale' | 'haute';
  doneAt?: string;
  /** échéance relative au projet : N jours avant (négatif) ou après le début / la fin ; suit les dates du projet */
  rel?: { days: number; base: 'start' | 'end' };
}

/** Tâche hors projet (page Tâches). */
export interface FreeTask extends Base, Omit<Task, 'id'> {
  /** élément concerné (matériel, contact…), lien de la page */
  link?: string;
  linkLabel?: string;
}

/** Groupe d'équipement (par type, emplacement ou jour) rattaché à des créneaux de la salle. */
export interface EquipGroup {
  id: ID;
  name: string;
  /** créneaux couverts ; vide = toute la salle */
  periodIds: ID[];
}

export interface ProjectFile {
  id: ID;
  /** vide pour un document du personnel ou d'un article */
  projectId: ID;
  personId?: ID;
  /** document d'un article (notice, fiche technique…) : téléchargeable depuis sa fiche publique */
  equipmentId?: ID;
  /** date d'expiration (permis, habilitation…) */
  expires?: string;
  /** catégorie (permis, certificat, contrat…) et date de début de validité */
  category?: string;
  validFrom?: string;
  name: string;
  type: string;
  size: number;
  blob: Blob;
  createdAt: string;
}

export interface LogEntry {
  id: ID;
  projectId: ID;
  entityId: ID;
  at: string;
  text: string;
  fields?: string[];
}

export type PeriodKind = 'montage' | 'prestation' | 'demontage' | 'autre';
export const PERIOD_LABELS: Record<PeriodKind, string> = {
  montage: 'Montage', prestation: 'Prestation', demontage: 'Démontage', autre: 'Autre',
};

/** Créneau horaire d'un sous-projet (montage, jour de prestation, démontage…). */
export interface Period {
  id: ID;
  name: string;
  kind: PeriodKind;
  start: string;
  end: string;
  /** masqué sur les documents du client / sur les documents internes (bon de sortie, feuille de route) */
  hideExternal?: boolean;
  hideInternal?: boolean;
}

/** Sous-projet = une salle / zone du projet, avec son matériel et ses horaires. */
export interface Subproject extends Base {
  projectId: ID;
  name: string;
  venue?: string;
  status: ProjectStatus;
  start: string;
  end: string;
  /** début de préparation (le matériel est bloqué dès cette date) */
  prepStart?: string;
  /** fin du retour / contrôle au dépôt */
  returnEnd?: string;
  /** endroit du lieu du projet où se trouve cette salle */
  spotId?: ID;
  /** horaires détaillés ; s'ils existent, start/end/prepStart/returnEnd en sont déduits */
  periods?: Period[];
  /** facture « Mes prestations » : jours de la presta (intertitres de la facture, dans l'ordre) */
  prestaDays?: PrestaDayHead[];
  groups?: EquipGroup[];
  order: number;
  notes?: string;
  /** l'entrepôt peut commencer la préparation */
  readyToPack?: boolean;
  /** réserve le matériel même si le projet est encore en attente */
  reserve?: boolean;
  /** manquants du retour déjà déclarés perdus */
  missingSent?: boolean;
  /** ce qui a déjà été déclaré perdu au retour (« u<id d'unité> » ou « b<id de ligne> ») : jamais deux fois */
  lostSent?: string[];
  /** listes de colisage : état par date de départ (préparé / chargé dans le véhicule) */
  packing?: Record<string, 'prep' | 'charge'>;
}

export interface EquipmentLine extends Base {
  projectId: ID;
  subprojectId: ID;
  equipmentId?: ID;
  name: string;
  qty: number;
  unitPrice: number;
  discount: number;
  factor?: number;
  group?: string;
  /** groupe d'équipement de la salle */
  groupId?: ID;
  order: number;
  /** sous-location qui fournit cette ligne (matériel hors parc) : son coût entre dans la marge */
  subrentalId?: ID;
  /** ligne facultative : affichée sur le devis mais hors total */
  optional?: boolean;
  /** groupe d'options du devis (ex. « Son ») : dans chaque groupe, le client choisit (une option ou aucune) */
  optionGroup?: string;
  /** accessoire ajouté automatiquement avec une autre ligne */
  parentLineId?: ID;
  /** ligne de contenu d'un kit (sous la ligne du kit) */
  kitPart?: boolean;
  /**
   * prix du catalogue au moment de l'ajout (ou de la dernière mise à jour acceptée / ignorée) :
   * un changement de prix au catalogue n'est jamais appliqué tout seul aux projets, il est proposé
   */
  catalogPrice?: number;
  /** nom du catalogue accepté ou ignoré (proposition de renommage) */
  catalogName?: string;
  /** composition du kit acceptée ou ignorée (signature), pour ne plus la proposer */
  kitAck?: string;
  /** consommable déjà déduit du stock */
  consumed?: boolean;
  /** créneaux propres à la ligne (prioritaires sur ceux du groupe) */
  periodIds?: ID[];
  /** remarque imprimée sur le devis et la facture */
  remark?: string;
  /** remarque pour l'entrepôt (bon de sortie) */
  internalRemark?: string;
  /** entrepôt */
  outQty?: number;
  inQty?: number;
  outSerials?: string[];
  inSerials?: string[];
}

/** Fonction facturée au client (le coût, lui, dépend de la personne affectée). */
export interface CrewFunction {
  name: string;
  dayRate: number;
  hourRate?: number;
}

/** Ce que la personne coûte pour une fonction donnée (ex. Technicien vidéo 300 €/j, Roadie 180 €/j). */
export interface PersonRate { function: string; cost?: number; hourCost?: number }

export interface Person extends Base {
  name: string;
  role?: string;
  email?: string;
  phone?: string;
  dailyRate: number;
  /** ce que la personne te coûte par jour */
  costRate?: number;
  /** tarifs horaires (facturé / coût) */
  hourlyRate?: number;
  hourlyCost?: number;
  /** heures comprises dans son forfait journalier (au-delà : heures sup.) ; sinon le réglage général */
  dayHours?: number;
  external: boolean;
  /** société de sous-traitance (contact) qui facture ses prestations */
  contactId?: ID;
  notes?: string;
  /** fonctions qu'il sait occuper (formulaire d'inscription) */
  skills?: string[];
  /** tarifs propres à certaines fonctions (vidéo, son, road…) ; sinon coût par défaut */
  rates?: PersonRate[];
  city?: string;
  vatNumber?: string;
  /** indépendant, société, salarié… */
  status?: string;
  /** inscrit via le formulaire, pas encore validé */
  pending?: boolean;
  source?: 'formulaire';
  signedUpAt?: string;
  /** jeton du lien public « ma fiche » (public.php?m=…) : le technicien met à jour ses coordonnées */
  sheetToken?: string;
  /** jeton de son agenda en ligne (public.php?cal=… : abonnement iCal à ses postes) */
  calToken?: string;
  /** modifications envoyées via « ma fiche », à relire (valeurs d'avant) */
  sheetReview?: { at: string; prev: Record<string, unknown> };
  emergencyContact?: string;
  birthDate?: string;
  drivingLicense?: string;
  /** contrat : type (CDD, intermittent, freelance…), heures, début et fin */
  contract?: { type?: string; hours?: number; start?: string; end?: string };
  /** société du technicien (nom, compte bancaire) */
  company?: string;
  iban?: string;
  /** peut être planifié sur plusieurs postes en même temps */
  multiBooking?: boolean;
  /** dépôt habituel */
  depotId?: ID;
  /** inactif : masqué des choix de planification */
  inactive?: boolean;
  folder?: string;
  /** planning envoyé la dernière fois (lignes « date | projet | poste | horaires »), pour marquer ce qui a changé */
  lastPlanning?: { at: string; lines: string[] };
}

export interface CrewAssignment extends Base {
  projectId: ID;
  subprojectId: ID;
  personId?: ID;
  /** créneau du sous-projet auquel le poste est rattaché */
  periodId?: ID;
  /** tarif à la journée (défaut) ou à l'heure, avec heures supplémentaires */
  rateUnit?: 'jour' | 'heure';
  /** temps de trajet du projet ajouté avant et après les horaires communiqués */
  travel?: boolean;
  /** planification finale (visible du technicien) ; sinon provisoire */
  final?: boolean;
  function: string;
  start: string;
  end: string;
  rate: number;
  /** coût saisi à la main pour ce poste ; sinon celui de la personne affectée */
  cost?: number;
  /** unité du coût saisi à la main (sinon celle du poste) */
  costUnit?: 'jour' | 'heure';
  billable: boolean;
  /**
   * montant facturé figé (facture « Mes prestations » : forfait du client + heures sup. selon ses règles) ;
   * absent = calculé depuis le tarif et les horaires
   */
  fixedPrice?: number;
  /** heures sup. comprises dans le montant figé (affichées sur la facture) */
  fixedOvertime?: number;
  /** heures facturées (pauses déduites, arrondi) quand elles diffèrent des horaires */
  fixedHours?: number;
  notes?: string;
  /** détails du poste envoyés au technicien confirmé */
  detailsSentAt?: string;
  /** horaires tels qu'envoyés au technicien dans son planning (pour signaler les changements) */
  sent?: { at: string; start: string; end: string; final: boolean };
}

/**
 * Demande de disponibilité envoyée à un technicien pour un ou plusieurs postes d'un projet.
 * Il répond en cliquant sur le lien (page publique du serveur) ; on peut aussi noter sa réponse à la main.
 * Les infos affichées sur la page publique sont recopiées ici (le serveur ne lit rien d'autre).
 */
/** Rôle d'un utilisateur de la base. */
export type Role = 'admin' | 'warehouse' | 'subcontractor';

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Administrateur (tout)',
  warehouse: 'Entrepôt (inventaire, matériel sans les prix, sorties/retours)',
  subcontractor: 'Sous-traitant (ses jobs : lieu, horaires, matériel, notes publiques ; jamais les prix)',
};

/** Fournisseur de connexion externe (OAuth). */
export type OAuthProvider = 'google' | 'microsoft' | 'apple';

/** Compte utilisateur local (synchronisé dans l'espace de la société). Le mot de passe n'est jamais stocké en clair. */
export interface User extends Base {
  name: string;
  email: string;
  salt: string;
  passHash: string;
  role: Role;
  /** rôle personnalisé (Paramètres) : ses pages et ses droits remplacent ceux du rôle de base */
  customRoleId?: ID;
  /** sous-traitant : personne de l'équipe liée (il ne voit que ses postes) */
  personId?: ID;
  active: boolean;
  /** MFA (TOTP) : secret base32 + activé après confirmation d'un premier code */
  totpSecret?: string;
  totpOn?: boolean;
  /** connexions externes liées à ce compte (sub = identifiant stable chez le fournisseur) */
  oauth?: { provider: OAuthProvider; sub: string }[];
}

export interface CrewRequest extends Base {
  token: string;
  personId: ID;
  personName: string;
  projectId: ID;
  projectName: string;
  company: string;
  venue?: string;
  message?: string;
  posts: { crewId: ID; function: string; start: string; end: string; place?: string }[];
  sentAt?: string;
  /** réponse : oui (tous les postes), partiel, non */
  answer?: 'oui' | 'partiel' | 'non';
  /** réponse poste par poste */
  answers?: Record<ID, boolean>;
  note?: string;
  answeredAt?: string;
  /** noté à la main (téléphone, SMS…) */
  manual?: boolean;
  /** postes pourvus : le lien affiche « plus besoin de répondre » */
  closed?: boolean;
}

/** Liste de postes préétablie : fonctions, nombre, créneau (type), tarif client prévu. */
export interface CrewPreset {
  id: ID;
  name: string;
  posts: { function: string; qty: number; rate: number; rateUnit?: 'jour' | 'heure'; periodKind?: PeriodKind }[];
}

export type MailKind = 'contrat' | 'devis' | 'facture' | 'acompte' | 'avoir' | 'rappel' | 'bon_sortie' | 'feuille_route' | 'planning' | 'dispo' | 'confirmation' | 'annulation' | 'sous_location' | 'autre';
export interface MailTemplate {
  id: ID;
  kind: MailKind;
  name: string;
  subject: string;
  body: string;
}

export interface Unavailability extends Base {
  personId: ID;
  start: string;
  end: string;
  reason?: string;
}

export interface SerialUnit extends Base {
  equipmentId: ID;
  /** numéro de l'unité dans son article (#1, #2…), fixe : jamais réutilisé ni décalé */
  number?: number;
  serial: string;
  barcode?: string;
  /** hs / perdu = sorti définitivement du stock */
  status: 'ok' | 'hs' | 'perdu';
  /** à réparer mais encore utilisable (défaut signalé au scan) */
  defect?: string;
  /** historique daté de l'unité (perdue, réparée, retrouvée…), le plus récent en dernier */
  history?: { at: string; text: string; projectId?: ID }[];
  /** codes en plus (n° gravé, ancienne étiquette…) */
  extraCodes?: string[];
  depotId?: ID;
  /** propriétaire de l'unité (absent = moi) */
  ownerId?: ID;
  lastInspection?: string;
  notes?: string;
}

export interface Repair extends Base {
  equipmentId: ID;
  unitId?: ID;
  qty: number;
  start: string;
  /** vide = toujours en réparation */
  end?: string;
  status: 'ouvert' | 'termine';
  description: string;
  cost: number;
  supplierId?: ID;
  projectId?: ID;
}

export interface Inspection extends Base {
  equipmentId: ID;
  unitId?: ID;
  date: string;
  result: 'ok' | 'ko';
  by?: string;
  notes?: string;
}

export type SubrentStatus = 'demande' | 'confirme' | 'recu' | 'retourne' | 'annule';
export const SUBRENT_LABELS: Record<SubrentStatus, string> = {
  demande: 'Demandée', confirme: 'Confirmée', recu: 'Reçue', retourne: 'Retournée', annule: 'Annulée',
};

export interface Subrental extends Base {
  number: string;
  projectId: ID;
  subprojectId?: ID;
  supplierId?: ID;
  status: SubrentStatus;
  start: string;
  end: string;
  /** `lineId` : ligne du devis reliée (matériel hors parc sous-loué) */
  lines: { equipmentId?: ID; name: string; qty: number; cost: number; lineId?: ID }[];
  notes?: string;
}

/** Coût supplémentaire : frais interne et/ou refacturé au client (déplacement, hébergement…). */
export interface ProjectCost extends Base {
  projectId: ID;
  label: string;
  /** coût total pour toi (HT) */
  amount: number;
  qty?: number;
  /** prix de vente unitaire HT si refacturé */
  price?: number;
  billable?: boolean;
  supplierId?: ID;
  /** fournisseur en texte libre (relié à un contact s'il porte le même nom) ; absent des documents s'il est vide */
  supplierName?: string;
  category?: string;
  /** les montants se saisissent TVA comprise (stockés hors TVA) */
  vatIncl?: boolean;
  vatRate?: number;
  /**
   * taux de TVA facturé pour ce frais refacturé, s'il diffère de celui du document (ex. 0 : frais de parking
   * refacturés TTC tels quels sur une facture « Mes prestations ») ; absent = taux du document
   */
  billVatRate?: number;
  /** salle (sous-projet) à laquelle ce frais se rattache sur les documents (ex. la presta d'une facture « Mes prestations ») */
  subprojectId?: ID;
  /** jour (AAAA-MM-JJ) d'une presta auquel ce frais se rattache : rangé sous ce jour dans la facture */
  date?: string;
}

export interface Vehicle extends Base {
  name: string;
  plate?: string;
  seats?: number;
  payload?: number;
  dailyPrice: number;
  /** prix facturé au km (sinon celui des paramètres) */
  pricePerKm?: number;
  notes?: string;
}

export interface VehicleAssignment extends Base {
  projectId: ID;
  subprojectId: ID;
  vehicleId: ID;
  periodId?: ID;
  start: string;
  end: string;
  /** nombre d'allers-retours (ex. 2 = livraison + reprise) */
  trips?: number;
  /** km facturés ; recalculés depuis la distance du projet tant que kmManual n'est pas coché */
  km?: number;
  kmManual?: boolean;
  /** prix au km appliqué (sinon celui du véhicule ou des paramètres) */
  perKm?: number;
  /** prix total HT = forfait journalier × jours + km × prix au km (modifiable) */
  price: number;
  billable: boolean;
  driverId?: ID;
  notes?: string;
}

export type DocType = 'devis' | 'facture' | 'acompte' | 'avoir' | 'rappel' | 'bon_sortie' | 'feuille_route' | 'contrat';
export const INVOICE_TYPES: DocType[] = ['facture', 'acompte', 'avoir'];
export const DOC_LABELS: Record<DocType, string> = {
  devis: 'Devis',
  facture: 'Facture',
  acompte: "Facture d'acompte",
  avoir: 'Avoir',
  rappel: 'Rappel de paiement',
  bon_sortie: 'Bon de sortie',
  feuille_route: 'Feuille de route',
  contrat: 'Contrat de location',
};
export type DocStatus = 'brouillon' | 'envoye' | 'accepte' | 'refuse' | 'paye';
export const DOC_STATUS_LABELS: Record<DocStatus, string> = {
  brouillon: 'Brouillon',
  envoye: 'Envoyé',
  accepte: 'Accepté',
  refuse: 'Refusé',
  paye: 'Payé',
};

export interface SnapshotLine {
  name: string;
  code?: string;
  qty: number;
  unitPrice: number;
  days: number;
  factor: number;
  discount: number;
  total: number;
  /** taux de TVA de la ligne (%) quand l'article a un taux spécifique */
  vatRate?: number;
  group?: string;
  /** catégorie de l'article (« Son › Micro ») et son rang dans l'arbre des catégories (tri du document) */
  category?: string;
  catSort?: number;
  /** rang du groupe dans la page Équipement du sous-projet (ordre des groupes du projet) */
  groupSort?: number;
  optional?: boolean;
  /** groupe d'options repris du devis */
  optionGroup?: string;
  /** id de la ligne d'origine (acceptation d'options en ligne) */
  optId?: ID;
  unit?: 'jour' | 'pièce';
  remark?: string;
  periods?: string;
  /** contenu fourni (bon de sortie, feuille de route) */
  contents?: string;
  /** ligne enfant d'un kit : affichée en retrait, prix inclus dans le kit */
  kid?: boolean;
  /** code du compte comptable de la ligne (export comptable) */
  ledger?: string;
  /** pays d'origine et poids unitaire (liste du carnet ATA) */
  origin?: string;
  weight?: number;
}

/** jour d'une presta dans une facture : date (AAAA-MM-JJ) et intitulé (« Samedi 05/12/2026 — Montage ») */
export interface PrestaDayHead { date: string; title: string }

export interface SnapshotSub {
  name: string;
  /** facture « Mes prestations » : jours de la presta ; personnel, trajets et frais rangés sous leur jour */
  prestaDays?: PrestaDayHead[];
  /** id du sous-projet d'origine (permet de réordonner les salles dans le document) */
  subId?: ID;
  /** adresse de l'endroit si elle diffère de celle du projet */
  address?: string;
  periods?: { name: string; kind: PeriodKind; start: string; end: string }[];
  venue?: string;
  start: string;
  end: string;
  equipment: SnapshotLine[];
  crew: { function: string; person?: string; phone?: string; start: string; end: string; days: number; rate: number; total: number; billable: boolean; unit?: 'jour' | 'heure'; hours?: number; overtime?: number; departure?: string; back?: string }[];
  vehicles: { name: string; plate?: string; driver?: string; start: string; end: string; price: number; billable: boolean; km?: number; trips?: number }[];
  subtotal: number;
}

/** Style commun des documents (éditeur de modèles simplifié). */
export interface DocStyle {
  color: string;
  /** deuxième couleur contrastante : titres de section, étiquettes (h3, libellés de cartes) */
  color2?: string;
  /** moderne : en-têtes de tableaux colorés, cartes ; sobre : noir et blanc, filets fins */
  theme?: 'moderne' | 'sobre';
  font: 'sans' | 'serif' | 'arrondie';
  logoPosition: 'gauche' | 'droite' | 'centre';
  showCode: boolean;
  showFactor: boolean;
  showDiscount: boolean;
  showGroups: boolean;
  /** dans chaque sous-projet, le matériel est regroupé par catégorie (défaut), par groupe du projet, ou laissé dans l'ordre du projet */
  groupBy?: 'categorie' | 'groupe' | 'aucun';
  showSubtotals: boolean;
  showPeriods: boolean;
  /** masque les lignes à 0 € (accessoires gratuits…) sur les documents chiffrés */
  hideZero: boolean;
  /** devis / factures : un total par salle au lieu du détail du matériel */
  hideEquipmentDetail: boolean;
  showSignature: boolean;
}

/** Textes propres à un type de document ; variables : {client} {contact} {projet} {numero} {date} {lieu} {debut} {fin} {total} {echeance} {societe} */
export interface DocTypeTemplate {
  title?: string;
  intro?: string;
  outro?: string;
  /** sections (blocs) affichées pour ce type de document ; absent = toutes */
  blocks?: string[];
  /** ordre des éléments dans chaque sous-projet : horaires, materiel, personnel, transport ; absent = cet ordre */
  roomOrder?: string[];
}

/** Gabarit HTML commun à tous les documents, avec variables {{…}}. */
export interface DocHtml {
  header: string;
  layout: string;
  footer: string;
  css: string;
}

export interface DocTemplates {
  style: DocStyle;
  html?: DocHtml;
  types: Partial<Record<DocType, DocTypeTemplate>>;
}

export interface DocSnapshot {
  company: CompanyInfo;
  client?: Contact;
  /** service du client (ses coordonnées priment sur celles de la société) */
  department?: Department;
  /** factures : personne de contact pour la facturation (nom, fonction) */
  billingPerson?: string;
  /** email de l'interlocuteur ou du service, pour l'envoi */
  contactEmail?: string;
  project: Pick<Project, 'number' | 'name' | 'venue' | 'start' | 'end' | 'notes' | 'discount' | 'externalRef'>;
  /** coûts supplémentaires refacturés */
  extras?: { label: string; qty: number; unitPrice: number; total: number; /** fournisseur (texte libre) : affiché tel quel, absent du document s'il est vide */ supplier?: string; /** taux de TVA propre à la ligne (sinon celui du document) */ vatRate?: number; /** salle du document où la ligne s'affiche (sinon : bloc des frais supplémentaires) */ subId?: ID; /** jour d'une presta (AAAA-MM-JJ) */ date?: string }[];
  subprojects: SnapshotSub[];
  totalHT: number;
  /** total des remises : remises par partie + remise globale */
  discountAmount: number;
  /** remises sur une partie seulement (matériel, personnel…), détaillées sur le document */
  partDiscounts?: { label: string; pct: number; amount: number }[];
  vatRate: number;
  vat: number;
  /** détail de la TVA par taux quand des lignes ont un taux spécifique (obligatoire sur une facture belge) */
  vatBreakdown?: { rate: number; ht: number; vat: number }[];
  totalTTC: number;
  issuedAt: string;
  validUntil?: string;
  footer?: string;
  hidePrices: boolean;
  /** lignes simples (acompte, avoir) à la place du détail */
  simpleLines?: { label: string; ht: number }[];
  /** titre du bloc des lignes `extras` (défaut : « Frais supplémentaires ») ; ex. « Prestations » (Mes prestations) */
  extrasTitle?: string;
  /** acomptes déjà facturés, déduits du reste à payer */
  deposits?: { number: string; ttc: number }[];
  /** référence (devis pour un acompte, facture pour un avoir) */
  refNumber?: string;
  dueDate?: string;
  optionalTotal?: number;
  /** langue du document */
  lang?: Lang;
  /** champs personnalisés du projet et du client, figés (variables {{champ.clé}}) */
  customFields?: { key: string; label: string; value: string }[];
  vatRegime?: VatRegime;
  /** mention légale liée au régime de TVA */
  vatMention?: string;
  /** virement : communication (structurée belge ou numéro) */
  payment?: { communication: string; structured: boolean };
  /** facture partielle : salles facturées */
  partialRooms?: string[];
  /** facture finale : salles déjà facturées séparément */
  partialInvoices?: { number: string; rooms: string[]; ht: number }[];
  /** rappel de paiement */
  reminder?: { level: number; invoiceNumber: string; invoiceDate: string; invoiceDue?: string; amount: number };
  /** lieu : informations pratiques et commentaires à imprimer (feuille de route, bon de sortie) */
  /** infos du lieu ; `url` : lien cliquable (plan Google Maps du lieu, du parking…) */
  venueNotes?: { label: string; text: string; url?: string; note?: string }[];
  /** feuille de route / bon de sortie : contacts du client et du lieu */
  contacts?: { role: string; name: string; detail?: string; phone?: string; email?: string }[];
  /** notes du projet prévues pour ce type de document */
  notes?: { title: string; text: string }[];
  /** caution à verser (hors TVA) */
  deposit?: { amount: number; status: DepositStatus };
  /** conditions générales */
  terms?: string;
  /** modèle figé au moment de la génération */
  template?: DocTypeTemplate & { style: DocStyle; html?: DocHtml };
  /** projet offert : tous les montants du document sont à 0 */
  free?: boolean;
}

/** Document figé : une génération = un nouvel enregistrement, jamais d'écrasement. */
export interface Doc extends Base {
  projectId: ID;
  type: DocType;
  number: string;
  version: number;
  status: DocStatus;
  note?: string;
  contactPerson?: string;
  /** facture partielle : salles facturées */
  subprojectIds?: ID[];
  /** jeton du lien public d'acceptation en ligne du devis (public.php?d=…) */
  publicToken?: string;
  /** lignes d'option acceptées en ligne par le client (ids de lignes) */
  acceptedOptions?: ID[];
  /** acceptedOptions déjà appliquées aux lignes du projet */
  optionsApplied?: boolean;
  /** ordre d'affichage des sous-projets dans ce document (ids, ou noms pour les anciens documents) ; absent = ordre du projet */
  subOrder?: ID[];
  snapshot: DocSnapshot;
  /** devis en ligne : ouvertures de la page par le client */
  views?: { at: string }[];
  /** historique du document : créé, envoyé, ouvert, accepté, refusé, remarque, hors ligne… */
  history?: { at: string; event: string; by?: string }[];
  /** mot de passe demandé par la page publique du devis */
  publicPassword?: string;
  /** devis en ligne : le document tel qu'affiché dans FabEvent (HTML + styles), consultable par le client */
  publicHtml?: string;
  /** devis mis hors ligne : le lien public ne s'ouvre plus */
  publicDisabled?: boolean;
  /** demandes de modification envoyées par le client depuis la page publique */
  clientRemarks?: { at: string; text: string }[];
  /**
   * signature électronique du devis en ligne : identité déclarée, adresse email vérifiée par un code,
   * signature dessinée (PNG), date, adresse IP et navigateur, empreinte du devis signé
   */
  signature?: { name: string; role?: string; email: string; emailVerified: boolean; at: string; image?: string; ip?: string; ua?: string; docHash?: string };
  /** notes internes (jamais montrées au client) */
  internalNotes?: string;
  /** paiements reçus (factures, acomptes) ; la facture passe « payée » quand le total est atteint */
  payments?: Payment[];
  /** options du document : contenu des kits masqué, nom du fichier, sujet du mail, texte d'introduction propre */
  collapseKits?: boolean;
  /** devis / facture : « categories » = matériel listé sans prix, seulement le total de chaque catégorie */
  priceMode?: 'categories';
  fileName?: string;
  mailSubject?: string;
  introText?: string;
  /** envoi par Peppol (facture, acompte, avoir) */
  peppol?: PeppolSend;
}

export interface Payment { id: ID; date: string; amount: number; method?: string; note?: string }

/** Notification (cloche) : événement à voir, envoyé aussi par email si demandé. */
export type NotifKind = 'devis_expire' | 'facture_echue' | 'devis_signe' | 'devis_refuse' | 'devis_remarque' | 'devis_vu' | 'statut' | 'note'
  | 'stock_critique' | 'contrat_fin' | 'document_expire' | 'tache' | 'bon_commande' | 'proprietaire' | 'mail_recu' | 'presta' | 'peppol_echec';
export const NOTIF_LABELS: Record<NotifKind, string> = {
  devis_expire: 'Devis expiré', facture_echue: 'Facture échue', devis_signe: 'Devis accepté en ligne', devis_refuse: 'Devis refusé en ligne',
  devis_remarque: 'Demande de modification d\'un devis', devis_vu: 'Devis consulté', statut: 'Statut modifié', note: 'Nouvelle note',
  stock_critique: 'Stock critique', contrat_fin: 'Contrat qui se termine', document_expire: 'Document du personnel expiré', tache: 'Tâche en retard',
  bon_commande: 'Bon de commande à approuver', proprietaire: 'Un propriétaire bloque son matériel', mail_recu: 'Mail reçu',
  presta: 'Prestation à compléter',
  peppol_echec: 'Facture pas arrivée par Peppol',
};
export interface Notification extends Base {
  kind: NotifKind;
  title: string;
  text: string;
  /** page à ouvrir (#/projets/…) */
  link?: string;
  read?: boolean;
  /** clé unique : une même alerte n'est jamais créée deux fois */
  key: string;
  emailedAt?: string;
}

/** Mail envoyé depuis FabEvent (registre de communication). */
export interface MailLog extends Base {
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  kind?: string;
  projectId?: ID;
  docId?: ID;
  contactId?: ID;
  personId?: ID;
  ok: boolean;
  error?: string;
  attachments?: string[];
  /** mail reçu sur la boîte des projets (Cc, transfert…) : rangé dans un projet, ou à classer */
  incoming?: boolean;
  from?: string;
  fromName?: string;
  text?: string;
  /** comment le projet a été trouvé : numéro du projet, ou adresse du client ; absent = à classer */
  matchedBy?: 'numero' | 'client' | 'manuel';
  /** pièces jointes rangées dans les fichiers du projet */
  fileIds?: ID[];
  /** mail reçu déjà ouvert dans FabEvent */
  read?: boolean;
}

export type PurchaseStatus = 'brouillon' | 'a_approuver' | 'approuve' | 'envoye' | 'termine' | 'refuse' | 'annule';
export const PURCHASE_LABELS: Record<PurchaseStatus, string> = {
  brouillon: 'Brouillon', a_approuver: 'À approuver', approuve: 'Approuvé', envoye: 'Envoyé', termine: 'Terminé', refuse: 'Refusé', annule: 'Annulé',
};
/** Bon de commande à un fournisseur (coûts, sous-locations ou achat hors projet), avec approbation. */
export interface PurchaseOrder extends Base {
  number: string;
  supplierId?: ID;
  supplierName?: string;
  projectId?: ID;
  status: PurchaseStatus;
  lines: { id: ID; text: string; qty: number; unitPrice: number; costId?: ID; subrentalId?: ID }[];
  /** montant HT approuvé : au-delà, une nouvelle approbation est demandée */
  approvedAmount?: number;
  approvedBy?: string;
  approvedAt?: string;
  history?: { at: string; event: string; by?: string }[];
  notes?: string;
  /** date de livraison attendue */
  due?: string;
}

export interface CompanyInfo {
  name: string;
  address?: string;
  email?: string;
  /** adresse « Répondre à » des mails envoyés par FabEvent (expéditeur : noreply) ; vide = email de la société */
  replyTo?: string;
  phone?: string;
  siret?: string;
  vatNumber?: string;
  iban?: string;
  bic?: string;
  logo?: string;
  country?: string;
  postalCode?: string;
  city?: string;
  street?: string;
  /** identifiant Peppol, ex. 0208:0123456789 (BE) ou 0009:SIRET (FR) */
  peppolId?: string;
  /** forme juridique et registre (obligatoire en Belgique) : ex. « SRL · RPM Liège, division Liège » */
  rpm?: string;
  /** régime de la franchise des petites entreprises (art. 56bis du Code de la TVA) : aucune TVA facturée, mention obligatoire */
  vatFranchise?: boolean;
}

export interface Settings {
  id: 'main';
  company: CompanyInfo;
  vatRate: number;
  /** l'ancien taux par défaut (20 %) a été remplacé par 21 % (une seule fois) */
  vatDefaultFixed?: boolean;
  /** facteur par nombre de jours : index 0 = 1 jour */
  factors: number[];
  factorExtraPerDay: number;
  quoteValidityDays: number;
  paymentDays: number;
  /** mentions légales par régime de TVA */
  vatMentions?: Partial<Record<VatRegime, string>>;
  /** communication structurée belge (+++…+++) sur les factures */
  structuredComm?: boolean;
  /** nouveau délai accordé par un rappel (jours) */
  reminderDays?: number;
  /** heures supplémentaires : au-delà de X heures par jour, majoration en % */
  overtimeAfter?: number;
  overtimeRate?: number;
  /** prix au km par défaut pour le transport */
  pricePerKm?: number;
  /** allers-retours par défaut (livraison + reprise = 2) */
  defaultTrips?: number;
  footer: string;
  appUrl: string;
  counters: Record<string, number>;
  projectTypes?: { name: string; color: string; moments?: ID[]; termsId?: ID; seriesId?: ID }[];
  /** QR des étiquettes = lien vers la fiche (lisible avec l'appareil photo de n'importe quel téléphone) */
  qrLink?: boolean;
  /** clé des fiches publiques du matériel (public.php?f=<clé>&c=<code>) : sans clé, pas de fiche publique */
  publicCardKey?: string;
  /** modèles d'étiquettes créés par l'utilisateur (planches A4, rouleaux) */
  labelTemplates?: import('./labelTemplates').LabelTemplate[];
  /** étiquettes de flight case : file d'impression, variantes de mon logo, logos des marques */
  fcLabels?: import('./flightLabels').FcSettings;
  /** modèle d'étiquette proposé d'office sur la page Étiquettes */
  labelDefault?: string;
  /** modèles d'étiquettes standard masqués (inutiles pour cette société) */
  labelHidden?: string[];
  /** lettre des codes du matériel quand aucun dépôt n'est déclaré (F par défaut) */
  codeLetter?: string;
  /** 1re lettre des codes du matériel : le dépôt (défaut) ou le propriétaire (codeLetter = la mienne, owners[].letter) */
  codeScheme?: 'depot' | 'proprietaire';
  /** moments de facturation (au plus 3 par projet) */
  invoiceMoments?: InvoiceMoment[];
  /** assurance matériel par défaut (% du prix de location, 0 = aucune) */
  insurancePct?: number;
  /** conditions générales imprimées après les devis (et les factures si coché) */
  terms?: string;
  termsOnInvoices?: boolean;
  /** catalogue des fonctions : tarif facturé au client, quel que soit le prestataire */
  crewFunctions?: CrewFunction[];
  depots?: Depot[];
  /** propriétaires du matériel que je gère sans qu'il soit à moi */
  owners?: EquipmentOwner[];
  customFields?: CustomField[];
  /** nouveaux postes en planification finale par défaut */
  crewFinalByDefault?: boolean;
  /** listes de postes préétablies (ex. « Équipe son conférence ») avec leur tarif client prévu */
  crewPresets?: CrewPreset[];
  /** clé du formulaire d'inscription des techniciens (lien public) ; vide = formulaire fermé */
  signupKey?: string;
  /** modèles de mail par type d'envoi */
  mailTemplates?: MailTemplate[];
  templates?: DocTemplates;
  /** jours importants (fériés, salons…) : signalés dans les plannings, rien n'est bloqué */
  importantDays?: ImportantDay[];
  /** notifications : types désactivés et adresse qui les reçoit aussi par email */
  notifOff?: NotifKind[];
  notifEmail?: string;
  /** devis en ligne : mot de passe demandé d'office, texte d'accueil, signature d'un devis expiré permise */
  quotePassword?: boolean;
  quoteWelcome?: string;
  quoteAllowExpired?: boolean;
  /** grilles de coefficients supplémentaires (la grille « factors » reste la grille par défaut) */
  factorGroups?: FactorGroup[];
  /** comptes comptables (grand livre) et compte par défaut de chaque partie */
  ledgers?: Ledger[];
  ledgerDefaults?: Partial<Record<'location' | 'vente' | 'personnel' | 'transport' | 'frais' | 'assurance', ID>>;
  /** modes de paiement (virement, carte…) */
  paymentMethods?: string[];
  /** conditions supplémentaires nommées, choisies par type de projet ou par projet */
  extraTerms?: { id: ID; name: string; text: string }[];
  /** séries de numéros nommées (préfixe + compteur) choisies par type de projet */
  numberSeries?: NumberSeries[];
  /** paramètres des mails : copie cachée par type, signature commune, facture UBL jointe d'office */
  mailBcc?: { all?: string; invoices?: string; quotes?: string; crew?: string };
  mailSignature?: string;
  attachUbl?: boolean;
  /** rôles personnalisés : pages autorisées et droits */
  customRoles?: CustomRole[];
  /** webhooks : appel d'une adresse (Zapier, Make…) à chaque événement choisi */
  webhooks?: { id: ID; url: string; events: WebhookEvent[] }[];
  /** formules d'appel proposées sur les personnes de contact */
  salutations?: string[];
  /** Mes prestations (technicien freelance) : domicile, prix au km par défaut, agenda, rappels */
  presta?: PrestaSettings;
}

export interface ImportantDay { id: ID; date: string; name: string; yearly?: boolean }
interface FactorGroup { id: ID; name: string; factors: number[]; extraPerDay: number }
export interface Ledger { id: ID; name: string; code: string; side: 'credit' | 'debit' }
export interface NumberSeries { id: ID; name: string; prefix: string; next: number; types: ('devis' | 'facture' | 'contrat' | 'bon_commande')[] }
export type WebhookEvent = 'projet_confirme' | 'document_emis' | 'devis_accepte' | 'facture_payee';
export const WEBHOOK_LABELS: Record<WebhookEvent, string> = {
  projet_confirme: 'Projet confirmé', document_emis: 'Document émis', devis_accepte: 'Devis accepté', facture_payee: 'Facture payée',
};
export type Permission = 'factures' | 'prix' | 'projets' | 'planifier' | 'configuration' | 'approuver' | 'supprimer';
export const PERMISSION_LABELS: Record<Permission, string> = {
  factures: 'Éditer les factures', prix: 'Voir et modifier les prix', projets: 'Créer et modifier les projets', planifier: 'Planifier le personnel',
  configuration: 'Accès aux paramètres', approuver: 'Approuver les bons de commande', supprimer: 'Supprimer des fiches',
};
export interface CustomRole { id: ID; name: string; base: Role; paths: string[]; perms: Permission[] }

/** Ligne d'une checklist libre (bon importé ou liste saisie à la main). */
export interface FreeLine {
  id: ID;
  cat: string;
  /** contenu d'un kit : ligne parente */
  parent: ID | null;
  qty: number;
  name: string;
  code?: string;
  /** article FabEvent reconnu par son code (permet le scan) */
  equipmentId?: ID;
  out: number;
  back: number;
  outSerials?: string[];
  inSerials?: string[];
}

/** Checklist libre : job hors FabEvent, créée depuis un bon (PDF, Word, HTML, texte) ou à la main. */
export interface FreeChecklist extends Base {
  title: string;
  meta: Record<string, string>;
  plan: { label: string; from: string; to: string }[];
  lines: FreeLine[];
  phase: 'sortie' | 'retour';
  missingSent?: boolean;
  lostSent?: string[];
  /** projet FabEvent créé à partir de cette liste */
  projectId?: ID;
}

/* ---------- Mes prestations : le propriétaire, technicien freelance pour d'autres sociétés ---------- */

/**
 * Statut d'une prestation :
 *  - a_trier : événement d'agenda importé, pas encore classé (presta ou perso) ;
 *  - ignoree : événement perso (garde son agendaUid pour ne jamais réapparaître à l'import) ;
 *  - planifiee : prestation à venir ;
 *  - a_completer : la fin est passée, le formulaire (heures, trajet, frais) n'est pas rempli ;
 *  - completee : enregistrée, prête à facturer ;
 *  - facturee : liée à une facture (docId).
 */
export type PrestaStatus = 'a_trier' | 'ignoree' | 'planifiee' | 'a_completer' | 'completee' | 'facturee';
export const PRESTA_STATUS_LABELS: Record<PrestaStatus, string> = {
  a_trier: 'À trier', ignoree: 'Ignorée', planifiee: 'Planifiée', a_completer: 'À compléter', completee: 'Complétée', facturee: 'Facturée',
};
/** Tarif : forfait journée (N heures comprises + heures sup.), taux horaire × heures, ou montant libre par presta. */
export type PrestaRateMode = 'forfait' | 'horaire' | 'libre';
export const PRESTA_RATE_LABELS: Record<PrestaRateMode, string> = { forfait: 'Forfait journée', horaire: 'Taux horaire', libre: 'Montant libre' };
/**
 * Trajet : aucun ; complet (aller-retour complet × €/km) ; franchise (seuil S km : km facturés par
 * aller-retour = max(0, aller − S) × 2).
 */
export type PrestaTravelMode = 'aucun' | 'complet' | 'franchise';
export const PRESTA_TRAVEL_LABELS: Record<PrestaTravelMode, string> = { aucun: 'Pas de trajet facturé', complet: 'Aller-retour complet', franchise: 'Avec franchise' };
/** Facturation : une facture par presta, ou un récapitulatif mensuel par client. */
export type PrestaBilling = 'presta' | 'mois';
/**
 * TVA des frais refacturés (parking, repas, autres frais) : TVA comprise dans le montant (montant ÷ 1,21 + 21 %, défaut),
 * ou 21 % en plus du montant. (« sans » : ancien choix débours, plus proposé, compté comme « TVA comprise » : rien à 0 %.)
 * Un frais payé à mon nom fait partie du prix de la prestation (art. 26) : il est soumis à la TVA.
 */
export type PrestaParkingVat = 'sans' | 'comprise' | 'en_plus';
/** choix proposés ('sans' n'est plus proposé : ancienne valeur, comptée comme « TVA comprise ») */
export const PRESTA_PARKING_VAT_LABELS: Record<'comprise' | 'en_plus', string> = { comprise: 'TVA comprise', en_plus: 'TVA en plus' };
export const PRESTA_BILLING_LABELS: Record<PrestaBilling, string> = { presta: 'Une facture par prestation', mois: 'Récapitulatif mensuel' };
export type PrestaSource = 'manuel' | 'agenda';
export type PrestaExpenseType = 'parking' | 'repas' | 'autre';
export const PRESTA_EXPENSE_LABELS: Record<PrestaExpenseType, string> = { parking: 'Parking', repas: 'Repas', autre: 'Frais' };

/**
 * Règles de facturation de mes prestations chez un client (Contact.prestaRules). Une prestation peut les
 * surcharger (Prestation.rules) ; effectiveRules() de src/prestations.ts fusionne le tout avec les valeurs par défaut.
 * Montants HTVA, sauf le forfait repas (refacturé tel quel, sans TVA ajoutée).
 */
export interface ClientPrestaRules {
  /** mode de tarif (défaut : forfait) */
  rateMode?: PrestaRateMode;
  /** forfait journée : prix HT d'une journée, heures comprises (défaut 8) et taux horaire HT des heures au-delà */
  dayRate?: number;
  dayHours?: number;
  overtimeRate?: number;
  /** taux horaire HT (mode « horaire ») */
  hourlyRate?: number;
  /** arrondi des heures prestées, en minutes : 15 = au quart d'heure, 30, 60 = à l'heure (défaut), 0 = exact */
  roundMinutes?: number;
  /** trajet (défaut : aucun), seuil de la franchise en km (défaut 50), prix au km HT (défaut : réglages) */
  travel?: PrestaTravelMode;
  freeKm?: number;
  perKm?: number;
  /** adresse du dépôt du client : destination du trajet quand je conduis un véhicule de la boîte */
  depotAddress?: string;
  /** distance aller domicile → dépôt du client (km), calculée ou saisie */
  depotKm?: number;
  /** forfait repas par jour travaillé (montant ; TVA selon expenseVat) ; absent ou 0 = aucun */
  mealAllowance?: number;
  /** parking refacturé : TVA comprise dans le ticket (défaut), TVA en plus du ticket, ou débours sans TVA */
  parkingVat?: PrestaParkingVat;
  /** forfait repas, repas et autres frais refacturés : TVA comprise (défaut), TVA en plus, ou débours sans TVA */
  expenseVat?: PrestaParkingVat;
  /** mots qui, dans le titre ou le lieu d'un événement d'agenda, désignent ce client (ex. « Forest National, AB ») */
  agendaKeywords?: string;
  /** une facture par presta (défaut) ou un récap mensuel */
  billing?: PrestaBilling;
}

/** Une journée d'une prestation. */
export interface PrestaDay {
  id: ID;
  /** AAAA-MM-JJ */
  date: string;
  /** étape du job ce jour (« Montage », « Presta », « Démontage ») : lue dans l'agenda de la société, ou saisie à la main */
  label?: string;
  /** étape saisie (ou corrigée) à la main : la lecture de l'agenda ne la remplace plus */
  labelManual?: boolean;
  /** heures de début et de fin (HH:MM) ; une fin avant le début = fin le lendemain */
  start?: string;
  end?: string;
  /** nombre d'heures prestées saisi directement (pause déjà déduite) : prioritaire sur début/fin */
  hours?: number;
  /** pause (minutes), déduite de début → fin */
  breakMinutes?: number;
  /** allers-retours facturés ce jour (défaut 1 ; 0 = pas de trajet ce jour) */
  trips?: number;
  /** distance aller de ce jour (km), si elle diffère de celle de la presta */
  oneWayKm?: number;
  /** véhicule de la boîte ce jour (sinon : celui de la presta) */
  companyVehicle?: boolean;
  /** forfait repas ce jour (défaut : oui quand le client a un forfait repas) */
  meal?: boolean;
}

/** Frais refacturés tels quels (montant TTC, aucune TVA ajoutée). */
export interface PrestaExpense {
  id: ID;
  type: PrestaExpenseType;
  label?: string;
  /** montant TTC */
  amount: number;
  /** AAAA-MM-JJ (facultatif) */
  date?: string;
}

/** Prestation (presta) : un job chez un client (Contact) sur une ou plusieurs journées. Table Dexie « prestations ». */
export interface Prestation extends Base {
  /** client (Contact) ; absent tant que la presta est à trier */
  contactId?: ID;
  title: string;
  /** lieu de la presta (adresse) : destination du trajet, sauf véhicule de la boîte (→ dépôt du client) */
  location?: string;
  /** début et fin (AAAA-MM-JJTHH:MM, heure locale) : la période prévue, ou celle de l'événement d'agenda */
  start: string;
  end: string;
  days: PrestaDay[];
  status: PrestaStatus;
  source: PrestaSource;
  /** UID de l'événement ICS (Google Agenda) : jamais importé deux fois, même ignoré */
  agendaUid?: string;
  /** dernière modification de l'événement d'agenda connue (DTSTAMP / LAST-MODIFIED) */
  agendaStamp?: string;
  /** autres événements d'agenda reliés à cette presta (mon agenda : uid ; agenda d'une société : « co:<id agenda>:<uid> ») :
   *  jamais recréés en double */
  agendaLinks?: string[];
  /** agenda de société qui fixe l'intitulé et les horaires de cette presta (id de CompanyAgenda) */
  agendaCompany?: ID;
  /** version des événements de la société déjà appliquée */
  agendaCoStamp?: string;
  /** supprimée par moi alors qu'elle vient de l'agenda : gardée (invisible) pour que la lecture de l'agenda ne la recrée pas */
  removed?: boolean;
  /** masquée par la lecture de l'agenda (événement disparu, ou doublon) : réapparaît si l'événement revient */
  agendaGone?: boolean;
  /** job créé automatiquement depuis l'agenda (mode « tout est un job »), pas encore confirmé ni modifié par moi :
   *  suit l'agenda (supprimé s'il disparaît) ; effacé dès que j'enregistre le formulaire ou que je le garde */
  agendaAuto?: boolean;
  /** surcharges des règles du client pour cette presta */
  rules?: ClientPrestaRules;
  /** tarifs figés à la validation (règles du client + paramètres généraux + prix au km de ce moment) : les changements
   *  faits ensuite dans les paramètres ou la fiche du client ne changent plus le prix de cette presta */
  frozen?: ClientPrestaRules & { at: string };
  /** montant libre HT de la presta (mode « libre ») */
  freeAmount?: number;
  /** j'ai conduit un véhicule de la boîte : trajet domicile → dépôt du client */
  companyVehicle?: boolean;
  /** distance aller domicile → lieu de la presta (km), calculée (src/geo.ts drivingRoute) ou saisie */
  oneWayKm?: number;
  /** distance saisie à la main (ne pas la recalculer) */
  kmManual?: boolean;
  expenses?: PrestaExpense[];
  notes?: string;
  /** formulaire rempli le… */
  completedAt?: string;
  /** facture liée (statut « facturee ») */
  docId?: ID;
}

/** Abonnement Web Push d'un appareil (rappels « prestation à compléter »). */
export interface PushSubscriptionInfo {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  /** nom de l'appareil (ex. « iPhone de Nicolas ») */
  device?: string;
  createdAt: string;
}

/** Agenda d'une société (client) : ses jobs pour moi, avec les horaires prévus. */
export interface CompanyAgenda {
  id: ID;
  /** société (Contact) à qui sont les jobs de cet agenda */
  contactId: ID;
  /** nom affiché (sinon : la société) */
  label?: string;
  /** adresse iCal secrète : à ne jamais afficher en clair ni partager */
  url: string;
}

/** Réglages de « Mes prestations » (Settings.presta). */
export interface PrestaSettings {
  /** adresse du domicile : point de départ des trajets */
  homeAddress?: string;
  /** prix au km HT par défaut (si le client n'en a pas) */
  perKm?: number;
  /** règles générales de mes prestas (tarif, arrondi, trajet, repas, facturation) : valent pour tout client
   *  qui n'a pas sa propre valeur dans Contact.prestaRules */
  defaultRules?: ClientPrestaRules;
  /** adresse secrète iCal (ICS) de Google Agenda : à ne jamais afficher en clair ni partager */
  agendaUrl?: string;
  /** dernière lecture réussie de l'agenda (ISO) */
  agendaSyncedAt?: string;
  /** agendas automatiques des sociétés pour qui je travaille (adresse iCal secrète, une par société) : intitulé du
   *  job et horaires exacts par jour ; fusionnés avec mon agenda sans créer de doublon (src/agendaSync.ts) */
  companyAgendas?: CompanyAgenda[];
  /** événements de l'agenda : 'jobs' (défaut) = tout est un job, FabEvent propose de supprimer les douteux ;
   *  'trier' = chaque événement est à trier (presta ou perso) */
  agendaMode?: 'jobs' | 'trier';
  /** adresse qui reçoit les rappels « prestation à compléter » */
  reminderEmail?: string;
  /** série de numéros des factures de mes prestations (Paramètres → Séries de numéros) */
  seriesId?: ID;
  /** appareils abonnés aux notifications push */
  pushSubscriptions?: PushSubscriptionInfo[];
}
