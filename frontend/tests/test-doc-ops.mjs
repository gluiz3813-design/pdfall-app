// Organização de páginas GRAVADA no PDF (utils/docOps.js): reordenar, girar
// (giro FÍSICO — o embedPages das ferramentas ignora /Rotate), excluir e juntar
// páginas de duas abas. Confere tamanhos, ordem, caixas e — renderizando — que
// o conteúdo girou para o lado certo.
// Uso: node tests/test-doc-ops.mjs
import { createRequire } from 'module';
import { fileURLToPath, pathToFileURL } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, '..', 'package.json'));
const PDFLib = require('pdf-lib');
globalThis.window = { PDFLib, requestAnimationFrame: cb => setTimeout(cb, 0) };

const { composePdf, partsFromState, computePageBoxes, hasPendingPageOps } =
  await import('../src/utils/docOps.js');
const { PDFDocument, rgb } = PDFLib;
const PT = 72 / 25.4;
let fail = 0;
const check = (l, c) => { console.log(`${c ? '✓' : '✗ FALHOU'} ${l}`); if (!c) fail++; };
const near = (a, b, e = 0.3) => Math.abs(a - b) <= e;

// Fonte A: 3 páginas de tamanhos diferentes, cada uma com um quadrado vermelho
// no canto SUPERIOR-ESQUERDO e TrimBox com 5mm de margem.
const mk = async sizes => {
  const d = await PDFDocument.create();
  for (const [w, h] of sizes) {
    const p = d.addPage([w * PT, h * PT]);
    p.drawRectangle({ x: 0, y: h * PT - 20 * PT, width: 20 * PT, height: 20 * PT, color: rgb(1, 0, 0) });
    p.setTrimBox(5 * PT, 5 * PT, (w - 10) * PT, (h - 10) * PT);
  }
  return d.save();
};
const A = await mk([[100, 150], [200, 100], [120, 120]]);
const B = await mk([[210, 297]]);

// ── Reordenar + excluir ─────────────────────────────────────────────────────
{
  const out = await composePdf([{ src: 'a', page: 3 }, { src: 'a', page: 1 }], { a: A });
  const d = await PDFDocument.load(out);
  const pb = computePageBoxes(d);
  check('excluir+reordenar: 2 páginas', pb.length === 2);
  check('ordem: 1ª = antiga pág 3 (120×120)', near(pb[0].media.w, 120) && near(pb[0].media.h, 120));
  check('ordem: 2ª = antiga pág 1 (100×150)', near(pb[1].media.w, 100) && near(pb[1].media.h, 150));
  check('TrimBox preservado (5mm)', near(pb[1].boxes.trim.left, 5) && near(pb[1].boxes.trim.top, 5));
}

// ── Giro físico 90° horário ─────────────────────────────────────────────────
let rotated;
{
  rotated = await composePdf([{ src: 'a', page: 1, rot: 90 }], { a: A });
  const d = await PDFDocument.load(rotated);
  const p = d.getPage(0);
  const pb = computePageBoxes(d)[0];
  check('giro 90°: página vira 150×100', near(pb.media.w, 150) && near(pb.media.h, 100));
  check('giro 90°: /Rotate gravado = 0 (giro físico)', (p.getRotation().angle ?? 0) === 0);
  const t = pb.boxes.trim;
  check('giro 90°: TrimBox acompanha (5mm em todos os lados)',
    near(t.left, 5) && near(t.right, 5) && near(t.top, 5) && near(t.bot, 5));
}

// ── Caixa ASSIMÉTRICA: margem só à esquerda deve ir para o TOPO após 90° horário
{
  const d0 = await PDFDocument.create();
  const p0 = d0.addPage([100 * PT, 150 * PT]);
  p0.setTrimBox(8 * PT, 0, 92 * PT, 150 * PT);   // 8mm só na esquerda
  const out = await composePdf([{ src: 'a', page: 1, rot: 90 }], { a: await d0.save() });
  const t = computePageBoxes(await PDFDocument.load(out))[0].boxes.trim;
  check('giro 90°: margem da esquerda vai para o topo', near(t.top, 8) && near(t.left, 0) && near(t.right, 0) && near(t.bot, 0));
}

// ── /Rotate pré-existente + giro do usuário que o anula ─────────────────────
{
  const d0 = await PDFDocument.load(A);
  d0.getPage(0).setRotation(PDFLib.degrees(270));
  const withRot = await d0.save();
  const out = await composePdf([{ src: 'a', page: 1, rot: 90 }], { a: withRot });
  const d = await PDFDocument.load(out);
  const pb = computePageBoxes(d)[0];
  check('270 embutido + 90 do usuário = 0: tamanho original e /Rotate 0',
    near(pb.media.w, 100) && near(pb.media.h, 150) && (d.getPage(0).getRotation().angle ?? 0) === 0);
}

