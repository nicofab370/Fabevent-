/**
 * Écran de chargement (même rendu que celui de index.html, styles .boot dans index.html) :
 * affiché pendant la vérification de la connexion et à chaque rechargement, pour ne jamais voir
 * la page clignoter ou l'écran de connexion apparaître un instant.
 */
const MARKUP = '<div class="boot-logo">Fab<span>Event</span></div><div class="boot-spin"></div><div>Chargement…</div>';

export function Splash() {
  return <div className="boot" role="status" aria-label="Chargement de FabEvent" dangerouslySetInnerHTML={{ __html: MARKUP }} />;
}

/** Recouvre la page tout de suite (gardé jusqu'au rechargement). */
export function showLoading() {
  if (document.querySelector('.boot-over')) return;
  const d = document.createElement('div');
  d.className = 'boot boot-over';
  d.setAttribute('role', 'status');
  d.setAttribute('aria-label', 'Chargement de FabEvent');
  d.innerHTML = MARKUP;
  document.body.appendChild(d);
}

/** Recharge l'application derrière l'écran de chargement. */
export function reloadApp() {
  showLoading();
  location.reload();
}
