/** Port au hasard pour un serveur de test, jamais un de ceux que fetch (et Chrome) refusent (« bad port »). */
const BAD = new Set([4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);
export function testPort(from: number, span = 300): number {
  for (;;) {
    const p = from + Math.floor(Math.random() * span);
    if (!BAD.has(p)) return p;
  }
}
