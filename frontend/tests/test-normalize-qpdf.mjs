// Testa a normalização via qpdf-wasm (substituto do Ghostscript):
//  1. PDF moderno (ObjStm + xref stream, PDF 1.6) → normaliza → pdf-lib embedPages OK
//  2. PDF com content stream LZW (que o pdf-lib NÃO decodifica) → normaliza → Flate OK
//  3. Caixas de página (MediaBox/TrimBox/BleedBox) PRESERVADAS pela normalização
//  4. Saída é PDF 1.4 clássico: sem /ObjStm, sem /XRef stream
// Roda 100% offline em Node (sem worker): chama o wasm diretamente.
// Uso: node tests/test-normalize-qpdf.mjs
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import path from 'path';
import zlib from 'zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, '..', 'package.json'));
const PDFLib = require('pdf-lib');
globalThis.window = { PDFLib };
const { PDFDocument, PDFName, rgb } = PDFLib;

let fail = 0;
const check = (l, c) => { console.log(`${c ? '✓' : '✗ FALHOU'} ${l}`); if (!c) fail++; };

// ── qpdf wasm em Node (sem fetch — carrega wasm do disco) ────────────────────
delete globalThis.fetch; // força o caminho Node/filesystem do Emscripten
const qpdfPkgDir = path.join(__dirname, '..', 'node_modules', '@jspawn', 'qpdf-wasm');
const { default: initQpdf } = await import(pathToUrl(path.join(qpdfPkgDir, 'qpdf.mjs')));
function pathToUrl(p) { return 'file://' + p.replace(/\\/g, '/'); }

const NORMALIZE_ARGS = [
  '--decode-level=generalized', '--object-streams=disable',
  '--stream-data=compress', '--force-version=1.4', '--decrypt',
];

async function normalize(bytes) {
  const mod = await initQpdf({ print: () => {}, printErr: () => {} });
  mod.FS.writeFile('/input.pdf', bytes);
  try { mod.callMain([...NORMALIZE_ARGS, '/input.pdf', '/output.pdf']); } catch {}
  const out = mod.FS.readFile('/output.pdf');
  if (!out || out.length < 64) throw new Error('saída vazia');
  return new Uint8Array(out);
}

async function qpdfTransform(bytes, args) {
  const mod = await initQpdf({ print: () => {}, printErr: () => {} });
  mod.FS.writeFile('/in.pdf', bytes);
  try { mod.callMain([...args, '/in.pdf', '/out.pdf']); } catch {}
  return new Uint8Array(mod.FS.readFile('/out.pdf'));
}

// ── PDF base com caixas e conteúdo ───────────────────────────────────────────
async function makeBasePDF() {
  const doc = await PDFDocument.create();
  for (let i = 0; i < 3; i++) {
    const page = doc.addPage([297 * 72 / 25.4, 210 * 72 / 25.4]); // A4 paisagem
    page.drawRectangle({ x: 30, y: 30, width: 200, height: 100, color: rgb(0.2, 0.5, 0.9) });
    page.node.set(PDFName.of('TrimBox'),  doc.context.obj([20, 20, 800, 570]));
    page.node.set(PDFName.of('BleedBox'), doc.context.obj([11.5, 11.5, 808.5, 578.5]));
  }
  return new Uint8Array(await doc.save({ useObjectStreams: false }));
}

const base = await makeBasePDF();

// ── 1. PDF moderno: ObjStm + xref stream ─────────────────────────────────────
const modern = await qpdfTransform(base, ['--object-streams=generate', '--force-version=1.6']);
{
  const raw = Buffer.from(modern).toString('latin1');
  check('fixture moderno contém /ObjStm', raw.includes('/ObjStm'));
  const norm = await normalize(modern);
  const nraw = Buffer.from(norm).toString('latin1');
  check('normalizado NÃO contém /ObjStm', !nraw.includes('/ObjStm'));
  check('normalizado NÃO contém xref stream (/Type /XRef)', !/\/Type\s*\/XRef\b/.test(nraw));
  check('normalizado declara PDF 1.4', nraw.startsWith('%PDF-1.4'));

  const doc = await PDFDocument.load(norm, { ignoreEncryption: true, throwOnInvalidObject: false });
  check('pdf-lib carrega o normalizado (3 páginas)', doc.getPageCount() === 3);
  const out = await PDFDocument.create();
  const [emb] = await out.embedPages([doc.getPage(0)]);
  check('pdf-lib embedPages funciona no normalizado', !!emb && emb.width > 0);

  const p0 = doc.getPage(0);
  const tb = p0.getTrimBox();
  check(`TrimBox preservado após normalizar (${tb.x},${tb.y},${tb.width},${tb.height})`,
    Math.abs(tb.x - 20) < 0.01 && Math.abs(tb.y - 20) < 0.01 &&
    Math.abs(tb.width - 780) < 0.01 && Math.abs(tb.height - 550) < 0.01);
  const bb = p0.getBleedBox();
  check('BleedBox preservado após normalizar',
    Math.abs(bb.x - 11.5) < 0.01 && Math.abs(bb.width - 797) < 0.01);
}

