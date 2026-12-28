import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { currentWorkspace, db } from './db';
import { DEMO_WORKSPACE, seedDemo } from './demo';
import './fonts.css';
import './styles.css';
import { serverNumber, serverSetCounter, startSync } from './sync';
import { setNumberProvider } from './db';
import { warmUpScanner } from './components/Scanner';
import { installUndo } from './undo';
import { ensureUnitNumbers } from './unitNumbers';
import { ensureSerialCodes } from './autoCodes';
import { applyDoneTransfers } from './transferApply';
import { startAutoTooltips } from './tooltips';
import { installTableSort } from './tableSort';
import { installTableColumns } from './tableColumns';

// Toujours en HTTPS en ligne (mot de passe et données jamais envoyés en clair) ; en local, rien ne change
if (location.protocol === 'http:' && !/^(localhost|127\.|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname)) {
  location.replace('https://' + location.host + location.pathname + location.search + location.hash);
  throw new Error('Passage en HTTPS');
}

// clic sur une notification alors que FabEvent est déjà ouvert : le service worker (push-sw.js) demande d'aller
// sur la page du rappel (ex. #/prestations/<id>, le formulaire de fin de presta)
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (e: MessageEvent) => {
    const d = e.data as { type?: string; url?: string } | null;
    if (d?.type !== 'fabevent-open' || !d.url) return;
    try {
      const u = new URL(d.url, location.href);
      if (u.origin === location.origin && u.hash.startsWith('#/')) location.hash = u.hash.slice(1);
    } catch { /* adresse illisible : on reste où on est */ }
  });
}

// Jamais affiché dans un cadre d'un autre site (on ferait cliquer l'utilisateur sur FabEvent à son insu)
const framedByOther = (() => { if (window.top === window.self) return false; try { return window.top!.location.origin !== location.origin; } catch { return true; } })();
if (framedByOther) {
  document.body.textContent = 'FabEvent ne s\'affiche pas dans une autre page : ouvre-le directement.';
  throw new Error('FabEvent intégré dans un autre site : affichage refusé');
}

installUndo();
installTableSort();
installTableColumns();

// Nouvelle version en ligne : bannière « Mettre à jour » au lieu d'un rechargement d'office, qui ferait perdre
// une saisie en cours (formulaire de presta, paramètres…) pas encore enregistrée
/*
 * Mises à jour : un onglet resté ouvert des jours (ordinateur) ne recharge jamais la page, et le navigateur ne cherche
 * alors pas de nouvelle version d'elle-même — l'appli pouvait rester bloquée sur une vieille version. On vérifie donc
 * toutes les 30 minutes et à chaque retour sur l'onglet ; « Plus tard » repropose la mise à jour 2 heures après.
 */
let showUpdate = () => {};
const updateSW = registerSW({
  immediate: true,
  onRegisteredSW(_url, reg) {
    if (!reg) return;
    const check = () => { if (navigator.onLine) void reg.update().catch(() => undefined); };
    setInterval(check, 30 * 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
    window.addEventListener('online', check);
  },
  onNeedRefresh() { showUpdate(); },
});
showUpdate = () => {
    if (document.getElementById('update-banner')) return;
    const bar = document.createElement('div');
    bar.id = 'update-banner';
    bar.className = 'update-banner';
    bar.setAttribute('role', 'status');
    const txt = document.createElement('span');
    txt.textContent = 'Nouvelle version de FabEvent. Enregistre ce que tu es en train de saisir, puis :';
    const go = document.createElement('button');
    go.type = 'button'; go.textContent = 'Mettre à jour';
    go.onclick = () => { go.disabled = true; void updateSW(true); };
    const later = document.createElement('button');
    later.type = 'button'; later.className = 'secondary'; later.textContent = 'Plus tard';
    later.onclick = () => { bar.remove(); setTimeout(showUpdate, 2 * 60 * 60 * 1000); };
    bar.append(txt, go, later);
    document.body.append(bar);
};

// La base de démo se remplit automatiquement à sa première ouverture
if (currentWorkspace() === DEMO_WORKSPACE && (await db.projects.count()) === 0) {
  await seedDemo().catch((e) => console.error('Échec de la création des données de démo', e));
}

// unités sérialisées sans numéro #x (créées avant, importées) : on les numérote
await ensureUnitNumbers().catch(() => 0);
// articles sérialisés sans code interne : code logique (dépôt-catégorie-numéro), unités = code + numéro #x
await ensureSerialCodes().catch(() => 0);
// transferts définitifs déjà effectués : le stock change vraiment de dépôt (une seule fois)
await applyDoneTransfers().catch(() => 0);

// iPhone : Safari ignore « user-scalable=no » ; on bloque le pincement (le double tap est coupé en CSS)
document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });

// synchronisation automatique entre appareils (si un serveur est configuré)
setNumberProvider(serverNumber, serverSetCounter);
startSync();
startAutoTooltips();
(window.requestIdleCallback || ((f: () => void) => setTimeout(f, 1500)))(() => warmUpScanner());

// Téléphone : tous les tableaux « list » deviennent des fiches (cards-sm) ; chaque case reçoit le titre de sa colonne
// (les documents .doc et les aperçus d'étiquettes .lab restent de vrais tableaux, y compris en impression)
let labelling = 0;
new MutationObserver(() => {
  if (labelling) return;
  labelling = requestAnimationFrame(() => {
    labelling = 0;
    for (const t of document.querySelectorAll<HTMLTableElement>('table.list')) {
      if (t.closest('.doc') || t.closest('.lab') || t.closest('.pdf-root')) continue;
      // le matériel d'un projet a sa propre mise en page compacte (2 lignes par article)
      if (t.classList.contains('eq-table')) continue;
      // sans titres de colonnes : en fiches seulement s'il ne tient pas dans la largeur (téléphone)
      if (!t.querySelector('thead th')) {
        if (!t.classList.contains('cards-sm') && innerWidth <= 640 && t.scrollWidth > t.clientWidth + 2) t.classList.add('cards-sm');
        continue;
      }
      t.classList.add('cards-sm');
      const heads = Array.from(t.querySelectorAll('thead th')).map((th) => th.textContent?.trim() || '');
      for (const tr of t.querySelectorAll('tbody tr')) {
        let i = 0;
        for (const td of Array.from(tr.children) as HTMLElement[]) {
          const label = heads[i] || '';
          if (td.dataset.label !== label) td.dataset.label = label;
          i += (td as HTMLTableCellElement).colSpan || 1;
        }
      }
    }
  });
}).observe(document.body, { childList: true, subtree: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </StrictMode>,
);
