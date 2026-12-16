// Sangria de ponta a ponta: roda o autoBleed.js REAL (pdf-lib + pdf.js +
// @napi-rs/canvas) e mede o PDF de saída renderizado. Casos do check-up de
// 2026-10-28: página girada, sangria real do designer (inteira, parcial, maior
// que o pedido), tamanhos mistos, CropBox, arte minúscula, banner, CMYK.
// Uso: node tests/test-bleed-real.mjs [pasta-para-PNGs]
import { createRequire } from 'module';
import { pathToFileURL, fileURLToPath } from 'url';
import path from 'path';
import fs from 'fs';

const FE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..').replace(/\\/g, '/');
const require = createRequire(FE + '/package.json');
const PDFLib = require('pdf-lib');
const { createCanvas, Canvas } = require('@napi-rs/canvas');
const _warn = console.warn; console.warn = (...a) => { if (!String(a[0]).includes('standardFontDataUrl')) _warn(...a); };
const pdfjs = await import(pathToFileURL(FE + '/node_modules/pdfjs-dist/legacy/build/pdf.mjs').href);

// Canvas do navegador → @napi-rs/canvas (com toBlob)
Canvas.prototype.toBlob = function (cb, type = 'image/png', q) {
  const buf = this.toBuffer(type === 'image/jpeg' ? 'image/jpeg' : 'image/png', q ? Math.round(q * 100) : undefined);
  cb({ arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) });
};
globalThis.document = { createElement: t => (t === 'canvas' ? createCanvas(1, 1) : {}) };
globalThis.window = { PDFLib, pdfjsLib: pdfjs, requestAnimationFrame: cb => setTimeout(cb, 0) };

const { generateBleedPDF, prepareArtWithBleed } = await import(pathToFileURL(FE + '/src/imposition/autoBleed.js').href);
const { PDFDocument, rgb, cmyk, degrees } = PDFLib;
const PT = 72 / 25.4;
const out = process.argv[2];
const results = [];
const log = (caso, ok, info) => { results.push({ caso, ok, info }); console.log(`${ok ? '✓' : '✗'} ${caso} — ${info}`); };

const openPdfjs = bytes => pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
async function render(bytes, pageNo = 1, scale = 4, box = 'media') {
  const doc = await openPdfjs(bytes);
  const page = await doc.getPage(pageNo);
  const vp = page.getViewport({ scale });
  const c = createCanvas(Math.round(vp.width), Math.round(vp.height));
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return { c, ctx, vp, W: c.width, H: c.height };
}
const px = (r, x, y) => Array.from(r.ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data.slice(0, 3));
const dist = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
const save = (name, r) => { if (out) fs.writeFileSync(`${out}/${name}.png`, r.c.toBuffer('image/png')); };

// Arte de teste: 4 quadrantes de cor + faixa no topo, para enxergar o espelho.
function paintArt(p, x0, y0, w, h, kind = 'rgb') {
  const C = kind === 'cmyk'
    ? [cmyk(1, 0, 0, 0), cmyk(0, 1, 0, 0), cmyk(0, 0, 1, 0), cmyk(0.1, 0.1, 0.1, 0.1)]
    : [rgb(0.9, 0.1, 0.1), rgb(0.1, 0.3, 0.9), rgb(0.1, 0.7, 0.2), rgb(0.95, 0.8, 0.1)];
  p.drawRectangle({ x: x0, y: y0, width: w / 2, height: h / 2, color: C[0] });
  p.drawRectangle({ x: x0 + w / 2, y: y0, width: w / 2, height: h / 2, color: C[1] });
  p.drawRectangle({ x: x0, y: y0 + h / 2, width: w / 2, height: h / 2, color: C[2] });
  p.drawRectangle({ x: x0 + w / 2, y: y0 + h / 2, width: w / 2, height: h / 2, color: C[3] });
}

