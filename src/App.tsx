import { useEffect, useState } from 'react';
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { alertBadges, useAlerts } from './alerts';
import type { Badge } from './alerts';
import { hasUsers, useUserState } from './auth';
import { Login } from './components/Login';
import { GlobalSearch, openGlobalSearch } from './components/GlobalSearch';
import { pathAllowed, roleHome, setCustomRoles } from './roles';
import { useSettings } from './components/ui';
import { currentWorkspace, db } from './db';
import { patch, save } from './utils';
import { APP_PR, APP_PR_URL, APP_VERSION } from './version';
import { DEMO_WORKSPACE } from './demo';
import Accounting from './pages/Accounting';
import Calendar from './pages/Calendar';
import Contacts from './pages/Contacts';
import Crew from './pages/Crew';
import Dashboard from './pages/Dashboard';
import DocumentView from './pages/DocumentView';
import EquipmentDetail from './pages/EquipmentDetail';
import EquipmentList from './pages/EquipmentList';
import Maintenance from './pages/Maintenance';
import Reports from './pages/Reports';
import Subrentals, { SubrentalDetail } from './pages/Subrentals';
import Inventory from './pages/Inventory';
import Labels from './pages/Labels';
import FlightLabels from './pages/FlightLabels';
import Templates from './pages/Templates';
import Transfers from './pages/Transfers';
import Warehouse from './pages/Warehouse';
import FreeChecklists, { FreeChecklistPage, ProjectChecklist } from './pages/Checklist';
import ProjectDetail from './pages/ProjectDetail';
import Projects from './pages/Projects';
import SettingsPage from './pages/Settings';
import Vehicles from './pages/Vehicles';
import Shortages from './pages/Shortages';
import { SyncBadge, useSyncState } from './components/SyncPanel';
import { BaseSwitcher } from './components/BaseSwitcher';
import { AccountMenu } from './components/AccountMenu';
import { loginRequested, serverOn } from './serverAuth';
import Venues, { VenueDetail } from './pages/Venues';
import CrewAssignmentPage from './pages/crewAssign';
import QrCard from './pages/QrCard';
import { Icon, type IconName } from './components/Icon';
import { OpenTabs } from './components/OpenTabs';
import { useScrollMemory } from './scrollMemory';
import { UndoButton } from './components/UndoButton';
import NotificationsPage, { NotificationBell } from './components/Notifications';
import { checkNotifications } from './notify';
import { QuickAvailability } from './components/QuickAvailability';
import TasksPage from './pages/TasksPage';
import EmailsPage from './pages/EmailsPage';
import { MailPopups } from './components/ReceivedMails';
import MyJobs from './pages/MyJobs';
import PurchaseOrders from './pages/PurchaseOrders';
import Plans from './pages/Plans';
import Owners from './pages/Owners';
import Prestations from './pages/Prestations';
import { Splash } from './splash';

type NavItem = [string, string, IconName];
/** menu : entrées isolées ou sous-menus repliables [titre, icône, entrées] */
const NAV: (NavItem | [string, IconName, NavItem[]])[] = [
  ['/', 'Tableau de bord', 'grid'],
  ['/mes-jobs', 'Mes jobs', 'clock'],
  ['/prestations', 'Mes prestations', 'bolt'],
  ['Projets', 'folder', [
    ['/projets', 'Projets', 'folder'],
    ['/planning', 'Planning', 'calendar'],
    ['/taches', 'Tâches', 'checklist'],
  ]],
  ['Matériel', 'box', [
    ['/materiel', 'Matériel', 'box'],
    ['/entrepot', 'Entrepôt', 'scan'],
    ['/plans', 'Plans des dépôts', 'grid'],
    ['/proprietaires', 'Propriétaires', 'users'],
    ['/penuries', 'Pénuries', 'warning'],
    ['/souslocations', 'Sous-locations', 'swap'],
    ['/maintenance', 'Maintenance', 'wrench'],
  ]],
  ['Équipe', 'user', [
    ['/equipe', 'Équipe', 'user'],
    ['/attribution', 'Attribution', 'user-check'],
    ['/vehicules', 'Véhicules', 'truck'],
  ]],
  ['Carnet d\'adresses', 'users', [
    ['/contacts', 'Contacts', 'users'],
    ['/lieux', 'Lieux', 'building'],
  ]],
  ['Gestion', 'receipt', [
    ['/comptabilite', 'Export comptable', 'receipt'],
    ['/bons-de-commande', 'Bons de commande', 'file'],
    ['/emails', 'Emails', 'mail'],
    ['/rapports', 'Rapports', 'chart'],
  ]],
  ['Configuration', 'sliders', [
    ['/modeles', 'Modèles de documents', 'file'],
    ['/parametres', 'Paramètres', 'sliders'],
  ]],
];
/** initiales pour l'avatar (« Nicolas Fabri » → « NF ») */
const isGroup = (x: NavItem | [string, IconName, NavItem[]]): x is [string, IconName, NavItem[]] => Array.isArray(x[2]);
const onPath = (path: string, to: string) => (to === '/' ? path === '/' : path === to || path.startsWith(to + '/'));
const OPEN_KEY = 'fabevent.menuOpen';
const readOpen = (): string[] => { try { return JSON.parse(localStorage.getItem(OPEN_KEY) || '[]'); } catch { return []; } };