// ── 2. PDF com content stream LZW (pdf-lib não decodifica LZW) ───────────────
function lzwEncode(data) {
  const dict = new Map();
  for (let i = 0; i < 256; i++) dict.set(String.fromCharCode(i), i);
  let next = 258, bits = 9, cur = '', outBits = [];
  const emit = code => { for (let b = bits - 1; b >= 0; b--) outBits.push((code >> b) & 1); };
  emit(256); // Clear
  for (const chByte of data) {
    const ch = String.fromCharCode(chByte);
    if (dict.has(cur + ch)) { cur += ch; continue; }
    emit(dict.get(cur));
    dict.set(cur + ch, next++);
    if (next === (1 << bits) + 1 && bits < 12) bits++;
    cur = ch;
  }
  if (cur) emit(dict.get(cur));
  emit(257); // EOD
  const bytes = [];
  for (let i = 0; i < outBits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | (outBits[i + j] ?? 0);
    bytes.push(v);
  }
  return Buffer.from(bytes);
}

function makeLZWPDF() {
  const content = Buffer.from('0.9 0.1 0.1 rg 50 50 200 100 re f\n', 'latin1');
  const lzw = lzwEncode(content);
  const objs = [];
  objs.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objs.push('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
  objs.push('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << >> >>\nendobj\n');
  const streamHead = `4 0 obj\n<< /Length ${lzw.length} /Filter /LZWDecode >>\nstream\n`;
  const streamTail = '\nendstream\nendobj\n';

  let pdf = Buffer.from('%PDF-1.4\n', 'latin1');
  const offsets = [0];
  const parts = [pdf];
  let pos = pdf.length;
  for (const o of objs) { offsets.push(pos); const b = Buffer.from(o, 'latin1'); parts.push(b); pos += b.length; }
  offsets.push(pos);
  const sh = Buffer.from(streamHead, 'latin1'); parts.push(sh);
  parts.push(lzw);
  const st = Buffer.from(streamTail, 'latin1'); parts.push(st);
  pos += sh.length + lzw.length + st.length;

  let xref = `xref\n0 5\n0000000000 65535 f \n`;
  for (let i = 1; i <= 4; i++) xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  xref += `trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`;
  parts.push(Buffer.from(xref, 'latin1'));
  return new Uint8Array(Buffer.concat(parts));
}

{
  const lzwPdf = makeLZWPDF();
  check('fixture LZW contém /LZWDecode', Buffer.from(lzwPdf).toString('latin1').includes('/LZWDecode'));

  const norm = await normalize(lzwPdf);
  const nraw = Buffer.from(norm).toString('latin1');
  check('normalizado não contém mais /LZWDecode', !nraw.includes('/LZWDecode'));

  const doc = await PDFDocument.load(norm, { ignoreEncryption: true, throwOnInvalidObject: false });
  check('pdf-lib carrega o ex-LZW', doc.getPageCount() === 1);

  const page = doc.getPage(0);
  const cRef = page.node.get(PDFName.of('Contents'));
  const cStream = doc.context.lookup(cRef);
  const inflated = zlib.inflateSync(Buffer.from(cStream.contents)).toString('latin1');
  check('conteúdo preservado (re f do retângulo presente)', /re\s+f/.test(inflated) && inflated.includes('0.9'));
}

// ── 3. Robustez: PDF já limpo passa sem regressão ────────────────────────────
{
  const norm = await normalize(base);
  const doc = await PDFDocument.load(norm);
  check('PDF simples: páginas e tamanho preservados', doc.getPageCount() === 3 &&
    Math.abs(doc.getPage(0).getMediaBox().width - 297 * 72 / 25.4) < 0.01);
}

console.log(fail === 0 ? '\n══ NORMALIZAÇÃO QPDF: OK ══' : `\n${fail} FALHA(S)`);
process.exit(fail ? 1 : 0);