// Checagem de emenda: pixel 1 mm DENTRO do corte ≈ pixel 1 mm FORA (espelho).
async function seam(bytes, label, bleedMM) {
  const r = await render(bytes, 1, 4);
  const doc = await PDFDocument.load(bytes);
  const pg = doc.getPage(0), t = pg.getTrimBox(), mb = pg.getMediaBox();
  const s = 4, mmPx = PT * s;
  const toX = x => (x - mb.x) * s, toY = y => (mb.y + mb.height - y) * s;
  const L = toX(t.x), R = toX(t.x + t.width), T = toY(t.y + t.height), B = toY(t.y);
  const cy = (T + B) / 2 + 7, cx = (L + R) / 2 + 7;
  const pairs = [
    ['esq', px(r, L + mmPx, cy), px(r, L - mmPx, cy)],
    ['dir', px(r, R - mmPx, cy), px(r, R + mmPx, cy)],
    ['topo', px(r, cx, T + mmPx), px(r, cx, T - mmPx)],
    ['base', px(r, cx, B - mmPx), px(r, cx, B + mmPx)],
    ['canto', px(r, L + mmPx, T + mmPx), px(r, L - mmPx, T - mmPx)],
  ];
  save(label, r);
  const worst = Math.max(...pairs.map(([, a, b]) => dist(a, b)));
  const white = pairs.filter(([, , b]) => b.every(v => v > 245)).map(([k]) => k);
  return { worst, white, pairs: pairs.map(([k, a, b]) => `${k}:${a}|${b}`).join(' '), trimMM: [t.width / PT, t.height / PT].map(v => v.toFixed(2)), mediaMM: [mb.width / PT, mb.height / PT].map(v => v.toFixed(2)) };
}

// ── A. Página comum A5, sem TrimBox, sem giro ──────────────────────────────────
{
  const d = await PDFDocument.create();
  const p = d.addPage([148 * PT, 210 * PT]);
  paintArt(p, 0, 0, 148 * PT, 210 * PT);
  const src = await d.save();
  const t0 = Date.now();
  const res = await generateBleedPDF(src, await openPdfjs(src), 3, null);
  const m = await seam(res, 'A-comum', 3);
  log('A. A5 comum', m.worst <= 12 && !m.white.length && m.mediaMM[0] === '154.00',
    `saída ${m.mediaMM.join('×')} mm, corte ${m.trimMM.join('×')}, pior diferença na emenda ${m.worst}, ${Date.now() - t0} ms`);
}

// ── B. Página com /Rotate 90 ───────────────────────────────────────────────────
{
  const d = await PDFDocument.create();
  const p = d.addPage([210 * PT, 148 * PT]);           // conteúdo deitado
  paintArt(p, 0, 0, 210 * PT, 148 * PT);
  p.setRotation(degrees(90));                           // exibido em pé (148 × 210)
  const src = await d.save();
  let info, ok = false;
  try {
    const res = await generateBleedPDF(src, await openPdfjs(src), 3, null);
    const doc = await PDFDocument.load(res);
    const pg = doc.getPage(0), mb = pg.getMediaBox(), t = pg.getTrimBox();
    const rot = pg.getRotation().angle;
    // Comparação visual: a área de corte da saída deve ser igual à página original exibida.
    const a = await render(src, 1, 2), b = await render(res, 1, 2);
    save('B-girada-orig', a); save('B-girada-saida', b);
    const shownW = (rot % 180 ? mb.height : mb.width) / PT, shownH = (rot % 180 ? mb.width : mb.height) / PT;
    const tW = (rot % 180 ? t.height : t.width) / PT, tH = (rot % 180 ? t.width : t.height) / PT;
    ok = Math.abs(shownW - 154) < 0.5 && Math.abs(shownH - 216) < 0.5 && Math.abs(tW - 148) < 0.5 && Math.abs(tH - 210) < 0.5;
    info = `exibida ${shownW.toFixed(1)}×${shownH.toFixed(1)} mm (esperado 154×216), corte exibido ${tW.toFixed(1)}×${tH.toFixed(1)} (esperado 148×210), /Rotate ${rot}`;
  } catch (e) { info = 'ERRO ' + e.message; }
  log('B. página girada (/Rotate 90)', ok, info);
}

