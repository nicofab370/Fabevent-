import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { EmailModal } from '../components/EmailModal';
import type { Attachment } from '../email';
import { htmlToPdf, safeFileName } from '../pdf';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { DOC_CSS, DocRender } from '../components/DocRender';
import { Modal, PageHead } from '../components/ui';
import { refreshDocument, renumberDocument, setStatusDeep } from '../documents';
import { db, getSettings } from '../db';
import { createDocument } from '../documents';
import type { Doc, DocStatus, SnapshotSub } from '../types';
import { DOC_LABELS, DOC_STATUS_LABELS, INVOICE_TYPES } from '../types';
import { buildUbl, peppolIssues, peppolProblems, withLiveIds, type UblPdf } from '../ubl';
import type { PeppolIssue } from '../ubl';
import { download, fmtDate, fmtRange, money, orderedSubprojects, parseNumber, save, subKey } from '../utils';
import { newToken, quoteLink, quotePasswordFor } from '../mailer';
import { Icon } from '../components/Icon';
import { DocOptions, InternalNotes, OnlineQuotePanel, PaymentsPanel, withEvent } from '../components/DocExtras';
import { fireWebhook } from '../webhooks';
import { PeppolPanel, PeppolSendModal, useCanPeppol } from '../components/PeppolSend';
import { peppolLocked } from '../peppolState';

