// Folhear compartilhado: PDF grande sobe cortado em pedaços de bytes e o
// visualizador do link lê os pedaços como um arquivo só (Range); e o
// reconhecimento do link /f/<id>.
// Uso: node tests/test-share-split.mjs
import { createRequire } from 'module';
import { deflateSync } from 'zlib';
import { fileURLToPath } from 'url';
import path from 'path';
import crypto from 'crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, '..', 'package.json'));
const PDFLib = require('pdf-lib');
globalThis.window = { PDFLib, location: { pathname: '/', origin: 'https://pdfall.dayall.com.br' } };

const { sharedIdFromPath, byteParts, rangeReader } = await import('../src/lib/flipLink.js');
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const { PDFDocument, StandardFonts } = PDFLib;
let fail = 0;
const check = (l, c) => { console.log(`${c ? '✓' : '✗ FALHOU'} ${l}`); if (!c) fail++; };

// 24 páginas, cada uma com "Pagina N" e uma imagem PNG de ruído (não
// comprime): ~145 KB por página, ~3,5 MB no total.
const src = await PDFDocument.create();
const font = await src.embedFont(StandardFonts.Helvetica);
const noise = (w, h) => crypto.randomBytes(w * h * 3);
const crc = buf => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } c = 0xffffffff; for (const b of buf) c = t[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
const png = (w, h) => {
  const raw = noise(w, h); const rows = [];
  for (let y = 0; y < h; y++) rows.push(Buffer.from([0]), raw.subarray(y * w * 3, (y + 1) * w * 3));
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
};
for (let i = 1; i <= 24; i++) {
  const p = src.addPage([300, 400]);
  const img = await src.embedPng(png(220, 220));
  p.drawImage(img, { x: 40, y: 120, width: 220, height: 220 });
  p.drawText(`Pagina ${i}`, { x: 40, y: 60, size: 20, font });
}
const big = await src.save();
const PART = 700 * 1024;   // pedaços de 700 KB no teste (no app: 48 MB)
console.log(`── PDF de ${(big.byteLength / 1048576).toFixed(1)} MB em pedaços de 700 KB`);

const parts = byteParts(big, PART);
check(`cortou em ${parts.length} pedaços`, parts.length === Math.ceil(big.byteLength / PART));
check('nenhum pedaço passa do limite', parts.every(p => p.byteLength <= PART));
check('pedaços somam o arquivo inteiro', parts.reduce((a, p) => a + p.byteLength, 0) === big.byteLength);

// "Servidor" falso: entrega cada pedaço respeitando o cabeçalho Range.
const store = new Map(parts.map((p, i) => [`https://x/${i + 1}.pdf`, p]));

const fakeFetch = async (url, { headers }) => {

  const body = store.get(url);
  const m = /bytes=(\d+)-(\d+)/.exec(headers.Range);
  const slice = body.subarray(+m[1], +m[2] + 1);

  return { ok: true, status: 206, arrayBuffer: async () => slice.slice().buffer };
};
const files = parts.map((p, i) => ({ url: `https://x/${i + 1}.pdf`, size: p.byteLength }));
const read = rangeReader(files, fakeFetch);

const a = PART - 10, b = PART + 10;   // trecho que atravessa a emenda de dois pedaços
check('trecho que cruza dois pedaços sai igual ao original', Buffer.compare(Buffer.from(await read(a, b)), Buffer.from(big.subarray(a, b))) === 0);
check('arquivo inteiro remontado sai igual ao original', Buffer.compare(Buffer.from(await read(0, big.byteLength)), Buffer.from(big)) === 0);

// Servidor que ignora o Range (devolve o pedaço todo, 200): continua certo.
const read200 = rangeReader(files, async url => ({ ok: true, status: 200, arrayBuffer: async () => store.get(url).slice().buffer }));
check('servidor sem Range (200): trecho continua certo', Buffer.compare(Buffer.from(await read200(a, b)), Buffer.from(big.subarray(a, b))) === 0);

// pdf.js lendo pelo transporte de trechos, como no link público.

const transport = new pdfjs.PDFDataRangeTransport(big.byteLength, await read(0, 65536));
transport.requestDataRange = (begin, end) => { read(begin, end).then(chunk => transport.onDataRange(begin, chunk)); };
const task = pdfjs.getDocument({ range: transport, rangeChunkSize: 65536, disableAutoFetch: true, verbosity: 0 });
const doc = await task.promise;
check('pdf.js abre o arquivo em pedaços com as 24 páginas', doc.numPages === 24);
const seen = [];
for (const n of [1, 12, 24]) seen.push((await (await doc.getPage(n)).getTextContent()).items.map(t => t.str).join('').trim());
check('páginas certas (1, 12, 24) vindo de pedaços diferentes', seen.join('|') === 'Pagina 1|Pagina 12|Pagina 24');
await task.destroy();

console.log('── Link /f/<id>');
const id = '3f2b8c1e-9a4d-4e6f-8b2a-1c3d5e7f9a0b';
check('reconhece /f/<uuid>', sharedIdFromPath(`/f/${id}`) === id);
check('reconhece com barra no fim', sharedIdFromPath(`/f/${id}/`) === id);
check('ignora a página inicial', sharedIdFromPath('/') === null);
check('ignora id inválido', sharedIdFromPath('/f/../../etc') === null);

console.log(fail ? `\n✗ ${fail} falha(s)` : '\n✓ pedaços e link OK');
process.exit(fail ? 1 : 0);
