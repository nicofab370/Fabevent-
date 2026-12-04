import { afterEach, describe, expect, it, vi } from 'vitest';
import { mySheetLink, newToken, quoteLink, signupLink } from '../../src/mailer';
import { findByCode } from '../../src/codes';
import type { Equipment, SerialUnit } from '../../src/types';

const sansServeur = () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined });
  vi.stubGlobal('location', { protocol: 'http:', hostname: 'localhost', href: 'http://localhost/' });
};
const avecServeur = (url: string) => {
  vi.stubGlobal('localStorage', { getItem: (k: string) => (k === 'fab.sync.url' ? url : null), setItem: () => undefined });
  vi.stubGlobal('location', { protocol: 'https:', hostname: 'exemple.be', href: 'https://exemple.be/app/' });
};
afterEach(() => vi.unstubAllGlobals());

describe('jetons des liens publics', () => {
  it('newToken : longueur demandée, alphabet sans caractères ambigus, valeurs uniques', () => {
    const t = newToken(24);
    expect(t).toHaveLength(24);
    expect(t).toMatch(/^[A-Za-z0-9]+$/);
    expect(t).not.toMatch(/[O0Il1]/);
    expect(new Set(Array.from({ length: 100 }, () => newToken())).size).toBe(100);
  });

  it('liens vides sans serveur de synchronisation', () => {
    sansServeur();
    expect(signupLink('abc')).toBe('');
    expect(mySheetLink('abc')).toBe('');
    expect(quoteLink('abc')).toBe('');
  });

  it('liens construits à côté de sync.php quand le serveur est configuré', () => {
    avecServeur('https://exemple.be/api/sync.php');
    expect(signupLink('K')).toBe('https://exemple.be/api/public.php?s=K');
    expect(mySheetLink('T')).toBe('https://exemple.be/api/public.php?m=T');
    expect(quoteLink('D')).toBe('https://exemple.be/api/public.php?d=D');
  });
});

describe('scan : les autres codes (alias) retrouvent l\'article et l\'unité', () => {
  const eq = (over: Partial<Equipment>): Equipment => ({
    id: 'e1', createdAt: '', updatedAt: '', name: 'Caisson SB18', quantity: 4, dailyPrice: 60, isKit: false, kitItems: [], ...over,
  });
  it('findByCode matche code, code-barres et alias', () => {
    const e = eq({ code: 'F-S-0010', barcode: 'DEMO-SUB', extraCodes: ['ANCIEN-123', 'FOURNISSEUR-9'] });
    expect(findByCode('f-s-0010', [e], [])?.equipment?.id).toBe('e1');
    expect(findByCode('demo-sub', [e], [])?.equipment?.id).toBe('e1');
    expect(findByCode('ancien-123', [e], [])?.equipment?.id).toBe('e1');
    expect(findByCode('FOURNISSEUR-9', [e], [])?.equipment?.id).toBe('e1');
    expect(findByCode('inconnu', [e], [])).toBeUndefined();
  });
  it('findByCode matche les alias d\'une unité sérialisée', () => {
    const e = eq({ trackSerials: true });
    const u: SerialUnit = { id: 'u1', createdAt: '', updatedAt: '', equipmentId: 'e1', serial: 'SN-1', barcode: 'F-S-0010-01', status: 'ok', extraCodes: ['ETIQ-OLD'] };
    expect(findByCode('etiq-old', [e], [u])?.unit?.id).toBe('u1');
  });
});

describe('fiche publique du matériel (QR sans connexion)', () => {
  it('le scanner lit le code des deux sortes de liens', async () => {
    const { codeFromScan } = await import('../../src/codes');
    expect(codeFromScan('https://exemple.be/app/#/q/F-S-0010-03')).toBe('F-S-0010-03');
    expect(codeFromScan('https://exemple.be/api/public.php?f=Kle&c=F-S-0010-03')).toBe('F-S-0010-03');
    expect(codeFromScan('https://exemple.be/api/public.php?f=Kle&c=A%20B')).toBe('A B');
    expect(codeFromScan(' DEMO-SUB ')).toBe('DEMO-SUB');
  });
  it('QR : fiche publique avec serveur et clé, sinon fiche dans FabEvent, rien si la case est décochée', async () => {
    const { qrLinkFor, publicCardUrl } = await import('../../src/publicCard');
    const { defaultSettings } = await import('../../src/db');
    avecServeur('https://exemple.be/api/sync.php');
    const s = { ...defaultSettings, appUrl: 'https://exemple.be/app/', qrLink: true, publicCardKey: 'CLE' };
    expect(qrLinkFor(s)!('F-S 1')).toBe('https://exemple.be/api/public.php?f=CLE&c=F-S%201');
    expect(qrLinkFor({ ...s, publicCardKey: undefined })!('X')).toBe('https://exemple.be/app/#/q/X');
    expect(qrLinkFor({ ...s, qrLink: false })).toBeUndefined();
    sansServeur();
    expect(publicCardUrl(s, 'X')).toBe('');
    expect(qrLinkFor(s)!('X')).toBe('https://exemple.be/app/#/q/X');
  });
});