// ── Juntar duas abas (destino + páginas copiadas da origem) ─────────────────
{
  const stateB = { pages: 1, pageOrder: [1], pageRotations: {} };
  const out = await composePdf(
    [...partsFromState(stateB, 'to'), { src: 'from', page: 2 }, { src: 'from', page: 3, rot: 180 }],
    { to: B, from: A },
  );
  const pb = computePageBoxes(await PDFDocument.load(out));
  check('juntar abas: 3 páginas (A4 + 2 copiadas)', pb.length === 3);
  check('juntar abas: ordem/tamanhos corretos',
    near(pb[0].media.w, 210) && near(pb[1].media.w, 200) && near(pb[2].media.w, 120));
}

// ── Corte (aba Caixas) em documento de tamanhos VARIADOS ────────────────────
// Bug do Luiz: definir um corte e todas as páginas saíam no tamanho da página 1.
{
  globalThis.localStorage ??= { getItem: () => null, setItem: () => {} };
  const { generateCroppedPDF } = await import('../src/imposition/pdfOutput.js');
  const d0 = await PDFDocument.create();
  d0.addPage([100 * PT, 150 * PT]).drawRectangle({ x: 0, y: 0, width: 10, height: 10 });
  d0.addPage([200 * PT, 100 * PT]).drawRectangle({ x: 0, y: 0, width: 10, height: 10 });
  const bytes = await d0.save();
  const pageBoxes = computePageBoxes(await PDFDocument.load(bytes));
  const m5 = { top: 5, bot: 5, left: 5, right: 5 };
  const ws = {
    method: 'custom', media: { w: 100, h: 150 }, mediaRect: { x: 0, y: 0, w: 100 * PT, h: 150 * PT },
    boxes: { trim: m5, bleed: m5 }, pageBoxes, boxesEdited: true,
  };
  const sizes = async w => computePageBoxes(await PDFDocument.load(await generateCroppedPDF(bytes, w))).map(p => p.media);
  const ed = await sizes(ws);
  check('corte 5mm editado: pág 1 → 90×140', near(ed[0].w, 90) && near(ed[0].h, 140));
  check('corte 5mm editado: pág 2 (200×100) → 190×90 (não o tamanho da pág 1)', near(ed[1].w, 190) && near(ed[1].h, 90));
  const ne = await sizes({ ...ws, boxesEdited: false });
  check('sem edição: pág 2 usa as próprias caixas (200×100 inteira)', near(ne[1].w, 200) && near(ne[1].h, 100));
}

// ── Imposição com MOLDURA (pageFrame) — usava constante inexistente e quebrava
{
  const { calcImpositionPlan } = await import('../src/imposition/layout.js');
  const { generateImpositionPDF, generateScaledImpositionPDF } = await import('../src/imposition/pdfOutput.js');
  const { calcImpositionLayout } = await import('../src/imposition/layout.js');
  const d0 = await PDFDocument.create();
  for (let i = 0; i < 2; i++) d0.addPage([100 * PT, 150 * PT]).drawRectangle({ x: 5, y: 5, width: 50, height: 50 });
  const bytes = await d0.save();
  const z = { top: 0, bot: 0, left: 0, right: 0 };
  const ws = { method: 'custom', media: { w: 100, h: 150 }, mediaRect: { x: 0, y: 0, w: 100 * PT, h: 150 * PT }, boxes: { trim: z, bleed: z } };
  const sheet = { id: 'a3', name: 'A3', w: 297, h: 420 };
  let ok1 = false, ok2 = false;
  try {
    const plan = calcImpositionPlan(ws, { sheet, orientation: 'best', cols: 0, rows: 0, gap: 0, margin: 10, trimSheet: false });
    await generateImpositionPDF(bytes, ws, plan, { cropMarks: true, pageFrame: true });
    ok1 = true;
  } catch (e) { console.log('   ', e.message); }
  try {
    const plan = calcImpositionLayout(ws, { sheet, orientation: 'best', maxCols: 0, maxRows: 0, gap: 0, margin: 10, scaleMode: 'scale', scaleType: 'fit', trimSheet: false });
    await generateScaledImpositionPDF(bytes, ws, plan, { cropMarks: true, pageFrame: true });
    ok2 = true;
  } catch (e) { console.log('   ', e.message); }
  check('imposição 100% com moldura gera sem erro', ok1);
  check('imposição com escala + moldura gera sem erro', ok2);
}

