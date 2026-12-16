// Conserto de PDF "mal fechado" (repairPdf) e fila de desenho (pdfPages).
// Uso: node tests/test-repair.mjs
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, '..', 'package.json'));
const PDFLib = require('pdf-lib');
globalThis.window = { PDFLib, requestAnimationFrame: cb => setTimeout(cb, 0) };

const { repairPdf } = await import('../src/utils/docOps.js');
const { createRenderQueue, releasePage } = await import('../src/lib/pdfPages.js');
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const { PDFDocument, StandardFonts } = PDFLib;
let fail = 0;
const check = (l, c) => { console.log(`${c ? '✓' : '✗ FALHOU'} ${l}`); if (!c) fail++; };
const opens = async b => {
  const task = pdfjs.getDocument({ data: b.slice(), verbosity: 0 });
  try { return (await task.promise).numPages; }
  catch { return 0; }
  finally { await task.destroy(); }
};

// PDF de 3 páginas com texto, sem object streams (tabela xref clássica no fim).
const src = await PDFDocument.create();
const font = await src.embedFont(StandardFonts.Helvetica);
for (let i = 1; i <= 3; i++) src.addPage([300, 400]).drawText(`Pagina ${i}`, { x: 40, y: 200, size: 24, font });
const good = await src.save({ useObjectStreams: false });
const text = Buffer.from(good).toString('latin1');

console.log('── PDF mal fechado');
const semXref = good.slice(0, text.lastIndexOf('endobj') + 6);
check('sem tabela final: o pdf.js recusa o arquivo original', (await opens(semXref)) === 0);
const fixed = await repairPdf(semXref);
check('sem tabela final: consertado abre com as 3 páginas', (await opens(fixed)) === 3);

const shifted = new Uint8Array([...good.slice(0, 9), ...Buffer.from('%' + 'x'.repeat(3000) + '\n'), ...good.slice(9)]);
check('tabela com posições erradas: consertado abre com as 3 páginas', (await opens(await repairPdf(shifted))) === 3);

let threw = false;
try { await repairPdf(good.slice(0, 200)); } catch { threw = true; }
check('arquivo cortado no começo: conserto desiste com erro (não inventa páginas)', threw);

console.log('── Fila de desenho');
const q = createRenderQueue(2);
let running = 0, maxRunning = 0;
const job = () => q(async () => { running++; maxRunning = Math.max(maxRunning, running); await new Promise(r => setTimeout(r, 5)); running--; });
await Promise.all(Array.from({ length: 12 }, job));
check(`12 pedidos → no máximo 2 ao mesmo tempo (${maxRunning})`, maxRunning === 2);
const r = await Promise.allSettled([q(async () => { throw new Error('x'); }), q(async () => 7)]);
check('erro numa tarefa não trava a fila', r[0].status === 'rejected' && r[1].value === 7);
let cleaned = 0;
releasePage({ cleanup: () => { cleaned++; } }); releasePage(null); releasePage({ cleanup: () => { throw new Error('fechado'); } });
check('releasePage chama cleanup e ignora página nula ou já fechada', cleaned === 1);

console.log(fail ? `\n✗ ${fail} falha(s)` : '\n✓ conserto e fila OK');
process.exit(fail ? 1 : 0);
