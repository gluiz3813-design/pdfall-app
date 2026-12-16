// EQUIVALÊNCIA: o caminho rápido (renderiza só as 4 faixas de borda) produz
// exatamente as mesmas tiras de sangria que o caminho antigo (rasteriza a
// página inteira e recorta o anel). Validado pixel a pixel com um canvas de
// software determinístico (nearest-neighbor), sem depender do navegador.

const log = [];
let fail = 0;
const check = (l, c) => { console.log(`${c ? '✓' : '✗ FALHOU'} ${l}`); if (!c) fail++; };

// ── Canvas de software: só o necessário (translate/scale ±1 + drawImage) ──
class SwCanvas {
  constructor(w, h) { this.width = Math.max(1, Math.round(w)); this.height = Math.max(1, Math.round(h)); this.px = new Int32Array(this.width * this.height).fill(-1); }
  getContext() { return new SwCtx(this); }
}
class SwCtx {
  constructor(c) { this.c = c; this.sx = 1; this.sy = 1; this.tx = 0; this.ty = 0; this.st = []; this.fillStyle = ''; }
  save() { this.st.push([this.sx, this.sy, this.tx, this.ty]); }
  restore() { [this.sx, this.sy, this.tx, this.ty] = this.st.pop(); }
  translate(a, b) { this.tx += this.sx * a; this.ty += this.sy * b; }
  scale(u, v) { this.sx *= u; this.sy *= v; }
  fillRect() {}
  drawImage(src, ...a) {
    let sx0, sy0, sw, sh, dx, dy, dw, dh;
    if (a.length === 8) [sx0, sy0, sw, sh, dx, dy, dw, dh] = a;
    else if (a.length === 2) { [dx, dy] = a; sx0 = 0; sy0 = 0; sw = src.width; sh = src.height; dw = sw; dh = sh; }
    else throw new Error('drawImage: assinatura não suportada no teste');
    for (let j = 0; j < Math.round(dh); j++) {
      for (let i = 0; i < Math.round(dw); i++) {
        const u = sx0 + Math.floor((i + 0.5) * sw / dw);
        const v = sy0 + Math.floor((j + 0.5) * sh / dh);
        if (u < 0 || v < 0 || u >= src.width || v >= src.height) continue;
        const val = src.px[v * src.width + u];
        const X = this.sx === 1 ? (this.tx + dx + i) : (this.tx - dx - i - 1);
        const Y = this.sy === 1 ? (this.ty + dy + j) : (this.ty - dy - j - 1);
        if (X < 0 || Y < 0 || X >= this.c.width || Y >= this.c.height) continue;
        this.c.px[Y * this.c.width + X] = val;
      }
    }
  }
}
const mk = (w, h) => new SwCanvas(w, h);
globalThis.document = { createElement: () => new SwCanvas(1, 1) };

const { composeBleed, extractStrips, buildRingStrips } = await import('../src/imposition/autoBleed.js');

const crop = (src, sx, sy, sw, sh) => {
  const c = mk(sw, sh);
  c.getContext().drawImage(src, sx, sy, sw, sh, 0, 0, sw, sh);
  return c;
};
const same = (a, b) => {
  if (a.width !== b.width || a.height !== b.height) return `tamanho ${a.width}×${a.height} vs ${b.width}×${b.height}`;
  for (let i = 0; i < a.px.length; i++) if (a.px[i] !== b.px[i]) {
    const x = i % a.width, y = (i / a.width) | 0;
    return `pixel (${x},${y}): ${a.px[i]} vs ${b.px[i]}`;
  }
  return null;
};

// Cenários: arte normal, sangria maior que a arte (base esticada), arte estreita
for (const [W, H, b, nome] of [[20, 12, 4, 'arte 20×12, sangria 4'],
                               [16, 16, 3, 'arte quadrada 16, sangria 3'],
                               [10, 6, 9,  'sangria (9) MAIOR que a altura (6) — base esticada'],
                               [7, 30, 2,  'arte estreita 7×30']]) {
  // Fonte sintética: cada pixel com valor único
  const src = mk(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) src.px[y * W + x] = y * 1000 + x;

  // ── ANTIGO: página inteira → compose → recorta anel
  const old = extractStrips(composeBleed(src, b, mk), b, W, H, mk);

  // ── NOVO: só as 4 faixas de borda (é o que o pdf.js vai renderizar)
  const bd = Math.min(b, W, H);
  const bands = {
    top:    crop(src, 0, 0, W, bd),
    bottom: crop(src, 0, H - bd, W, bd),
    left:   crop(src, 0, 0, bd, H),
    right:  crop(src, W - bd, 0, bd, H),
  };
  const neu = buildRingStrips(bands, W, H, b, mk);

  let diff = null;
  for (const k of ['top', 'bottom', 'left', 'right']) {
    const d = same(old[k], neu[k]);
    if (d) { diff = `${k}: ${d}`; break; }
  }
  check(`${nome} — 4 tiras idênticas ao método antigo`, diff === null);
  if (diff) console.log('   ', diff);

  // custo: pixels rasterizados
  const antigo = W * H, novo = 2 * bd * (W + H);
  log.push(`   ${nome}: rasteriza ${novo} px em vez de ${antigo} px`);
}
log.forEach(l => console.log(l));

console.log(fail === 0 ? '\n══ ANEL DE SANGRIA: EQUIVALÊNCIA PIXEL A PIXEL CONFIRMADA ══' : `\n══ ${fail} DIVERGÊNCIA(S) ══`);
process.exit(fail ? 1 : 0);