// ── C. Arquivo que JÁ TEM sangria real (conteúdo magenta só na área de sangria) ─
{
  const d = await PDFDocument.create();
  const p = d.addPage([154 * PT, 216 * PT]);
  p.drawRectangle({ x: 0, y: 0, width: 154 * PT, height: 216 * PT, color: rgb(0.85, 0.1, 0.6) }); // sangria real = magenta
  paintArt(p, 3 * PT, 3 * PT, 148 * PT, 210 * PT);                                                // arte dentro do corte
  // Na sangria real, a foto continua — simulamos com o magenta se estendendo
  p.setTrimBox(3 * PT, 3 * PT, 148 * PT, 210 * PT);
  p.setBleedBox(0, 0, 154 * PT, 216 * PT);
  const src = await d.save();
  const res = await generateBleedPDF(src, await openPdfjs(src), 3, null);
  const r = await render(res, 1, 4);
  const doc = await PDFDocument.load(res); const mb = doc.getPage(0).getMediaBox();
  const edge = px(r, 1.5 * PT * 4, r.H / 2 + 7);         // 1,5 mm da borda esquerda = área de sangria
  const keptReal = dist(edge, [217, 26, 153]) < 30;
  save('C-sangria-real', r);
  log('C. sangria real existente', keptReal,
    `saída ${(mb.width / PT).toFixed(1)}×${(mb.height / PT).toFixed(1)} mm; pixel na sangria = ${edge} (${keptReal ? 'conteúdo REAL mantido' : 'trocado por ESPELHO da arte — sangria do designer descartada'})`);
}

// ── D. Tamanhos mistos: as caixas por página ficam atualizadas? ────────────────
{
  const d = await PDFDocument.create();
  const p1 = d.addPage([90 * PT, 50 * PT]); paintArt(p1, 0, 0, 90 * PT, 50 * PT);
  const p2 = d.addPage([60 * PT, 40 * PT]); paintArt(p2, 0, 0, 60 * PT, 40 * PT);
  const src = await d.save();
  const base = {
    media: { w: 90, h: 50 }, mediaRect: { x: 0, y: 0, w: 90 * PT, h: 50 * PT },
    boxes: { trim: { left: 0, right: 0, top: 0, bot: 0 }, bleed: { left: 0, right: 0, top: 0, bot: 0 } },
    pageBoxes: [
      { media: { w: 90, h: 50 }, mediaRect: { x: 0, y: 0, w: 90 * PT, h: 50 * PT }, boxes: { trim: { left: 0, right: 0, top: 0, bot: 0 }, bleed: { left: 0, right: 0, top: 0, bot: 0 } } },
      { media: { w: 60, h: 40 }, mediaRect: { x: 0, y: 0, w: 60 * PT, h: 40 * PT }, boxes: { trim: { left: 0, right: 0, top: 0, bot: 0 }, bleed: { left: 0, right: 0, top: 0, bot: 0 } } },
    ],
  };
  const prep = await prepareArtWithBleed(src, await openPdfjs(src), 3, base);
  const pb = prep.wsState.pageBoxes?.[1];
  const ok = pb && Math.abs(pb.media.w - 66) < 0.3 && Math.abs(pb.boxes.trim.left - 3) < 0.3;
  log('D. tamanhos mistos → caixas por página', !!ok,
    `pág. 2 no wsState: ${pb ? `${pb.media.w.toFixed(1)}×${pb.media.h.toFixed(1)} mm, corte a ${pb.boxes.trim.left.toFixed(1)} mm da borda` : 'sem pageBoxes'} (real: 66×46 mm, corte a 3 mm)`);
}

