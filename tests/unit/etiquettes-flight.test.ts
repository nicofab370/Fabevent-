import { describe, expect, it } from 'vitest';
import { A4, FC_GAP, FC_MARGIN, fcBrands, fcDims, fcLabelFrom, fcLabelHtml, fcPrintHtml, fcPrintSize, newFcLabel, packFc, stripBrand, type FcCtx, type FcLabel, type FcSize } from '../../src/flightLabels';
import type { Equipment } from '../../src/types';

const ctx: FcCtx = { logos: [{ id: 'a', name: 'Couleur', src: 'data:image/png;base64,AAA' }], companyName: 'Société', brandLogos: { lenovo: 'data:image/png;base64,LEN' }, footer: 'pied', margin: 2, captions: { client: 'CLIENT/PRODUCTION', location: 'LOCATION', content: 'CONTENT' } };
const lab = (size: FcSize, copies = 1, p: Partial<FcLabel> = {}): FcLabel => ({ ...newFcLabel('contenu', Math.random().toString(36)), size, copies, ...p });
const eq = (p: Partial<Equipment>) => ({ id: p.name, isKit: false, kitItems: [], quantity: 1, ...p }) as unknown as Equipment;

describe('étiquettes flight case : contenu', () => {
  it('retire la marque du titre', () => {
    expect(stripBrand('Lenovo L13', 'Lenovo')).toBe('L13');
    expect(stripBrand('Flight PC lenovo', 'Lenovo')).toBe('Flight PC');
    expect(stripBrand('Lenovo', 'Lenovo')).toBe('Lenovo');
    expect(stripBrand('Shure SM58', '')).toBe('Shure SM58');
  });
  it('remplit depuis un kit fixe : articles, quantités, marque unique dans le titre', () => {
    const all = [eq({ id: 'pc', name: 'Lenovo L13', brand: 'Lenovo' }), eq({ id: 'dock', name: 'Dock USB C', brand: 'Lenovo' })];
    const flight = eq({ id: 'f', name: 'Flight PC Lenovo', isKit: true, kitItems: [{ equipmentId: 'pc', qty: 1 }, { equipmentId: 'dock', qty: 2 }], contents: [{ name: 'Câble HDMI', qty: 1 }], location: 'Étagère A' });
    const l = fcLabelFrom(flight, [...all, flight]);
    expect(l.lines).toEqual([{ qty: 1, name: 'Lenovo L13', brand: 'Lenovo' }, { qty: 2, name: 'Dock USB C', brand: 'Lenovo' }, { qty: 1, name: 'Câble HDMI' }]);
    expect(l.titleBrand).toBe('Lenovo');
    expect(l.title).toBe('Flight PC');
    expect(l.location).toBe('Étagère A');
    expect(fcBrands(l)).toEqual(['Lenovo']);
  });
  it('plusieurs marques : nom du flight, bande de logos', () => {
    const l = lab('177x127', 1, { title: 'Micros', lines: [{ qty: 6, name: 'SM58', brand: 'Shure' }, { qty: 2, name: 'e906', brand: 'Sennheiser' }] });
    const h = fcLabelHtml(l, ctx);
    expect(h).toContain('fc-brrow');
    expect(h).toContain('8 pièces');
    expect(h).toContain('6 ×');
    expect(h).toContain('OUT');
  });
  it('filigrane : mon logo, logo de la marque ou image', () => {
    expect(fcLabelHtml(lab('130x85', 1, { watermark: 'logo' }), ctx)).toMatch(/class="fc-wm" src="data:image\/png;base64,AAA"/);
    expect(fcLabelHtml(lab('130x85', 1, { watermark: 'marque', titleBrand: 'Lenovo' }), ctx)).toMatch(/class="fc-wm" src="data:image\/png;base64,LEN"/);
    expect(fcLabelHtml(lab('130x85', 1, { watermark: 'none' }), ctx)).not.toContain('fc-wm');
  });
  it('échappe le texte', () => {
    expect(fcLabelHtml(lab('108x60', 1, { title: '<b>x</b>' }), ctx)).toContain('&lt;b&gt;x&lt;/b&gt;');
  });
});

