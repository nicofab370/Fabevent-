import { useEffect, useRef, useState } from 'react';
import {
  applyBce, applyPlace, applyVat, bceNumber, bceSummary, fmtBce, lookupBce, lookupVat, searchBce, searchPlaces,
  splitVat, type BceHit, type Place,
} from '../lookup';
import type { Contact } from '../types';
import { Icon } from './Icon';

type Draft = Partial<Contact>;

/**
 * Remplir la fiche d'un client, d'un fournisseur ou d'un lieu automatiquement (création comme modification) :
 * - Belgique : Banque-Carrefour des Entreprises (recherche publique) par n° d'entreprise / de TVA, ou par le nom :
 *   nom officiel et forme légale, adresse du siège, n° d'entreprise, n° de TVA (si assujetti), Peppol, téléphone,
 *   e-mail et site s'ils sont publics ; statut (radiée, cessée) signalé. Un n° belge complet saisi dans une fiche
 *   sans adresse remplit la fiche tout seul ;
 * - autre pays : n° de TVA au registre européen (VIES) ;
 * - adresse d'un lieu sur la carte (OpenStreetMap).
 * Rien n'est enregistré avant « Enregistrer » : tout reste modifiable.
 */
export function ContactLookup<T extends Draft>({ c, setC }: { c: T; setC: (c: T) => void }) {
  const [q, setQ] = useState<{ kind: 'bce' | 'map'; text: string } | null>(null);
  const [hits, setHits] = useState<Place[] | null>(null);
  const [bceHits, setBceHits] = useState<BceHit[] | null>(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const number = bceNumber(c.siret) || (splitVat(c.vatNumber || '')?.country === 'BE' ? bceNumber(c.vatNumber) : null);
  const foreignVat = !number && !!c.vatNumber?.trim() && splitVat(c.vatNumber)?.country !== 'BE';

  const fillBce = async (n: string, base: T = c) => {
    setBusy('bce'); setMsg(null); setBceHits(null);
    try {
      const e = await lookupBce(n);
      setC(applyBce(base, e));
      setMsg(bceSummary(e));
      setQ(null);
    } catch (err) { setMsg({ ok: false, text: (err as Error).message }); } finally { setBusy(''); }
  };
  const byVies = async () => {
    setBusy('vat'); setMsg(null);
    try {
      const v = await lookupVat(c.vatNumber || '');
      if (!v.valid) setMsg({ ok: false, text: `N° de TVA ${v.vatNumber} inconnu ou inactif au registre européen (VIES).` });
      else { setC(applyVat(c, v)); setMsg({ ok: true, text: `Rempli depuis le registre TVA européen : ${[v.name, v.address, [v.postalCode, v.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')}. À vérifier.` }); }
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } finally { setBusy(''); }
  };
  const search = async (kind: 'bce' | 'map', text: string) => {
    setBusy(kind); setMsg(null); setHits(null); setBceHits(null);
    try {
      if (kind === 'bce') {
        // un numéro tapé dans la recherche : fiche directe
        const n = bceNumber(text);
        if (n) return await fillBce(n);
        const h = await searchBce(text, c.postalCode || '');
        setBceHits(h);
        if (!h.length) setMsg({ ok: false, text: c.postalCode ? 'Rien trouvé à la BCE avec ce nom et ce code postal : essaie sans le code postal (vide-le) ou avec une partie du nom.' : 'Rien trouvé à la BCE : essaie une partie du nom, ou le n° d’entreprise.' });
      } else {
        const h = await searchPlaces(text);
        setHits(h);
        if (!h.length) setMsg({ ok: false, text: 'Rien trouvé : précise le nom et la ville.' });
      }
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } finally { setBusy(''); }
  };
  const open = (kind: 'bce' | 'map') => {
    const t = kind === 'bce' ? (c.company || '').trim() : [c.company, c.city].filter(Boolean).join(' ');
    setQ({ kind, text: t }); setHits(null); setBceHits(null); setMsg(null);
    if (t) void search(kind, t);
  };
  const pick = (p: Place) => { setC(applyPlace(c, p)); setHits(null); setQ(null); setMsg({ ok: true, text: `Adresse reprise : ${[p.address, p.postalCode, p.city].filter(Boolean).join(', ')}. À vérifier.` }); };

  // n° belge complet tapé dans une fiche encore sans adresse : remplissage automatique (une fois par numéro)
  const auto = useRef('');
  useEffect(() => {
    if (!number || auto.current === number || busy || c.address?.trim()) return;
    auto.current = number;
    const h = setTimeout(() => void fillBce(number), 500);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [number]);

  return (
    <div className="field full lookup">
      <div className="lookup-actions">
        {number ? (
          <button type="button" className="secondary small" disabled={!!busy} onClick={() => void fillBce(number)}
            title="Nom officiel, forme légale, adresse du siège, n° de TVA, contact et statut depuis la Banque-Carrefour des Entreprises">
            <Icon name="search" />{busy === 'bce' ? 'Recherche…' : `Remplir depuis la BCE (${fmtBce(number)})`}
          </button>
        ) : (
          <button type="button" className="secondary small" disabled={!!busy} onClick={() => open('bce')}
            title="Chercher l’entreprise belge par son nom ou son n° à la Banque-Carrefour des Entreprises">
            <Icon name="search" />Chercher à la BCE
          </button>
        )}
        {foreignVat && (
          <button type="button" className="secondary small" disabled={!!busy} onClick={() => void byVies()}
            title="Nom officiel, adresse et pays depuis le registre TVA européen (VIES)">
            <Icon name="search" />{busy === 'vat' ? 'Recherche…' : 'Remplir depuis le n° TVA (VIES)'}
          </button>
        )}
        <button type="button" className="secondary small" disabled={!!busy} onClick={() => open('map')}
          title="Chercher l’adresse sur la carte (OpenStreetMap) d’après le nom et la ville">
          <Icon name="pin" />Chercher l’adresse
        </button>
      </div>
      {q !== null && (
        <div className="lookup-search">
          <input value={q.text} onChange={(e) => setQ({ ...q, text: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void search(q.kind, q.text); } }}
            placeholder={q.kind === 'bce' ? 'Nom de la société ou n° d’entreprise' : 'ex. Parc de la Boverie Liège'}
            aria-label={q.kind === 'bce' ? 'Rechercher à la Banque-Carrefour des Entreprises' : 'Rechercher une adresse'} autoFocus />
          <button type="button" className="small" disabled={!!busy || !q.text.trim()} onClick={() => void search(q.kind, q.text)}>{busy === q.kind ? '…' : 'Chercher'}</button>
          <button type="button" className="ghost small" onClick={() => { setQ(null); setHits(null); setBceHits(null); }}>Fermer</button>
        </div>
      )}
      {bceHits && bceHits.length > 0 && (
        <ul className="lookup-hits">
          {bceHits.map((h) => (
            <li key={h.number}>
              <button type="button" disabled={!!busy} onClick={() => void fillBce(h.number)}>
                <strong>{h.name}{h.struck ? ' · radiée' : h.status && !/actif/i.test(h.status) ? ` · ${h.status.toLowerCase()}` : ''}</strong>
                <span className="muted">{fmtBce(h.number)}{h.person ? ' · indépendant' : ''} · {[h.address, [h.postalCode, h.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || 'adresse non publique'}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {hits && hits.length > 0 && (
        <ul className="lookup-hits">
          {hits.map((h, i) => <li key={i}><button type="button" onClick={() => pick(h)}><strong>{h.name || h.address || h.city}</strong><span className="muted">{h.label}</span></button></li>)}
        </ul>
      )}
      {msg && <p className={'avail ' + (msg.ok ? 'ok' : 'ko')} style={{ margin: '4px 0 0' }}>{msg.text}</p>}
    </div>
  );
}