/** En haut de la page ouverte depuis une bulle du menu : ce que compte le nombre */
function BadgeExplain({ b }: { b?: Badge }) {
  if (!b || b.n <= 0) return null;
  return (
    <div className="info badge-explain" role="note">
      <span className="nav-badge">{b.n}</span>
      <div><strong>{b.text}</strong><br /><span className="muted">{b.detail}</span></div>
    </div>
  );
}

/** Retour à la page précédente (dans FabEvent) */
function BackButton() {
  const nav = useNavigate();
  const loc = useLocation();
  const canBack = ((window.history.state as { idx?: number } | null)?.idx || 0) > 0;
  return (
    <button type="button" className="ghost tb-back" disabled={!canBack} onClick={() => nav(-1)} aria-label="Retour à la page précédente" title="Retour à la page précédente" data-path={loc.pathname}>
      <Icon name="arrow-left" /><span className="tb-label">Retour</span>
    </button>
  );
}

export default function App() {
  const [online, setOnline] = useState(navigator.onLine);
  const [menu, setMenu] = useState(false);
  const [openGroups, setOpenGroups] = useState<string[]>(readOpen);
  const toggleGroup = (g: string) => setOpenGroups((o) => { const n = o.includes(g) ? o.filter((x) => x !== g) : [...o, g]; try { localStorage.setItem(OPEN_KEY, JSON.stringify(n)); } catch { /* stockage indisponible */ } return n; });
  const loc = useLocation();
  useScrollMemory();
  const alerts = useAlerts();
  // comptes utilisateurs : verrouillage de la base + menu restreint par rôle
  const { loading: meLoading, user: me } = useUserState();
  const anyUsers = hasUsers();
  const sync = useSyncState();
  // Avec le serveur FabEvent : écran de connexion d'office tant qu'on n'est pas connecté
  // (jamais connecté sur cet appareil, déconnecté, ou session du serveur expirée).
  // Sans serveur (base locale, démo) : verrouillée seulement si la base a des comptes.
  const locked = anyUsers !== undefined && (serverOn()
    ? !me || !me.id || sync.status === 'auth'
    : (anyUsers && !me) || loginRequested());
  const role = me?.role;
  const appSettings = useSettings();
  setCustomRoles(appSettings.customRoles, me);
  /** bulle d'alerte par entrée du menu : le nombre et ce qu'il compte */
  const badge = alertBadges(alerts);
  // devis accepté en ligne avec des options choisies : les lignes passent en « non optionnelles » (facturées), une seule fois
  const pendingOpts = useLiveQuery(() => db.docs.filter((d) => d.type === 'devis' && d.status === 'accepte' && (d.acceptedOptions || []).length > 0 && !d.optionsApplied).toArray(), []) || [];
  useEffect(() => {
    for (const d of pendingOpts) void (async () => {
      for (const id of d.acceptedOptions || []) await patch(db.lines, id, { optional: false });
      await save(db.docs, { ...d, optionsApplied: true });
    })();
  }, [pendingOpts]);
  // TVA par défaut : 21 % (Belgique). L'ancien défaut de 20 %, qui n'existe pas en Belgique, est corrigé une seule fois
  useEffect(() => {
    if (locked) return;
    const t = setTimeout(() => void db.settings.get('main').then((s) => {
      if (s && !s.vatDefaultFixed) return db.settings.update('main', s.vatRate === 20 ? { vatRate: 21, vatDefaultFixed: true } : { vatDefaultFixed: true });
    }).catch(() => undefined), 4000);
    return () => clearTimeout(t);
  }, [locked]);
  useEffect(() => setMenu(false), [loc.pathname, loc.search]);
  // notifications : vérifiées au démarrage puis toutes les heures (devis expirés, factures échues, devis en ligne…)
  useEffect(() => {
    // sous-traitant : ni alertes du bureau, ni liens des propriétaires, ni boîte des projets
    if (locked || role === 'subcontractor') return;
    const run = () => { void checkNotifications().catch(() => undefined); };
    // liens des propriétaires : fiche publiée à jour, blocages faits depuis leur lien notifiés (toutes les 10 minutes)
    const portals = () => { void import('./ownerPortal').then((m) => m.publishOwnerPortals()).catch(() => undefined); };
    const p0 = setTimeout(portals, 5000);
    const pt = setInterval(portals, 600_000);
    // boîte des projets (mails en Cc ou transférés) : relevée à l'ouverture puis toutes les 2 minutes
    const inbox = () => { void import('./inbox').then((m) => m.pollInbox()).catch(() => undefined); };
    const i0 = setTimeout(inbox, 6000);
    const it = setInterval(inbox, 120_000);
    // alerte pour chaque mail reçu (rangé ou à classer), dès qu'il arrive par la synchronisation
    let stopMails: (() => void) | undefined, stopped = false;
    void import('./inbox').then((m) => { if (!stopped) stopMails = m.watchNewMails(); }).catch(() => undefined);
    // factures confiées à Peppol : accusés de réception relus à l'ouverture puis tous les quarts d'heure
    const peppol = () => { if (role === 'admin') void import('./peppol').then((m) => m.checkPeppolSends()).catch(() => undefined); };
    const s0 = setTimeout(peppol, 8000);
    const st = setInterval(peppol, 900_000);
    const t0 = setTimeout(run, 3000);
    const t = setInterval(run, 3600_000);
    return () => { clearTimeout(t0); clearInterval(t); clearTimeout(p0); clearInterval(pt); clearTimeout(i0); clearInterval(it); clearTimeout(s0); clearInterval(st); stopped = true; stopMails?.(); };
  }, [locked, role]);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  // avec le serveur : rien ne s'affiche avant de savoir si l'on est connecté (pas d'application entrevue)
  if ((anyUsers === undefined && serverOn()) || meLoading) return <Splash />;
  if (locked) return <Login />;

  return (
    <div className="layout">
      <aside className={'sidebar' + (menu ? ' open' : '')}>
        <div className="brand">Fab<span>Event</span></div>
        <BaseSwitcher />
        {currentWorkspace() === DEMO_WORKSPACE && <NavLink to="/parametres" className="demo-badge" onClick={() => setMenu(false)}>Données fictives de démo</NavLink>}
        <button type="button" className="ghost side-close" onClick={() => setMenu(false)} aria-label="Fermer le menu"><Icon name="x" /></button>
        <nav>
          {(() => {
            // « Mes jobs » : la page du sous-traitant seulement
            // « Mes prestations » : mes jobs de technicien freelance, réservés à l'admin (propriétaire)
            const allowed = (to: string) => (to === '/mes-jobs' ? role === 'subcontractor' : to === '/prestations' ? !role || role === 'admin' : !role || role === 'admin' || pathAllowed(to, role));
            const link = ([to, label, icon]: NavItem, sub?: boolean) => (
              <NavLink key={to} to={to} end={to === '/'} className={sub ? 'nav-sub' : undefined} onClick={() => setMenu(false)}>
                <Icon name={icon} />{role === 'subcontractor' && to === '/planning' ? 'Mon planning' : label}
                {badge[to]?.n > 0 && <span className="nav-badge" role="img" aria-label={badge[to].text} data-tip={badge[to].text}>{badge[to].n}</span>}
              </NavLink>
            );
            const entries = NAV.map((x) => (isGroup(x) ? ([x[0], x[1], x[2].filter(([to]) => allowed(to))] as [string, IconName, NavItem[]]) : x)).filter((x) => (isGroup(x) ? x[2].length > 0 : allowed(x[0])));
            // menu court (rôle restreint) : liste simple, sans sous-menus
            const count = entries.reduce((n, x) => n + (isGroup(x) ? x[2].length : 1), 0);
            if (count <= 6) return entries.flatMap((x) => (isGroup(x) ? x[2] : [x])).map((x) => link(x));
            return entries.map((x) => {
              if (!isGroup(x)) return link(x);
              const [title, icon, items] = x;
              if (items.length === 1) return link(items[0]);
              const here = items.some(([to]) => onPath(loc.pathname, to));
              const open = here || openGroups.includes(title);
              const alerts = items.reduce((n, [to]) => n + (badge[to]?.n || 0), 0);
              // détail de la bulle d'un menu replié : chaque alerte avec sa page
              const detail = items.filter(([to]) => badge[to]?.n > 0).map(([to, label]) => `• ${badge[to].text} (${label})`).join('\n');
              return (
                <div key={title} className={'nav-group' + (open ? ' open' : '') + (here ? ' here' : '')}>
                  <button type="button" className="nav-group-btn" aria-expanded={open} onClick={() => toggleGroup(title)} disabled={here} title={here ? undefined : open ? 'Replier' : 'Déplier'}>
                    <Icon name={icon} />{title}
                    {!open && alerts > 0 && <span className="nav-badge" role="img" aria-label={detail.replace(/\n/g, ' ; ')} data-tip={detail}>{alerts}</span>}
                    <Icon name={open ? 'chevron-down' : 'chevron-right'} />
                  </button>
                  {open && <div className="nav-items">{items.map((it) => link(it, true))}</div>}
                </div>
              );
            });
          })()}
        </nav>
        <SyncBadge online={online} />
        <div className="side-version">v{APP_VERSION} · <a href={APP_PR_URL} target="_blank" rel="noreferrer">PR #{APP_PR}</a></div>
      </aside>
      {menu && <div className="side-backdrop" onClick={() => setMenu(false)} aria-hidden="true" />}
      {role !== 'subcontractor' && <GlobalSearch role={role} />}
      <div className="content">
      <div className="topbar">
        <button className="ghost tb-menu" onClick={() => setMenu(!menu)} aria-label={menu ? 'Fermer le menu' : 'Menu'} aria-expanded={menu}><Icon name={menu ? 'x' : 'menu'} /></button>
        <BackButton />
        <div className="brand">Fab<span>Event</span></div>
        <button type="button" className="tb-search" onClick={openGlobalSearch} aria-label="Rechercher (Ctrl+K)">
          <Icon name="search" /><span className="tb-search-ph">Rechercher un projet, du matériel, un contact…</span><kbd>Ctrl K</kbd>
        </button>
        <div className="tb-tools">
          {role !== 'subcontractor' && <>
            <UndoButton />
            <QuickAvailability />
            <NotificationBell />
          </>}
          {(!role || role === 'admin') && <NavLink to="/projets?nouveau=1" className="tb-create" title="Nouveau projet" aria-label="Nouveau projet"><Icon name="plus" /></NavLink>}
          {me?.id && anyUsers === true && <AccountMenu me={me} />}
        </div>
      </div>
      <main className="main">
        {role !== 'subcontractor' && <MailPopups />}
        {role !== 'subcontractor' && <OpenTabs />}
        <BadgeExplain b={Object.entries(badge).find(([to]) => onPath(loc.pathname, to))?.[1]} />
        {role && role !== 'admin' && !pathAllowed(loc.pathname, role) ? <Navigate to={roleHome(role)} replace /> : null}
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/projets" element={<Projects />} />
          <Route path="/projets/:id" element={<ProjectDetail />} />
          <Route path="/documents/:id" element={<DocumentView />} />
          <Route path="/planning" element={<Calendar />} />
          <Route path="/mes-jobs" element={<MyJobs />} />
          <Route path="/prestations" element={!role || role === 'admin' ? <Prestations /> : <Navigate to={roleHome(role)} replace />} />
          <Route path="/prestations/:id" element={!role || role === 'admin' ? <Prestations /> : <Navigate to={roleHome(role)} replace />} />
          <Route path="/materiel" element={<EquipmentList />} />
          <Route path="/materiel/:id" element={<EquipmentDetail />} />
          <Route path="/lieux" element={<Venues />} />
          <Route path="/lieux/:id" element={<VenueDetail />} />
          <Route path="/contacts" element={<Contacts />} />
          <Route path="/q/:code" element={<QrCard />} />
          <Route path="/attribution" element={<CrewAssignmentPage />} />
          <Route path="/equipe" element={<Crew />} />
          <Route path="/vehicules" element={<Vehicles />} />
          <Route path="/comptabilite" element={<Accounting />} />
          <Route path="/rapports" element={<Reports />} />
          <Route path="/entrepot" element={<Warehouse />} />
          <Route path="/plans" element={<Plans />} />
          <Route path="/proprietaires" element={<Owners />} />
          <Route path="/entrepot/:id" element={<ProjectChecklist />} />
          <Route path="/checklists" element={<FreeChecklists />} />
          <Route path="/checklists/:id" element={<FreeChecklistPage />} />
          <Route path="/penuries" element={<Shortages />} />
          <Route path="/souslocations" element={<Subrentals />} />
          <Route path="/souslocations/:id" element={<SubrentalDetail />} />
          <Route path="/maintenance" element={<Maintenance />} />
          <Route path="/transferts" element={<Transfers />} />
          <Route path="/modeles" element={<Templates />} />
          <Route path="/etiquettes" element={<Labels />} />
          <Route path="/etiquettes-flight" element={<FlightLabels />} />
          <Route path="/inventaire" element={<Inventory />} />
          <Route path="/import" element={<Navigate to="/parametres?rubrique=imports" replace />} />
          <Route path="/parametres" element={<SettingsPage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/taches" element={<TasksPage />} />
          <Route path="/emails" element={<EmailsPage />} />
          <Route path="/bons-de-commande" element={<PurchaseOrders />} />
          <Route path="*" element={<p>Page introuvable.</p>} />
        </Routes>
      </main>
      </div>
    </div>
  );
}