describe('étiquettes flight case : regroupement A4', () => {
  const W = A4.w - 2 * FC_MARGIN, H = A4.h - 2 * FC_MARGIN;
  const check = (pages: ReturnType<typeof packFc>) => {
    for (const p of pages) {
      for (const a of p) {
        expect(a.x).toBeGreaterThanOrEqual(0); expect(a.y).toBeGreaterThanOrEqual(0);
        expect(a.x + a.w).toBeLessThanOrEqual(W + 1e-6); expect(a.y + a.h).toBeLessThanOrEqual(H + 1e-6);
        for (const b of p) if (a !== b) {
          const sep = a.x + a.w + FC_GAP <= b.x + 1e-6 || b.x + b.w + FC_GAP <= a.x + 1e-6 || a.y + a.h + FC_GAP <= b.y + 1e-6 || b.y + b.h + FC_GAP <= a.y + 1e-6;
          expect(sep).toBe(true);
        }
      }
    }
  };
  it('deux 177 × 127 par page', () => {
    const pages = packFc([lab('177x127', 4)]);
    expect(pages.length).toBe(2);
    check(pages);
  });
  it('mélange les tailles et remplit les trous', () => {
    const pages = packFc([lab('177x127'), lab('108x60', 2), lab('130x85')]);
    expect(pages.length).toBe(1);
    check(pages);
  });
  it('210 × 150 tourné, 290 × 190 réduit pour tenir', () => {
    const p1 = packFc([lab('210x150')]);
    expect(p1[0][0].rot).toBe(true);
    const s = fcPrintSize(lab('290x190'));
    expect(s.scale).toBeLessThan(1);
    expect(s.scale).toBeGreaterThan(0.95);
    const p2 = packFc([lab('290x190', 2)]);
    expect(p2.length).toBe(2);
    check(p2);
    expect(fcDims('290x190')).toEqual([290, 190]);
  });
  it('ignore les étiquettes mises de côté', () => {
    expect(packFc([lab('177x127', 1, { off: true })]).length).toBe(0);
  });
  it('document à imprimer : une page par feuille, traits de coupe', () => {
    const html = fcPrintHtml(packFc([lab('130x85', 3)]), ctx);
    expect(html).toContain('@page{size:A4 portrait;margin:0}');
    expect((html.match(/class="fc-page"/g) || []).length).toBe(1);
    expect((html.match(/<line /g) || []).length).toBe(3 * 8);
  });
});