export default function DocumentView() {
  const { id } = useParams();
  const nav = useNavigate();
  const ref = useRef<HTMLDivElement>(null);
  /** HTML du devis pour la page du devis en ligne (le client le consulte tel quel) */
  const htmlForClient = () => (ref.current ? `<style>${DOC_CSS}</style>${ref.current.innerHTML}` : undefined);
  const [mailing, setMailing] = useState(false);
  /** document tel qu'au moment d'ouvrir le mail (lien et mot de passe du devis en ligne compris) */
  const [mailDoc, setMailDoc] = useState<Doc | null>(null);
  const [busy, setBusy] = useState(false);
  /** informations Peppol manquantes : fenêtre avec un lien vers chaque champ à remplir */
  const [peppol, setPeppol] = useState<{ issues: PeppolIssue[]; doc: Doc } | null>(null);
  /** facture prête à envoyer par Peppol (identifiants à jour) : fenêtre de confirmation */
  const [sending, setSending] = useState<Doc | null>(null);
  const canPeppol = useCanPeppol();
  const [quoteUrl, setQuoteUrl] = useState<string | null>(null);
  const [qMsg, setQMsg] = useState('');
  const [ordering, setOrdering] = useState(false);
  const doc = useLiveQuery(() => db.docs.get(id!), [id]);
  // devis en ligne : la version consultable par le client est figée à la mise en ligne (la même que le PDF envoyé) ;
  // seul un devis mis en ligne avant cette fonction, sans version enregistrée, la reçoit une fois
  useEffect(() => {
    if (!doc || doc.type !== 'devis' || !doc.publicToken || doc.publicHtml) return;
    const t = setTimeout(() => { const h = htmlForClient(); if (h) void save(db.docs, { ...doc, publicHtml: h }); }, 800);
    return () => clearTimeout(t);
  });
  const siblings = useLiveQuery(
    async () => (doc ? (await db.docs.where({ projectId: doc.projectId }).toArray()).filter((d) => d.type === doc.type).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) : []),
    [doc?.projectId, doc?.type],
  ) || [];
  /** emails des techniciens affectés au projet */
  const crewEmails = useLiveQuery(async () => {
    if (!doc) return [];
    const crew = await db.crew.where({ projectId: doc.projectId }).toArray();
    const people = await db.people.toArray();
    const pm = new Map(people.map((x) => [x.id, x]));
    return crew.map((c) => (c.personId ? pm.get(c.personId)?.email : undefined)).filter((e): e is string => !!e);
  }, [doc?.id, doc?.projectId]) || [];
  /** adresses liées au projet, proposées en premier dans les destinataires ; feuille de route / bon de sortie : les techniciens seuls, pas le client */
  const hints = useLiveQuery(async () => {
    if (!doc) return [];
    const p = await db.projects.get(doc.projectId);
    const client = p?.clientId ? await db.contacts.get(p.clientId) : undefined;
    const venue = p?.venueId ? await db.contacts.get(p.venueId) : undefined;
    const out: string[] = [];
    const push = (e?: string) => { if (e && !out.includes(e)) out.push(e); };
    if (doc.type === 'feuille_route' || doc.type === 'bon_sortie') for (const e of crewEmails) push(e);
    else {
      push(client?.email); for (const pe of client?.persons || []) push(pe.email); for (const d of client?.departments || []) push(d.email);
      push(venue?.email); for (const pe of venue?.persons || []) push(pe.email);
      for (const e of crewEmails) push(e);
    }
    return out;
  }, [doc?.id, doc?.projectId, doc?.type, crewEmails.join(',')]) || [];
  if (!doc) return <p>Chargement…</p>;

  const isInvoice = INVOICE_TYPES.includes(doc.type);
  const title = `${DOC_LABELS[doc.type]} ${doc.number}${!isInvoice ? ' v' + doc.version : ''}`;
  /** déplace une salle (sous-projet figé) d'un cran dans le document et fige le nouvel ordre */
  const moveSub = async (sp: SnapshotSub, dir: -1 | 1) => {
    const arr = orderedSubprojects(doc);
    const i = arr.findIndex((x) => subKey(x) === subKey(sp));
    const j = i + dir;
    if (i < 0 || j < 0 || j >= arr.length) return;
    const keys = arr.map(subKey);
    [keys[i], keys[j]] = [keys[j], keys[i]];
    await save(db.docs, { ...doc, subOrder: keys });
  };
  /** facture complète pour Peppol, avec les identifiants à jour (fiche du client, Paramètres) ; sinon la fenêtre de ce qui manque */
  const peppolReady = async (): Promise<Doc | null> => {
    const st = await getSettings();
    const cl = doc.snapshot.client?.id ? await db.contacts.get(doc.snapshot.client.id) : undefined;
    const d = withLiveIds(doc, st.company, cl);
    const issues = peppolIssues(d);
    if (issues.length) { setPeppol({ issues, doc: d }); return null; }
    return d;
  };
  const askPeppol = async () => { const d = await peppolReady(); if (d) setSending(d); };
  const peppolXml = async (d: Doc) => {
    const pdf = await ublPdf();
    if (!pdf) throw new Error('Le PDF de la facture n\'a pas pu être créé : réessaie.');
    return buildUbl(d, pdf);
  };
  const exportPeppol = async () => {
    const d = await peppolReady();
    if (d) download(`${doc.number}.xml`, buildUbl(d, await ublPdf()), 'application/xml');
  };
  /** PDF de la facture, joint dans le fichier Peppol (le logiciel du client l'affiche) ; absent s'il ne peut pas être généré */
  const ublPdf = async (made?: Attachment): Promise<UblPdf | undefined> => {
    try {
      const a = made || await makePdf();
      const bytes = new Uint8Array(await a.blob.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return { name: a.name, base64: btoa(bin) };
    } catch {
      return undefined;
    }
  };
  const makeCreditNote = async () => {
    const answer = prompt(`Montant HT à créditer (laisser vide = avoir total de ${doc.snapshot.totalHT.toFixed(2)} €)`, '');
    if (answer === null) return;
    const amountHT = answer.trim() ? parseNumber(answer) : undefined;
    const credit = await createDocument(doc.projectId, 'avoir', { invoiceId: doc.id, amountHT });
    nav('/documents/' + credit.id);
  };
  const exportHtml = () => {
    const body = ref.current?.innerHTML || '';
    download(`${doc.number}-v${doc.version}.html`,
      `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{margin:0;background:#fff}${DOC_CSS}</style></head><body>${body}</body></html>`,
      'text/html;charset=utf-8');
  };
  /** PDF du document tel qu'affiché (figé), pour l'email ou le téléchargement */
  const makePdf = async (): Promise<Attachment> => ({
    name: `${safeFileName(doc.fileName || title)}.pdf`, type: 'application/pdf', blob: await htmlToPdf(ref.current?.innerHTML || '', DOC_CSS),
  });
  const attachments = async (): Promise<Attachment[]> => {
    const pdf = await makePdf();
    const list = [pdf];
    // facture : le XML Peppol (UBL) est joint s'il est complet
    const st = await getSettings();
    const cl = doc.snapshot.client?.id ? await db.contacts.get(doc.snapshot.client.id) : undefined;
    const d = withLiveIds(doc, st.company, cl);
    if (isInvoice && st.attachUbl !== false && !peppolProblems(d).length) list.push({ name: `${doc.number}.xml`, type: 'application/xml', blob: new Blob([buildUbl(d, await ublPdf(pdf))], { type: 'application/xml' }) });
    return list;
  };
  /** client : « Bonjour Madame Dupont » (formule d'appel + nom), sinon « Madame, Monsieur » ; jamais le prénom seul */
  const salutation = () => {
    const name = (doc.contactPerson || '').trim();
    const title = doc.snapshot.client?.persons?.find((p) => p.name === doc.contactPerson)?.title?.trim();
    if (title && name) return `Bonjour ${title} ${name.split(/\s+/).slice(1).join(' ') || name}`;
    if (title) return `Bonjour ${title}`;
    return 'Madame, Monsieur';
  };
  /** devis : lien du devis en ligne et mot de passe, insérés dans le mail */
  const access = (d: Doc = doc) => {
    const link = d.type === 'devis' && d.publicToken && !d.publicDisabled ? quoteLink(d.publicToken) : '';
    return link ? `Vous pouvez consulter le devis, choisir les options et le signer en ligne :\n${link}${d.publicPassword ? `\nMot de passe : ${d.publicPassword}` : ''}` : '';
  };
  /** avant d'écrire le mail d'un devis : le devis est mis en ligne, avec un mot de passe */
  const openMail = async () => {
    if (doc.type === 'devis' && quoteLink('x') && (!doc.publicToken || !doc.publicPassword || doc.publicDisabled)) {
      const next = { ...doc, publicToken: doc.publicToken || newToken(24), publicPassword: doc.publicPassword || quotePasswordFor(doc), publicDisabled: undefined, publicHtml: doc.publicHtml || htmlForClient() };
      await save(db.docs, withEvent(next, doc.publicToken ? (doc.publicDisabled ? 'en_ligne' : 'mot_de_passe') : 'publie'));
      setMailDoc(next);
    } else setMailDoc(doc);
    setMailing(true);
  };
  const mailDraft = (d: Doc = doc) => ({
    // feuille de route / bon de sortie : envoyés aux techniciens concernés, jamais au client
    to: (doc.type === 'feuille_route' || doc.type === 'bon_sortie') ? crewEmails.join(', ') : doc.snapshot.contactEmail || doc.snapshot.department?.email || doc.snapshot.client?.email || '',
    subject: doc.mailSubject || `${title} — ${doc.snapshot.project.name}`,
    body: (doc.type === 'feuille_route' || doc.type === 'bon_sortie')
      ? `Bonjour,\n\nVoici le document ${doc.number} pour « ${doc.snapshot.project.name} ».\n\nCordialement,\n${doc.snapshot.company.name}`
      : `${salutation()},\n\nVeuillez trouver ci-joint notre ${DOC_LABELS[doc.type].toLowerCase()} ${doc.number} pour « ${doc.snapshot.project.name} ».${access(d) ? `\n\n${access(d)}` : ''}\n\nNous vous prions d'agréer nos salutations distinguées.\n${doc.snapshot.company.name}`,
  });

  /** variables des modèles de mail */
  const mailVars = (d: Doc = doc) => {
    const sn = doc.snapshot;
    return {
      prenom: doc.contactPerson?.split(' ')[0] || '', client: sn.client?.company, projet: sn.project.name, numero: doc.number, lieu: sn.project.venue,
      dates: sn.project.start ? fmtRange(sn.project.start, sn.project.end) : '', montant: money(sn.totalTTC), echeance: sn.dueDate ? fmtDate(sn.dueDate, false) : '',
      societe: sn.company.name, contact: sn.contacts?.map((c) => `${c.name}${c.phone ? ' ' + c.phone : ''}`).join(', '),
      lien: doc.type === 'devis' && doc.publicToken ? quoteLink(doc.publicToken) : '',
      lien_devis: d.publicToken ? quoteLink(d.publicToken) : '', mot_de_passe: d.publicPassword || '', acces_devis: access(d),
      formule: doc.snapshot.client?.persons?.find((p) => p.name === doc.contactPerson)?.title || '',
      salutation: salutation(),
    };
  };

  return (
    <>
      <style>{DOC_CSS}</style>
      <div className="no-print">
        <PageHead title={title}>
          <Link to={'/projets/' + doc.projectId + '?onglet=finances'} state={{ restore: true }}><button className="secondary" title="Revenir au projet, à l'endroit où tu étais dans Finances & documents"><Icon name="arrow-left" />Projet</button></Link>
          <select value={doc.status} style={{ width: 'auto' }} onChange={async (e) => {
            const status = e.target.value as DocStatus;
            await save(db.docs, withEvent({ ...doc, status }, 'statut : ' + DOC_STATUS_LABELS[status]));
            // devis accepté = projet confirmé (le matériel passe en réservation ferme)
            if (doc.type === 'devis' && status === 'accepte') { await setStatusDeep(doc.projectId, 'confirme', ['demande', 'brouillon', 'option']); void fireWebhook('devis_accepte', { number: doc.number, project: doc.snapshot.project.name }); }
            if (status === 'paye') void fireWebhook('facture_payee', { number: doc.number, total: doc.snapshot.totalTTC });
          }}>
            {Object.entries(DOC_STATUS_LABELS).map(([k, v]) => <option key={k} value={k} disabled={k === 'brouillon' && peppolLocked(doc)}>{v}</option>)}
          </select>
          <button onClick={() => window.print()}>Imprimer / PDF</button>
          <button className="secondary" onClick={exportHtml}>Télécharger (HTML)</button>
          <button className="secondary" disabled={busy} onClick={async () => {
            setBusy(true);
            try { const f = await makePdf(); download(f.name, f.blob, f.type); } catch (e) { alert('PDF impossible : ' + (e as Error).message); } finally { setBusy(false); }
          }}>{busy ? 'PDF…' : 'Télécharger le PDF'}</button>
          <button className="secondary" onClick={openMail}>Envoyer par email</button>
          {doc.type === 'devis' && <button className="secondary" title="Lien public : le client accepte ou refuse le devis en ligne (arrive ici, statut « accepté » + projet confirmé)" onClick={async () => {
            let tok = doc.publicToken;
            if (!tok) {
              tok = newToken(24);
              const settings = await db.settings.get('main');
              await save(db.docs, withEvent({ ...doc, publicToken: tok, publicPassword: settings?.quotePassword ? quotePasswordFor(doc) : undefined, publicHtml: htmlForClient() }, 'publie'));
            }
            const u = quoteLink(tok);
            setQuoteUrl(u);
            if (u) await navigator.clipboard?.writeText(u).then(() => setQMsg('Lien d\'acceptation copié.'), () => setQMsg('Sélectionne le lien et copie-le.'));
            else setQMsg('Nécessite FabEvent installé sur un hébergement (serveur de synchronisation).');
          }}>Lien d'acceptation en ligne</button>}
          {isInvoice && canPeppol && !doc.peppol && <button onClick={askPeppol}>Envoyer par Peppol</button>}
          {isInvoice && <button className="secondary" onClick={exportPeppol}>Peppol (XML)</button>}
          {(doc.type === 'facture' || doc.type === 'acompte') && <button className="secondary" onClick={makeCreditNote}>Créer un avoir</button>}
          {(doc.type === 'facture' || doc.type === 'acompte') && doc.status !== 'paye' && (doc.snapshot.dueDate || '9') < new Date().toISOString() && (
            <button className="secondary" onClick={async () => nav('/documents/' + (await createDocument(doc.projectId, 'rappel', { invoiceId: doc.id })).id)}>Envoyer un rappel</button>
          )}
          {!isInvoice && <button className="secondary" onClick={async () => nav('/documents/' + (await createDocument(doc.projectId, doc.type)).id)}>Régénérer (nouvelle version)</button>}
          {doc.type === 'facture' && doc.status === 'brouillon' && !peppolLocked(doc) && (
            <button className="secondary" title="Reprend le contenu actuel du projet (matériel, équipe, transport, frais ajoutés depuis) ; même numéro de facture" onClick={async () => {
              try { await refreshDocument(doc.id); } catch (e) { alert((e as Error).message); }
            }}>Mettre à jour depuis le projet</button>
          )}
          {isInvoice && doc.status === 'brouillon' && !peppolLocked(doc) && (
            <button className="secondary" title="Donne un autre numéro à cette facture (pas encore envoyée) : les factures suivantes reprennent après ce numéro" onClick={async () => {
              const wanted = prompt(`Nouveau numéro pour ${doc.number}.\nLes factures suivantes reprendront après ce numéro (un numéro déjà pris est refusé).`, doc.number);
              if (wanted == null) return;
              try {
                const r = await renumberDocument(doc.id, wanted);
                if (r.doc.number !== doc.number) alert(r.resumed ? `Numéro changé : ${r.doc.number}. La prochaine facture de cette série suivra ce numéro.` : `Numéro changé : ${r.doc.number}. Ce numéro ne suit aucune série (ni F-année-n°, ni un préfixe de Séries de numéros) : la numérotation continue comme avant.`);
              } catch (e) { alert((e as Error).message); }
            }}>Changer le numéro</button>
          )}
          {doc.snapshot.subprojects.length > 1 && !peppolLocked(doc) && (
            <button className="secondary" title="Changer l'ordre des salles (sous-projets) dans ce document : l'ordre choisi s'affiche, s'imprime, s'exporte et s'envoie tel quel" onClick={() => setOrdering(true)}>Ordre des salles</button>
          )}
        </PageHead>
        <div className="info">
          Document figé le {fmtDate(doc.createdAt)} : il ne change plus même si le projet évolue.
          {isInvoice && doc.type === 'facture' && doc.status === 'brouillon' && <> Encore en brouillon : ajoute du matériel ou des frais dans le <Link to={'/projets/' + doc.projectId}>projet</Link>, puis « Mettre à jour depuis le projet ».</>}
          {isInvoice && doc.status !== 'brouillon' && ' Une facture ne se modifie pas : pour la corriger, crée un avoir puis une nouvelle facture.'}
          {siblings.length > 1 && <> Autres versions : {siblings.filter((d) => d.id !== doc.id).map((d) => (
            <Link key={d.id} to={'/documents/' + d.id} style={{ marginRight: 8 }}>{d.number} v{d.version} ({fmtDate(d.createdAt, false)})</Link>
          ))}</>}
        </div>
        {isInvoice && !doc.snapshot.company.iban && (
          <div className="info">Pas d'IBAN renseigné : ajoute-le (et le BIC) dans <Link to="/parametres">Paramètres → Ma société</Link> pour que le QR code de paiement s'imprime sur les factures.</div>
        )}
        {doc.type === 'devis' && (doc.acceptedOptions || []).length > 0 && (
          <div className="info">
            Options acceptées en ligne par le client ({doc.acceptedOptions!.length}) : {doc.snapshot.subprojects.flatMap((s) => s.equipment).filter((l) => l.optId && doc.acceptedOptions!.includes(l.optId)).map((l) => l.name).join(', ')} — passées en lignes facturées.
          </div>
        )}
      </div>
      {doc.type === 'devis' && quoteUrl !== null && quoteUrl && (
        <div className="no-print toolbar" style={{ marginBottom: 10 }}>
          <input readOnly value={quoteUrl} aria-label="Lien public d'acceptation du devis" onFocus={(e) => e.currentTarget.select()} style={{ flex: 1, maxWidth: 'none' }} />
          <button className="secondary small" onClick={() => navigator.clipboard?.writeText(quoteUrl).then(() => setQMsg('Lien copié.'), () => setQMsg('Sélectionne le lien et copie-le.'))}>Copier</button>
          {qMsg && <span className="avail ok">{qMsg}</span>}
        </div>
      )}
      {doc.type === 'devis' && quoteUrl === '' && qMsg && <div className="no-print" style={{ marginBottom: 10 }}><div className="info">{qMsg}</div></div>}
      <div className="doc-side no-print">
        <OnlineQuotePanel doc={doc} />
        {isInvoice && <PeppolPanel doc={doc} onRetry={askPeppol} />}
        <PaymentsPanel doc={doc} />
        <InternalNotes doc={doc} />
        <DocOptions doc={doc} />
      </div>
      <div className="doc-wrap" ref={ref}><DocRender doc={doc} /></div>
      {peppol && (
        <Modal title="Informations manquantes pour Peppol" onClose={() => setPeppol(null)}>
          <ul className="peppol-issues">
            {peppol.issues.map((i, k) => {
              const cid = peppol.doc.snapshot.client?.id;
              const to = i.where === 'company' ? '/parametres' : i.where === 'client' && cid ? '/contacts?ouvrir=' + cid : '/projets/' + doc.projectId;
              const label = i.where === 'company' ? 'Ouvrir Paramètres → Ma société' : i.where === 'client' && cid ? 'Ouvrir la fiche du client' : 'Ouvrir le projet';
              return <li key={k}>{i.text}<br /><Link to={to}>{label}</Link></li>;
            })}
          </ul>
          <p className="muted">Une fois complété, reviens sur cette facture et clique à nouveau sur « Peppol (XML) » : inutile de la refaire.</p>
          <div className="form-actions">
            <button type="button" className="secondary" onClick={async () => { download(`${doc.number}.xml`, buildUbl(peppol.doc, await ublPdf()), 'application/xml'); setPeppol(null); }}>Télécharger quand même</button>
            <button type="button" onClick={() => setPeppol(null)}>Fermer</button>
          </div>
        </Modal>
      )}
      {sending && <PeppolSendModal doc={sending} buildXml={() => peppolXml(sending)} onEmail={() => void openMail()} onClose={() => setSending(null)} />}
      {mailing && (
        <EmailModal initial={mailDraft(mailDoc || doc)} prepare={attachments} onClose={() => setMailing(false)} kind={doc.type} vars={mailVars(mailDoc || doc)} mustInclude={access(mailDoc || doc)} hints={hints}
          meta={{ projectId: doc.projectId, docId: doc.id, contactId: doc.snapshot.client?.id }}
          onSent={async () => { const fresh = await db.docs.get(doc.id); if (fresh) await save(db.docs, withEvent({ ...fresh, status: fresh.status === 'brouillon' ? 'envoye' : fresh.status }, 'envoye')); }} />
      )}
      {ordering && (
        <Modal title="Ordre des salles dans ce document" onClose={() => setOrdering(false)}>
          <p className="muted">Une section par salle (sous-projet), dans cet ordre à l'écran, à l'impression, au PDF et dans l'export XML. Les montants ne changent pas.</p>
          <table className="list"><tbody>
            {orderedSubprojects(doc).map((sp, i, arr) => (
              <tr key={subKey(sp)}>
                <td><strong>{sp.name}</strong><div className="muted">{fmtDate(sp.start)} → {fmtDate(sp.end)}</div></td>
                <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                  <button type="button" className="secondary small" aria-label={`Monter ${sp.name}`} title={`Monter « ${sp.name} » d'un cran`} disabled={i === 0} onClick={() => moveSub(sp, -1)}><Icon name="arrow-up" /></button>{' '}
                  <button type="button" className="secondary small" aria-label={`Descendre ${sp.name}`} title={`Descendre « ${sp.name} » d'un cran`} disabled={i === arr.length - 1} onClick={() => moveSub(sp, 1)}><Icon name="arrow-down" /></button>
                </td>
              </tr>
            ))}
          </tbody></table>
          <div className="toolbar" style={{ marginTop: 12 }}>
            <button type="button" className="secondary" onClick={async () => { const nd = { ...doc }; delete nd.subOrder; await save(db.docs, nd); }}>Ordre du projet (réinitialiser)</button>
          </div>
        </Modal>
      )}
      <div className="no-print" style={{ marginTop: 12 }}>
        {(!isInvoice || (doc.status === 'brouillon' && !peppolLocked(doc))) && <button className="danger small" onClick={async () => {
          if (confirm('Supprimer définitivement ce document ?')) { await db.docs.delete(doc.id); nav('/projets/' + doc.projectId); }
        }}>Supprimer ce document</button>}
      </div>
    </>
  );
}
