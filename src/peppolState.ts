/** Envoi Peppol d'une facture, tel que noté sur le document (le serveur fait foi : table peppol_sends, api/peppol.php). */
export interface PeppolSend {
  /** envoi : en cours ; attente : confiée au réseau ; echec : n'est pas arrivée ; refusee : rien n'est parti ; inconnue : réponse perdue */
  state: 'envoi' | 'attente' | 'livree' | 'echec' | 'refusee' | 'inconnue';
  /** clé de test : rien n'est parti chez le client */
  test: boolean;
  at: string;
  number?: string;
  recipient?: string;
  error?: string;
}
export const PEPPOL_LABELS: Record<PeppolSend['state'], string> = {
  envoi: 'Envoi en cours', attente: 'Envoyée, accusé de réception attendu', livree: 'Livrée au client', echec: 'Pas arrivée chez le client',
  refusee: 'Refusée, rien n\'est parti', inconnue: 'Issue inconnue',
};
type WithSend = { peppol?: PeppolSend } | null | undefined;

/** vraiment partie (ou peut-être partie) : la facture ne se modifie, ne se renumérote et ne se supprime plus */
export const peppolLocked = (d: WithSend) => !!d?.peppol && !d.peppol.test && d.peppol.state !== 'refusee';
/** le client l'a, ou va l'avoir */
export const peppolSent = (d: WithSend) => peppolLocked(d) && (d!.peppol!.state === 'attente' || d!.peppol!.state === 'livree');
