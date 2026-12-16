// Linhas finas na pré-visualização (costuras).
//
// Muitos PDFs (Canva, InDesign, Figma…) fatiam fotos grandes em faixas e
// recortam cada faixa com um retângulo (`re W n`). O canvas suaviza a borda do
// recorte; quando a borda cai no meio de um pixel, as duas faixas vizinhas
// cobrem esse pixel só pela metade cada e o fundo branco aparece: uma linha
// clara de 1 px atravessando a imagem. O Acrobat não mostra; o pdf.js sim.
//
// Correção: quando um recorte é um retângulo alinhado aos eixos, arredonda as
// bordas para o pixel do aparelho antes de recortar. Faixas vizinhas passam a
// dividir exatamente a mesma borda, sem pixel meio coberto. Qualquer outra
// forma de recorte segue igual. O app não usa clip() fora do pdf.js, então o
// efeito fica restrito à renderização de PDFs.
//
// O pdf.js 3 (o que o app carrega) monta o caminho direto no contexto
// (ctx.moveTo/lineTo…) e chama ctx.clip(); versões novas montam um Path2D e
// chamam ctx.clip(path). Os dois jeitos são cobertos.

const MAX = 10;   // 5 pontos (retângulo fechado voltando ao início)
const PTS = Symbol('pdfallPts');   // pontos do caminho atual | false (não é retângulo)

function add(o, x, y, isMove) {
  let p = o[PTS];
  if (p === false) return;
  if (p === undefined) p = o[PTS] = [];
  if ((isMove && p.length) || p.length >= MAX) { o[PTS] = false; return; }
  p.push(x, y);
}

// Retângulo alinhado aos eixos? Devolve [x0,y0,x1,y1] ou null.
export function rectOf(p) {
  if (!p) return null;
  let n = p.length / 2;
  if (n === 5 && p[0] === p[8] && p[1] === p[9]) n = 4;   // fechou voltando ao início
  if (n !== 4) return null;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    const dx = p[j * 2] !== p[i * 2], dy = p[j * 2 + 1] !== p[i * 2 + 1];
    if (dx === dy) return null;   // lado diagonal ou ponto repetido
  }
  const xs = [p[0], p[2], p[4], p[6]], ys = [p[1], p[3], p[5], p[7]];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

// Cantos do retângulo já arredondados ao pixel, no espaço do usuário atual.
export function snappedCorners(r, m) {
  if (!r) return null;
  const straight = (Math.abs(m.b) < 1e-9 && Math.abs(m.c) < 1e-9) || (Math.abs(m.a) < 1e-9 && Math.abs(m.d) < 1e-9);
  if (!straight) return null;
  const p0 = m.transformPoint(new DOMPoint(r[0], r[1]));
  const p1 = m.transformPoint(new DOMPoint(r[2], r[3]));
  const X0 = Math.round(Math.min(p0.x, p1.x)), X1 = Math.round(Math.max(p0.x, p1.x));
  const Y0 = Math.round(Math.min(p0.y, p1.y)), Y1 = Math.round(Math.max(p0.y, p1.y));
  if (X1 <= X0 || Y1 <= Y0) return null;   // fino demais: deixa o original
  const inv = m.inverse();
  return [[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1]].map(([x, y]) => inv.transformPoint(new DOMPoint(x, y)));
}

const SPOILERS = ['bezierCurveTo', 'quadraticCurveTo', 'arc', 'arcTo', 'ellipse', 'roundRect', 'addPath'];

function record(proto, onReset) {
  const wrap = (name, fn) => {
    const orig = proto[name];
    if (typeof orig !== 'function') return;
    proto[name] = function (...a) { fn(this, a); return orig.apply(this, a); };
  };
  if (onReset) wrap(onReset, o => { o[PTS] = []; });
  wrap('moveTo', (o, [x, y]) => add(o, x, y, true));
  wrap('lineTo', (o, [x, y]) => add(o, x, y, false));
  wrap('rect', (o, [x, y, w, h]) => {
    const p = o[PTS];
    if (p === false || (p && p.length)) { o[PTS] = false; return; }
    o[PTS] = [x, y, x + w, y, x + w, y + h, x, y + h];
  });
  for (const n of SPOILERS) wrap(n, o => { o[PTS] = false; });
}

export function installSeamFix() {
  if (typeof CanvasRenderingContext2D === 'undefined') return;
  const ctxs = [CanvasRenderingContext2D, globalThis.OffscreenCanvasRenderingContext2D].filter(Boolean);
  if (ctxs[0].prototype.__pdfallSeams) return;
  if (typeof Path2D !== 'undefined') record(Path2D.prototype, null);

  for (const Ctx of ctxs) {
    const P = Ctx.prototype;
    record(P, 'beginPath');
    const { clip, beginPath, moveTo, lineTo, closePath } = P;
    P.clip = function (a, b) {
      if (a instanceof Path2D) {                       // pdf.js novo: clip(path, regra)
        const c = snappedCorners(rectOf(a[PTS]), this.getTransform());
        if (!c) return clip.apply(this, arguments);
        const s = new Path2D();
        c.forEach((q, i) => (i ? s.lineTo(q.x, q.y) : s.moveTo(q.x, q.y)));
        s.closePath();
        return b === undefined ? clip.call(this, s) : clip.call(this, s, b);
      }
      // pdf.js 3: clip(regra?) sobre o caminho montado no próprio contexto
      const c = snappedCorners(rectOf(this[PTS]), this.getTransform());
      if (c) {
        beginPath.call(this);
        c.forEach((q, i) => (i ? lineTo : moveTo).call(this, q.x, q.y));
        closePath.call(this);
      }
      return clip.apply(this, arguments);
    };
    P.__pdfallSeams = true;
  }
}
