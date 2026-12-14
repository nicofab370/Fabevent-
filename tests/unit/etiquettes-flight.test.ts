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
