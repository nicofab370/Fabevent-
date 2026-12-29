/** Port au hasard pour un serveur de test, jamais un de ceux que fetch (et Chrome) refusent (« bad port »). */
const BAD = new Set([4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);
export function testPort(from: number, span = 300): number {
  for (;;) {
    const p = from + Math.floor(Math.random() * span);
    if (!BAD.has(p)) return p;
  }
}

/*
 * Plages des serveurs de test, toutes distinctes (les fichiers de test tournent en même temps : deux serveurs sur le
 * même port feraient échouer l'un d'eux au hasard) :
 *   5300 compte-server · 5600 sync-server · 6000 securite · 6400 inbox-server · 6700 soustraitant-server
 *   7300 webpush-server · 7700 faux Rentman (sync-server) · 8000 faux Rentman (securite) · 8400 super-admin
 *   8700 peppol-server · 9000 faux Recommand (peppol-server)
 */