// ── Redimensionar "Proporcional" com SOBRA FINA (regra Dayall: até 2 mm/lado
// estica para encher; acima disso mantém borda, ou corta se confirmado)
try {
  const { createCanvas } = require('@napi-rs/canvas');
  const pdfjs = await import(pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href);
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.worker.min.mjs')).href;
  const { generateResizedPDF } = await import('../src/imposition/pdfOutput.js');
  const d0 = await PDFDocument.create();
  d0.addPage([148 * PT, 210 * PT]).drawRectangle({ x: 0, y: 0, width: 148 * PT, height: 210 * PT, color: rgb(1, 0, 0) });
  const a5 = await d0.save();
  const z = { top: 0, bot: 0, left: 0, right: 0 };
  const ws = { method: 'custom', media: { w: 148, h: 210 }, mediaRect: { x: 0, y: 0, w: 148 * PT, h: 210 * PT }, boxes: { trim: z, bleed: z } };
  const edge = async (bytes) => {
    const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes) }).promise;
    const page = await doc.getPage(1); const vp = page.getViewport({ scale: 3 });
    const c = createCanvas(Math.round(vp.width), Math.round(vp.height)); const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: x, viewport: vp }).promise;
    const [r, g, b] = x.getImageData(1, Math.round(c.height / 2), 1, 1).data;
    return r > 200 && g < 60 && b < 60 ? 'vermelho' : `branco/outro(${r},${g},${b})`;
  };
  const opts = { preserveBleed: false, outputBleedMM: 0 };
  check('A5→A4 proporcional SEM regra: sobra branca na borda (comportamento antigo)', (await edge(await generateResizedPDF(a5, ws, 210, 297, 'letterbox', opts))) !== 'vermelho');
  check('A5→A4 proporcional COM regra 2 mm: borda vermelha (sem fio branco)', (await edge(await generateResizedPDF(a5, ws, 210, 297, 'letterbox', { ...opts, fillTolMM: 2 }))) === 'vermelho');
  check('A5→210×210 (sobra grande): mantém a borda sem confirmação', (await edge(await generateResizedPDF(a5, ws, 210, 210, 'letterbox', { ...opts, fillTolMM: 2 }))) !== 'vermelho');
  check('A5→210×210 confirmado "preencher cortando": borda vermelha', (await edge(await generateResizedPDF(a5, ws, 210, 210, 'letterbox', { ...opts, fillTolMM: 2, fillLarge: 'cover' }))) === 'vermelho');
} catch (e) { console.log('✗ FALHOU teste de sobra fina:', e.message); fail++; }

// ── Operações em SEQUÊNCIA reaproveitando o documento já montado (cache)
{
  const step1 = await composePdf([{ src: 'a', page: 3 }, { src: 'a', page: 1, rot: 90 }, { src: 'a', page: 2 }], { a: A });
  const step2 = await composePdf([{ src: 's', page: 3 }, { src: 's', page: 1 }], { s: step1 });   // usa o cache de step1
  const fresh = await composePdf([{ src: 's', page: 3 }, { src: 's', page: 1 }], { s: new Uint8Array(step1) });  // relendo do zero
  const sz = async b => computePageBoxes(await PDFDocument.load(b)).map(p => `${Math.round(p.media.w)}x${Math.round(p.media.h)}`).join(',');
  check('sequência com cache = resultado relendo do zero', (await sz(step2)) === (await sz(fresh)) && (await sz(step2)) === '200x100,120x120');
}

// ── partsFromState / pendências ─────────────────────────────────────────────
{
  const st = { pages: 3, pageOrder: [2, 3, 1], pageRotations: { 3: 90 } };
  const parts = partsFromState(st);
  check('partsFromState segue a ordem da tela + giros',
    parts.map(p => `${p.page}:${p.rot}`).join(',') === '2:0,3:90,1:0');
  check('hasPendingPageOps detecta ordem/giro', hasPendingPageOps(st) && !hasPendingPageOps({ pageOrder: [1, 2], pageRotations: { 1: 0 } }));
}

// ── Render: o quadrado vermelho (topo-esq) foi para o TOPO-DIREITO após 90° horário
try {
  const { createCanvas } = require('@napi-rs/canvas');
  const pdfjs = await import(pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href);
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.worker.min.mjs')).href;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(rotated) }).promise;
  const page = await doc.getPage(1);
  const vp = page.getViewport({ scale: 1 });
  const cv = createCanvas(Math.round(vp.width), Math.round(vp.height));
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  const px = (x, y) => ctx.getImageData(x, y, 1, 1).data;
  const isRed = ([r, g, b]) => r > 200 && g < 60 && b < 60;
  const W = cv.width, H = cv.height;
  check('render: canto superior-DIREITO vermelho (conteúdo girou 90° horário)', isRed(px(W - 10, 10)));
  check('render: canto superior-esquerdo branco', !isRed(px(10, 10)));
} catch (e) {
  console.log('… render pulado:', e?.message ?? e);
}

console.log(fail === 0 ? '\nDOC-OPS: OK' : `\nDOC-OPS: ${fail} FALHA(S)`);
process.exit(fail ? 1 : 0);