describe('étiquettes flight case : marge blanche', () => {
  const c0: FcCtx = { logos: [], companyName: 'S', brandLogos: {}, footer: '', captions: { client: 'C', location: 'L', content: 'X' } };
  it('cadre en retrait de la marge, taille extérieure inchangée', () => {
    const h = fcLabelHtml(lab('177x127'), { ...c0, margin: 2 });
    expect(h).toMatch(/^<div class="fc-out" style="width:177mm;height:127mm;padding:2mm">/);
    expect(h).toContain('width:173mm;height:123mm');
    expect(fcLabelHtml(lab('177x127'), { ...c0, margin: 0 })).toMatch(/^<div class="fc" style="width:177mm;height:127mm/);
  });
});

describe('étiquettes flight case : contrastes', () => {
  it('un logo vert fluo est assombri, sa teinte gardée ; un logo noir ne bouge pas', async () => {
    const { darkenForPaper, luminance, contrastRatio } = await import('../../src/brandLogos');
    const px = (r: number, g: number, b: number, n = 400) => { const a = new Uint8ClampedArray(n * 4); for (let i = 0; i < n; i++) a.set([r, g, b, 255], i * 4); return a; };
    const neon = px(180, 230, 40);
    expect(darkenForPaper(neon)).toBe(true);
    const l = luminance(neon[0], neon[1], neon[2]);
    expect(contrastRatio(l, 1)).toBeGreaterThanOrEqual(4.4);
    expect(neon[1]).toBeGreaterThan(neon[0]); // toujours vert
    const black = px(10, 10, 10);
    expect(darkenForPaper(black)).toBe(false);
    expect(black[0]).toBe(10);
    // fond blanc opaque gardé blanc
    const mix = new Uint8ClampedArray([...px(255, 255, 255, 300), ...px(180, 230, 40, 100)]);
    darkenForPaper(mix);
    expect(mix[0]).toBe(255);
  });
  it('couleurs illisibles remplacées, fond foncé = texte et logos en blanc', async () => {
    const { fcColors } = await import('../../src/flightLabels');
    const a = fcColors({ bg: '#ffffff', accent: '#ffff00', color: '#000000' });
    expect(a.accent).toBe('#000000'); expect(a.accentOk).toBe(false);
    const b = fcColors({ bg: '#111111', accent: '#000000', color: '#000000' });
    expect(b.ink).toBe('#ffffff'); expect(b.frame).toBe('#ffffff'); expect(b.logoFilter).toContain('invert');
    expect(fcColors({ bg: '#ffffff', accent: '#e2231a', color: '#000' + '000' }, true).logoFilter).toBe('brightness(0)');
    expect(fcColors({ bg: '#ffffff', accent: '#e2231a', color: '#000000' }).accent).toBe('#e2231a');
  });
  it('un SVG sans taille en reçoit une', async () => {
    const { sizedSvg } = await import('../../src/brandLogos');
    expect(sizedSvg('<svg xmlns="x" viewBox="0 0 200 50"><g/></svg>', 800)).toContain('width="800" height="200"');
    expect(sizedSvg('<svg width="10pt" height="5pt" viewBox="0 0 2000 777">')).toContain('width="1000" height="389"');
  });
});

describe('étiquettes flight case : QR code', () => {
  it('QR de l\'article ou du kit, placé où on veut, gardé dans le cadre', async () => {
    const { fcLabelFrom, fcLabelHtml, fcQrAt, fcQrClamp, fcQrPayload } = await import('../../src/flightLabels');
    const kit = eq({ id: 'kit1', name: 'Pack ambiance', isKit: true, kitType: undefined, kitItems: [], code: 'F-L 0019' } as Partial<Equipment>);
    const l = fcLabelFrom(kit, [kit]);
    expect(l.qrCode).toBe('F-L0019');
    expect(fcLabelHtml(l, ctx)).not.toContain('fc-qr');
    const on = { ...l, qr: { on: true, x: 70, y: 60, size: 25 } };
    const h = fcLabelHtml(on, ctx);
    expect(h).toContain('class="fc-qr"');
    expect(h).toContain('left:70%;top:60%;width:25mm;height:25mm');
    expect(fcQrPayload(on, { qrPayload: (c) => 'https://x/#/q/' + c })).toBe('https://x/#/q/F-L0019');
    expect(fcQrPayload({ qrText: ' hello ' }, {})).toBe('hello');
    const c = fcQrClamp({ on: true, x: 99, y: -5, size: 25 }, '177x127');
    expect(c.y).toBe(0);
    expect(c.x).toBeCloseTo(100 - (25 / 177) * 100, 5);
    const at = fcQrAt('177x127', 'bas-droite');
    expect(at.x + (at.size / 177) * 100).toBeLessThanOrEqual(100);
    expect(at.y + (at.size / 127) * 100).toBeLessThanOrEqual(100);
    // sans contenu : pas de QR vide
    expect(fcLabelHtml({ ...newFcLabel(), qr: { on: true, x: 0, y: 0, size: 20 } }, ctx)).not.toContain('fc-qr');
  });
});

describe('étiquettes flight case : textes longs', () => {
  it('modèle en gros, description en petit', async () => {
    const { splitTitle, fcLabelFrom, fcLabelHtml } = await import('../../src/flightLabels');
    expect(splitTitle('ThinkPad L13 (PC portable, Office)')).toEqual({ main: 'ThinkPad L13', sub: 'PC portable, Office' });
    expect(splitTitle('CB100 - micro instrument à pince')).toEqual({ main: 'CB100', sub: 'micro instrument à pince' });
    expect(splitTitle('Shure SM58')).toEqual({ main: 'Shure SM58', sub: '' });
    const pc = eq({ id: 'pc', name: 'Lenovo ThinkPad L13 (PC portable, Office)', brand: 'Lenovo' });
    const l = fcLabelFrom(pc, [pc]);
    expect([l.titleBrand, l.title, l.subtitle]).toEqual(['Lenovo', 'ThinkPad L13', 'PC portable, Office']);
    const h = fcLabelHtml(l, ctx);
    expect(h).toContain('class="fc-sub"');
    expect(h).not.toContain('text-overflow');
  });
  it('un titre trop long rétrécit ou passe sur 2 lignes', async () => {
    const { fitText, textEm } = await import('../../src/flightLabels');
    const short = fitText('L13', 8, 150);
    expect(short).toEqual({ size: 8, lines: 1 });
    const long = 'Samsung 55 pouces UHD avec pied et télécommande';
    const f = fitText(long, 6, 80);
    expect(f.lines).toBe(2);
    expect(textEm(long) * f.size).toBeLessThanOrEqual(80 * 2);
  });
});

describe('étiquettes flight case : logo de marque en filigrane ou dans le titre', () => {
  it('jamais les deux', async () => {
    const { fcLabelHtml } = await import('../../src/flightLabels');
    const base = lab('177x127', 1, { title: 'L13', titleBrand: 'Lenovo', lines: [{ qty: 1, name: 'L13', brand: 'Lenovo' }] });
    const titre = fcLabelHtml({ ...base, watermark: 'none' }, ctx);
    expect((titre.match(/base64,LEN/g) || []).length).toBe(1);
    expect(titre).not.toContain('fc-wm');
    const fond = fcLabelHtml({ ...base, watermark: 'marque' }, ctx);
    expect((fond.match(/base64,LEN/g) || []).length).toBe(1);
    expect(fond).toContain('class="fc-wm"');
    expect(fond).toMatch(/class="fc-bt"[^>]*>Lenovo</);
  });
});

describe('logos des marques : fond blanc ou sans fond', () => {
  const img = (w: number, h: number, fill: (x: number, y: number) => [number, number, number, number]) => {
    const a = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a.set(fill(x, y), (y * w + x) * 4);
    return a;
  };
  it('reconnaît un fond clair ou un aplat de couleur', async () => {
    const { lightBorderShare } = await import('../../src/brandLogos');
    expect(lightBorderShare(img(10, 10, () => [255, 255, 255, 255]), 10, 10)).toBe(1);
    expect(lightBorderShare(img(10, 10, () => [0, 0, 0, 0]), 10, 10)).toBe(1);
    expect(lightBorderShare(img(10, 10, () => [200, 0, 0, 255]), 10, 10)).toBe(0);
  });
  it('rend le fond blanc transparent mais garde le blanc à l\'intérieur du logo', async () => {
    const { clearWhiteBackground } = await import('../../src/brandLogos');
    // fond blanc, carré rouge de 3 à 6, avec un point blanc au centre (5,5)
    const px = img(10, 10, (x, y) => (x === 5 && y === 5 ? [255, 255, 255, 255] : x >= 3 && x <= 7 && y >= 3 && y <= 7 ? [200, 0, 0, 255] : [255, 255, 255, 255]));
    expect(clearWhiteBackground(px, 10, 10)).toBe(true);
    expect(px[3]).toBe(0); // coin : transparent
    expect(px[(5 * 10 + 5) * 4 + 3]).toBe(255); // blanc intérieur gardé
    expect(px[(4 * 10 + 4) * 4 + 3]).toBe(255); // rouge gardé
    const red = img(10, 10, () => [200, 0, 0, 255]);
    expect(clearWhiteBackground(red, 10, 10)).toBe(false);
  });
});

describe('numéro d\'exemplaire', () => {
  it('affiche « #1 » après le modèle', async () => {
    const { fcLabelHtml, newFcLabel, fcCtx } = await import('../../src/flightLabels');
    const l = { ...newFcLabel('x'), kind: 'contenu' as const, title: 'PC portable', unitNo: '1' };
    const html = fcLabelHtml(l, fcCtx({} as never));
    expect(html).toContain('PC portable <b class="fc-no">#1</b>');
    expect(fcLabelHtml({ ...l, unitNo: '#2' }, fcCtx({} as never))).toContain('>#2<');
    expect(fcLabelHtml({ ...l, unitNo: undefined }, fcCtx({} as never))).not.toContain('fc-no"');
  });
});

describe('recherche des logos de marque', () => {
  it('met le logo officiel (Wikidata) devant, garde les fichiers sans « logo » dans le nom', async () => {
    const { searchBrandLogos } = await import('../../src/brandLogos');
    const calls: string[] = [];
    const page = (title: string, i: number, mime = 'image/svg+xml') => ({ title, index: i, imageinfo: [{ url: 'u/' + title, thumburl: 't/' + title, mime }] });
    const fetchMock = async (u: string) => {
      calls.push(u);
      const q = new URL(u).searchParams;
      let body: unknown = {};
      if (q.get('action') === 'wbsearchentities') body = { search: q.get('search') === 'Robe Lighting' ? [{ id: 'Q1' }, { id: 'Q2' }] : [] };
      else if (q.get('action') === 'wbgetentities') body = { entities: { Q1: {}, Q2: { claims: { P154: [{ mainsnak: { datavalue: { value: 'Robe Lighting logo 2020.svg' } } }] } } } };
      else if (q.get('titles')) body = { query: { pages: { a: page('File:Robe Lighting logo 2020.svg', 0) } } };
      else if (q.get('gsrsearch')?.startsWith('intitle:')) body = { query: { pages: {
        b: page('File:Robe lighting.svg', 1), c: page('File:Photo robe rouge.jpg', 2, 'image/jpeg'), d: page('File:Robe Lighting logo 2020.svg', 3), e: page('File:Autre.svg', 4),
      } } };
      else if (q.get('gsrsearch') === 'Eurolite logo' || q.get('gsrsearch') === 'intitle:"Eurolite"') body = { query: { pages: { j: page('File:Logo Eurolite.jpg', 1, 'image/jpeg') } } };
      else body = { query: { pages: {} } };
      return new Response(JSON.stringify(body), { status: 200 });
    };
    const old = globalThis.fetch;
    globalThis.fetch = fetchMock as typeof fetch;
    try {
      const r = await searchBrandLogos('Robe Lighting', 6);
      expect(r[0]).toMatchObject({ title: 'Robe Lighting logo 2020', official: true });
      expect(r.map((c) => c.title)).toEqual(['Robe Lighting logo 2020', 'Robe lighting']);
      expect(calls.some((c) => c.includes('intitle'))).toBe(true);
      // logo en JPG (Eurolite) : trouvé aussi
      expect((await searchBrandLogos('Eurolite', 6)).map((c) => c.title)).toEqual(['Logo Eurolite']);
    } finally { globalThis.fetch = old; }
  });
});

describe('modèle par taille', () => {
  it('une taille peut avoir son propre modèle, appliqué aux nouvelles étiquettes et au changement de taille', async () => {
    const { fcDefaults, newFcLabelWith, fcResize, fcHasSizeTemplate } = await import('../../src/flightLabels');
    const f = { defaults: { size: '177x127' as const, color: '#000000', checks: true }, bySize: { '108x60': { checks: false, color: '#ff0000' } } };
    expect(fcDefaults(f).checks).toBe(true);
    expect(fcDefaults(f, '108x60')).toMatchObject({ size: '108x60', checks: false, color: '#ff0000' });
    expect(fcDefaults(f, '130x85')).toMatchObject({ size: '130x85', checks: true, color: '#000000' });
    expect(newFcLabelWith(f, 'contenu', 'a')).toMatchObject({ size: '177x127', checks: true });
    expect(newFcLabelWith(f, 'contenu', 'a', '108x60')).toMatchObject({ size: '108x60', checks: false });
    const l = { ...newFcLabelWith(f, 'contenu', 'a'), title: 'PC', accent: '#123456' };
    const small = fcResize(f, l, '108x60');
    expect(small).toMatchObject({ size: '108x60', checks: false, color: '#ff0000', title: 'PC', accent: '#123456' });
    expect(fcResize(f, small, '177x127')).toMatchObject({ checks: true, color: '#000000', accent: '#123456' });
    expect(fcHasSizeTemplate(f, '108x60')).toBe(true);
    expect(fcHasSizeTemplate(f, '130x85')).toBe(false);
  });
});

describe('QR du modèle commun proportionnel', () => {
  it('garde la même part de l\'étiquette sur chaque taille', async () => {
    const { fcDefaults, fcResize, newFcLabelWith } = await import('../../src/flightLabels');
    const f = { defaults: { size: '177x127' as const, qr: { on: true, x: 80, y: 70, size: 26 } } };
    expect(fcDefaults(f).qr!.size).toBe(26);
    expect(fcDefaults(f, '108x60').qr!.size).toBe(12);
    expect(fcDefaults(f, '210x150').qr!.size).toBe(31);
    // un modèle de taille garde sa propre taille de QR
    expect(fcDefaults({ ...f, bySize: { '108x60': { qr: { on: true, x: 70, y: 60, size: 18 } } } }, '108x60').qr!.size).toBe(18);
    const l = newFcLabelWith(f, 'contenu', 'a');
    expect(fcResize(f, l, '108x60').qr!.size).toBe(12);
    // QR agrandi à la main : gardé
    expect(fcResize(f, { ...l, qr: { ...l.qr!, size: 30 } }, '210x150').qr!.size).toBe(30);
  });
});
