import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { db } from '../db';
import { publicCardUrl } from '../publicCard';
import type { Equipment } from '../types';
import { uid } from '../utils';
import { FileViewer, type ViewFile } from './FileViewer';
import { Icon } from './Icon';
import { useSettings } from './ui';

/** taille maximale d'un document d'article (il voyage vers le serveur pour la fiche publique) */
const MAX = 10 * 1024 * 1024;

/**
 * Fiche publique de l'article (ouverte par le QR, sans connexion) : informations d'utilisation et
 * documents (notice, fiche technique…). Le colisage (contenu, poids, dimensions) vient de la fiche.
 */
export function EquipmentPublicCard({ eq, canEdit }: { eq: Equipment; canEdit: boolean }) {
  const settings = useSettings();
  const files = useLiveQuery(() => db.files.filter((f) => f.equipmentId === eq.id).toArray(), [eq.id]) || [];
  const [viewing, setViewing] = useState<ViewFile | null>(null);
  const url = eq.code ? publicCardUrl(settings, eq.code) : '';
  return (
    <div className="card public-card">
      <h2>Fiche publique (QR)</h2>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        Visible par tous, sans connexion, en scannant le QR de l'étiquette : photo, colisage (contenu, poids, dimensions), informations d'utilisation et documents ci-dessous. Jamais de prix, de client ni de projet.
      </p>
      {eq.usageInfo
        ? <><h3>Informations d'utilisation</h3><p style={{ whiteSpace: 'pre-wrap', marginTop: 4 }}>{eq.usageInfo}</p></>
        : <p className="muted">Pas d'informations d'utilisation{canEdit ? ' — à ajouter avec « Modifier ».' : '.'}</p>}
      <h3>Documents ({files.length})</h3>
      {files.map((f) => (
        <div key={f.id} className="task">
          <a href="#" onClick={(e) => { e.preventDefault(); setViewing(f); }} style={{ flex: 1 }}>{f.name}</a>
          <span className="muted" style={{ fontSize: 12 }}>{Math.max(1, Math.round(f.size / 1024))} Ko</span>
          {canEdit && <button className="ghost" onClick={() => confirm(`Supprimer ${f.name} ?`) && db.files.delete(f.id)} aria-label={`Supprimer ${f.name}`}><Icon name="x" /></button>}
        </div>
      ))}
      {canEdit && (
        <label className="btn secondary small" style={{ marginTop: 8 }}>
          + Joindre un document (notice, fiche technique…)
          <input type="file" multiple hidden onChange={async (e) => {
            for (const file of Array.from(e.target.files || [])) {
              if (file.size > MAX) { alert(`${file.name} dépasse 10 Mo.`); continue; }
              await db.files.put({ id: uid(), projectId: '', equipmentId: eq.id, name: file.name, type: file.type, size: file.size, blob: file, createdAt: new Date().toISOString() });
            }
            e.target.value = '';
          }} />
        </label>
      )}
      <p style={{ marginBottom: 0, fontSize: 13 }}>
        {url
          ? <a href={url} target="_blank" rel="noopener noreferrer">Ouvrir la fiche publique ↗</a>
          : <span className="muted">{!eq.code ? 'L\'article reçoit son code à la première impression d\'étiquette.' : !settings.publicCardKey ? 'Coche « QR = lien vers la fiche publique » sur la page Étiquettes pour l\'activer.' : 'Disponible quand la base est synchronisée avec un serveur.'}</span>}
      </p>
      {viewing && <FileViewer file={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}
