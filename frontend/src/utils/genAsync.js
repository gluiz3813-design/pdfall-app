/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Roda um gerador do pdfOutput.js num worker (sem travar a tela). Mesmo nome e
// mesmos argumentos da chamada direta. Se o worker não estiver disponível ou
// falhar, executa o gerador normal na thread principal — nunca deixa de gerar.
import * as direct from '../imposition/pdfOutput.js';

let _w = null, _seq = 0;
const _pending = new Map();
function worker() {
  if (_w !== null) return _w;
  try {
    _w = new Worker(new URL('../workers/gen.worker.js', import.meta.url), { type: 'module' });
    _w.onmessage = ({ data }) => {
      const job = _pending.get(data.id); if (!job) return;
      _pending.delete(data.id);
      data.error ? job.reject(new Error(data.error)) : job.resolve(data.result ?? data.bytes);
    };
    _w.onerror = () => { for (const j of _pending.values()) j.reject(new Error('worker')); _pending.clear(); _w = false; };
  } catch { _w = false; }
  return _w;
}

// Prepara os argumentos para atravessar para o worker: bytes viram CÓPIAS
// transferidas (o app mantém os seus), e o estado do documento perde o que não
// é dado (o renderizador pdf.js e funções).
function prepare(args) {
  const transfer = [];
  const out = args.map(a => {
    if (a instanceof Uint8Array) { const c = a.slice(); transfer.push(c.buffer); return c; }
    if (a instanceof ArrayBuffer) { const c = new Uint8Array(a.slice(0)); transfer.push(c.buffer); return c; }
    if (a && typeof a === 'object' && !Array.isArray(a)) {
      const o = {};
      for (const [k, v] of Object.entries(a)) {
        if (k === 'pdfjsDoc' || k === 'pdfBytes' || typeof v === 'function') continue;
        o[k] = v;
      }
      return o;
    }
    return a;
  });
  return { out, transfer };
}

const LOCAL = {
  convertVectorColorsToCMYK: () => import('./vectorCMYK.js'),
  convertTextToCurves:       () => import('./fontsToCurves.js'),
};

export async function genAsync(name, ...args) {
  const w = typeof Worker !== 'undefined' ? worker() : false;
  if (w) {
    try {
      const { out, transfer } = prepare(args);
      const id = ++_seq;
      return await new Promise((resolve, reject) => {
        _pending.set(id, { resolve, reject });
        w.postMessage({ id, name, args: out }, transfer);
      });
    } catch (e) {
      console.warn(`[PDFall] ${name} no worker falhou, gerando na thread principal:`, e?.message ?? e);
    }
  }
  if (LOCAL[name]) return (await LOCAL[name]())[name](...args);
  return direct[name](...args);
}