// ── E. Arte menor que a sangria (etiqueta 2 × 2 mm, sangria 3 mm) ───────────────
{
  const d = await PDFDocument.create();
  const p = d.addPage([2 * PT, 2 * PT]); p.drawRectangle({ x: 0, y: 0, width: 2 * PT, height: 2 * PT, color: rgb(0.1, 0.3, 0.9) });
  const src = await d.save();
  let info, ok = false;
  try {
    const res = await generateBleedPDF(src, await openPdfjs(src), 3, null);
    const r = await render(res, 1, 8);
    const corner = px(r, 2, 2);
    ok = dist(corner, [26, 77, 230]) < 40;
    info = `gerou; canto externo da sangria = ${corner} (${ok ? 'preenchido' : 'VAZIO/branco'})`;
  } catch (e) { info = 'ERRO ' + e.message; }
  log('E. arte menor que a sangria', ok, info);
}

// ── F. Página recortada no Acrobat: CropBox menor, sem TrimBox ──────────────────
{
  const d = await PDFDocument.create();
  const p = d.addPage([200 * PT, 200 * PT]);
  p.drawRectangle({ x: 0, y: 0, width: 200 * PT, height: 200 * PT, color: rgb(0, 0, 0) });     // lixo fora do recorte
  paintArt(p, 50 * PT, 50 * PT, 100 * PT, 100 * PT);
  p.setCropBox(50 * PT, 50 * PT, 100 * PT, 100 * PT);
  const src = await d.save();
  const res = await generateBleedPDF(src, await openPdfjs(src), 3, null);
  const doc = await PDFDocument.load(res); const t = doc.getPage(0).getTrimBox();
  const ok = Math.abs(t.width / PT - 100) < 0.5;
  log('F. CropBox (recorte do Acrobat) sem TrimBox', ok,
    `corte da saída ${(t.width / PT).toFixed(1)}×${(t.height / PT).toFixed(1)} mm (QI usaria o CropBox: 100×100)`);
}

// ── G. Formato grande 900 × 1200 mm ─────────────────────────────────────────────
{
  const d = await PDFDocument.create();
  const p = d.addPage([900 * PT, 1200 * PT]); paintArt(p, 0, 0, 900 * PT, 1200 * PT);
  const src = await d.save();
  const t0 = Date.now();
  const res = await generateBleedPDF(src, await openPdfjs(src), 5, null);
  const ms = Date.now() - t0;
  log('G. banner 90 × 120 cm', ms < 3000 && res.length < 200000, `${ms} ms, ${(res.length / 1024).toFixed(0)} KB`);
}

// ── H. CMYK: a sangria continua CMYK (sem RGB)? ─────────────────────────────────
{
  const d = await PDFDocument.create();
  const p = d.addPage([100 * PT, 100 * PT]); paintArt(p, 0, 0, 100 * PT, 100 * PT, 'cmyk');
  const src = await d.save();
  const res = await generateBleedPDF(src, await openPdfjs(src), 3, null);
  const s = Buffer.from(res).toString('latin1');
  const images = (s.match(/\/Subtype\s*\/Image/g) ?? []).length;
  log('H. arte CMYK', images === 0, images === 0 ? 'sangria vetorial, nenhuma imagem RGB inserida' : `${images} imagem(ns) raster na sangria`);
}


// ── I. Sangria real PARCIAL (1 mm real, pedido 3 mm) ─────────────────────────────
for (const [label, realMM, askMM, expectW] of [['I. sangria real parcial (1 de 3 mm)', 1, 3, 154], ['J. sangria real maior que o pedido (5 mm, pede 3)', 5, 3, 154]]) {
  const d = await PDFDocument.create();
  const W = 148 + 2 * realMM, H = 210 + 2 * realMM;
  const p = d.addPage([W * PT, H * PT]);
  p.drawRectangle({ x: 0, y: 0, width: W * PT, height: H * PT, color: rgb(0.85, 0.1, 0.6) });
  paintArt(p, realMM * PT, realMM * PT, 148 * PT, 210 * PT);
  p.setTrimBox(realMM * PT, realMM * PT, 148 * PT, 210 * PT);
  p.setBleedBox(0, 0, W * PT, H * PT);
  const src = await d.save();
  const res = await generateBleedPDF(src, await openPdfjs(src), askMM, null);
  const doc = await PDFDocument.load(res); const pg = doc.getPage(0), mb = pg.getMediaBox(), t = pg.getTrimBox();
  const r = await render(res, 1, 4);
  // ponto dentro da faixa REAL do designer (logo fora do corte): tem de continuar magenta
  const outer = px(r, (askMM - Math.min(realMM, askMM) / 2) * PT * 4, r.H / 2 + 7);
  const okSize = Math.abs(mb.width / PT - expectW) < 0.3 && Math.abs(t.x / PT - askMM) < 0.3 && Math.abs(t.width / PT - 148) < 0.3;
  const magenta = dist(outer, [217, 26, 153]) < 30;
  save(label[0] + '-real', r);
  log(label, okSize && magenta, `saída ${(mb.width / PT).toFixed(1)} mm de largura, corte a ${(t.x / PT).toFixed(1)} mm, borda externa = ${outer} (${magenta ? 'magenta: real + espelho do real' : 'outra cor'})`);
}

// ── K. BleedBox = TrimBox (sem sangria) e marcas de corte fora ──────────────────
{
  const d = await PDFDocument.create();
  const p = d.addPage([168 * PT, 230 * PT]);
  paintArt(p, 10 * PT, 10 * PT, 148 * PT, 210 * PT);
  p.drawLine({ start: { x: 0, y: 10 * PT }, end: { x: 7 * PT, y: 10 * PT }, thickness: 0.3 });   // marca de corte
  p.setTrimBox(10 * PT, 10 * PT, 148 * PT, 210 * PT);
  p.setBleedBox(10 * PT, 10 * PT, 148 * PT, 210 * PT);
  const src = await d.save();
  const res = await generateBleedPDF(src, await openPdfjs(src), 3, null);
  const m = await seam(res, 'K-sem-sangria-com-marcas', 3);
  log('K. BleedBox = TrimBox, marcas fora', m.worst <= 12 && !m.white.length && m.mediaMM[0] === '154.00',
    `saída ${m.mediaMM.join('×')} mm, emenda ${m.worst}, marcas ${m.white.length ? 'VAZARAM' : 'fora da sangria'}`);
}

// ── M. Leitura: sangria DESIGUAL por lado vira caixas por lado (não a média) ───
{
  const { initBoxesFromDetection, sangriaFromBoxes } = await import(pathToFileURL(FE + '/src/utils/geometry.js').href);
  // A4 + sangria esq 0 / dir 3 / sup 5 / inf 3 (BleedBox = página)
  const W = (210 + 3) * PT, H = (297 + 8) * PT;
  const st = {
    method: 'boxes', bleed: 2.5, mediaRect: { x: 0, y: 0, w: W, h: H },
    trimRect: { x: 0, y: 3 * PT, w: 210 * PT, h: 297 * PT },
    detectedBleed: { left: 0, right: 3, top: 5, bottom: 3 },
  };
  const s = sangriaFromBoxes(initBoxesFromDetection(st));
  const ok1 = [s.left, s.right, s.top, s.bot].map(v => v.toFixed(1)).join('/') === '0.0/3.0/5.0/3.0';
  const u = sangriaFromBoxes(initBoxesFromDetection({ ...st, detectedBleed: null, bleed: 3 }));
  const ok2 = [u.right, u.top, u.bot].every(v => Math.abs(v - 3) < 0.01) && u.left === 0;   // esq 0: não há página além do corte
  log('M. leitura de sangria desigual (BleedBox por lado)', ok1 && ok2,
    `lida esq/dir/sup/inf = ${[s.left, s.right, s.top, s.bot].map(v => v.toFixed(1)).join(' / ')} mm (era a média 2,5 nos 4); valor digitado 3 → ${[u.left, u.right, u.top, u.bot].map(v => v.toFixed(1)).join(' / ')}`);
}

const failed = results.filter(r => !r.ok).length;
console.log(failed ? `\n══ SANGRIA REAL: ${failed} FALHA(S) ══` : '\n══ SANGRIA REAL (render): TODOS PASSARAM ══');
process.exit(failed ? 1 : 0);
