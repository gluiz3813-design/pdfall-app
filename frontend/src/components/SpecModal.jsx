/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
import { useEffect, useRef, useState } from 'react';
import { fmt } from '../utils/geometry.js';
import { releasePage } from '../lib/pdfPages.js';

const PT_PER_MM = 72 / 25.4;

function applyGuides(ctx, vp, trimRect, bleed) {
  if (!trimRect) return;
  const drawBox = (r, color, dashed, lw) => {
    const [ax, ay] = vp.convertToViewportPoint(r.x, r.y);
    const [bx, by] = vp.convertToViewportPoint(r.x + r.w, r.y + r.h);
    const x = Math.min(ax, bx), y = Math.min(ay, by);
    const w = Math.abs(bx - ax), h = Math.abs(by - ay);
    ctx.strokeStyle = color;
    ctx.setLineDash(dashed ? [5, 4] : []);
    ctx.lineWidth = lw;
    ctx.strokeRect(x, y, w, h);
  };
  if (bleed > 0) {
    const bl = bleed * PT_PER_MM;
    drawBox({ x: trimRect.x - bl, y: trimRect.y - bl, w: trimRect.w + 2*bl, h: trimRect.h + 2*bl }, '#F59E0B', true, 1.2);
  }
  drawBox(trimRect, '#E5322D', false, 1.4);
  ctx.setLineDash([]);
}

function renderThumb(canvas, state, trimRect, bleed) {
  if (!canvas || !state) return;

  if (state.fileType === 'image' && state.imageSrc) {
    const img = new Image();
    img.onload = () => {
      const thumbW = 268;
      const scale  = thumbW / state.mediaRect.w;
      const thumbH = Math.round(state.mediaRect.h * scale);
      const dpr    = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width        = Math.round(thumbW * dpr);
      canvas.height       = Math.round(thumbH * dpr);
      canvas.style.width  = thumbW + 'px';
      canvas.style.height = thumbH + 'px';
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.drawImage(img, 0, 0, thumbW, thumbH);
      const fakeVp = {
        convertToViewportPoint: (pdfX, pdfY) => [pdfX * scale, thumbH - pdfY * scale],
      };
      applyGuides(ctx, fakeVp, trimRect, bleed);
    };
    img.src = state.imageSrc;
    return;
  }

  if (!state.pdfjsDoc) return;
  // A prévia é pedida várias vezes seguidas ao abrir (largura/altura/sangria
  // chegam em sequência). Desenhar no MESMO canvas em paralelo faz o pdf.js
  // rejeitar ("Cannot use the same canvas during multiple render()") e a
  // prévia ficava em branco. Renderiza num canvas próprio, copia no fim e
  // descarta pedidos atrasados.
  // A página em si é desenhada UMA vez por arquivo (guardada no próprio
  // canvas); os pedidos seguintes só redesenham as guias por cima. Antes cada
  // pedido desenhava a página de novo, em paralelo, descompactando as imagens
  // várias vezes — num PDF pesado isso era o maior pico de memória ao abrir.
  const token = (canvas._specToken = (canvas._specToken ?? 0) + 1);
  if (canvas._specDoc !== state.pdfjsDoc) {
    canvas._specDoc  = state.pdfjsDoc;
    canvas._specBase = renderSpecBase(state.pdfjsDoc);
  }
  canvas._specBase.then(({ off, vp, dpr }) => {
    if (canvas._specToken !== token) return;
    canvas.width        = off.width;
    canvas.height       = off.height;
    canvas.style.width  = Math.round(vp.width)  + 'px';
    canvas.style.height = Math.round(vp.height) + 'px';
    const ctx = canvas.getContext('2d');
    ctx.drawImage(off, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    applyGuides(ctx, vp, trimRect, bleed);
  }).catch(() => { /* prévia é auxiliar — falha não bloqueia a confirmação */ });
}

// Desenha a página 1 num canvas à parte (sem guias) e solta a página da
// memória do pdf.js em seguida.
async function renderSpecBase(pdfjsDoc) {
  const page = await pdfjsDoc.getPage(1);
  try {
    const base  = page.getViewport({ scale: 1 });
    const scale = 268 / base.width;
    const vp    = page.getViewport({ scale });
    const dpr   = Math.min(window.devicePixelRatio || 1, 2);
    const off = document.createElement('canvas');
    off.width  = Math.round(vp.width  * dpr);
    off.height = Math.round(vp.height * dpr);
    const octx = off.getContext('2d');
    octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    octx.fillStyle = '#ffffff';
    octx.fillRect(0, 0, vp.width, vp.height);
    await page.render({ canvasContext: octx, viewport: vp }).promise;
    return { off, vp, dpr };
  } finally {
    releasePage(page);
  }
}

export default function SpecModal({ open, state, fileName, onCancel, onConfirm }) {
  const canvasRef = useRef(null);
  const [trimW, setTrimW] = useState('');
  const [trimH, setTrimH] = useState('');
  const [bleed, setBleed] = useState('');

  useEffect(() => {
    if (!open || !state) return;
    setTrimW((Math.round(state.trim.w * 10) / 10).toString());
    setTrimH((Math.round(state.trim.h * 10) / 10).toString());
    setBleed(state.bleed.toString());
  }, [open, state]);

  useEffect(() => {
    if (!open || !state) return;
    const w = parseFloat(trimW), h = parseFloat(trimH);
    if (!w || !h) return;
    const updatedTrimRect = (() => {
      if (state.trimRect) {
        const cx = state.trimRect.x + state.trimRect.w / 2;
        const cy = state.trimRect.y + state.trimRect.h / 2;
        const wPt = w * PT_PER_MM, hPt = h * PT_PER_MM;
        return { x: cx - wPt / 2, y: cy - hPt / 2, w: wPt, h: hPt };
      }
      return state.trimRect;
    })();
    renderThumb(canvasRef.current, state, updatedTrimRect, parseFloat(bleed) || 0);
  }, [open, state, trimW, trimH, bleed]);

  if (!open || !state) return null;

  const { method, detectedBleed, marksInfo, media, pages } = state;

  let badgeClass, badgeText, methodText;
  let bleedNote = '';

  if (method === 'boxes') {
    badgeClass = 'badge ok';
    badgeText = '● Confiança alta — TrimBox definido no arquivo';
    methodText = 'Boxes do PDF (arquivo bem fechado)';
    const d = detectedBleed;
    if (d) bleedNote = `Detectada por lado — esq ${fmt(d.left)} · dir ${fmt(d.right)} · sup ${fmt(d.top)} · inf ${fmt(d.bottom)} mm`;
  } else if (method === 'imposed') {
    badgeClass = 'badge ok';
    badgeText = `● Folha já montada — ${marksInfo?.multiCell} páginas/peças com marcas de corte. O arquivo será mantido como está.`;
    methodText = 'Folha montada (livreto/imposição) — nada é recortado; as ferramentas trabalham por cima';
  } else if (method === 'marks') {
    badgeClass = 'badge mid';
    badgeText = '● Confiança média — detectado pelas marcas de corte, confira no preview';
    methodText = `Marcas de corte vetoriais (${marksInfo?.support} traços compatíveis encontrados)`;
    bleedNote = parseFloat(bleed) > 0
      ? 'Estimada pelo afastamento das marcas — confira.'
      : 'Não foi possível estimar a sangria pelas marcas. Informe se o arquivo tiver.';
  } else {
    badgeClass = 'badge warn';
    badgeText = '● Formato personalizado — confira e ajuste o formato fechado e a sangria';
    methodText = 'Personalizado — dimensões lidas direto do arquivo. Ajuste se necessário.';
    bleedNote = 'Sangria não detectada. Informe o valor se o arquivo tiver área de sangria.';
  }

  const handleConfirm = () => {
    const w = parseFloat(trimW), h = parseFloat(trimH), b = parseFloat(bleed);
    onConfirm({
      trimW: w > 0 ? w : state.trim.w,
      trimH: h > 0 ? h : state.trim.h,
      bleed: b >= 0 && !isNaN(b) ? b : (state.bleed ?? 0),   // campo ainda vazio → sangria detectada
    });
  };

  return (
    <div className="overlay open">
      <div className="modal">
        <div className="corner" />
        <h3>Especificações encontradas</h3>
        <p className="sub">{fileName}</p>
        <div className="modal-grid">
          <div>
            <div className="thumb-wrap">
              <canvas ref={canvasRef} id="thumb-canvas" />
            </div>
            <div className="legend">
              <span className="l-trim"><i />Corte (formato fechado)</span>
              <span className="l-bleed"><i />Sangria</span>
            </div>
          </div>
          <div>
            <div className={badgeClass}>{badgeText}</div>
            <div className="spec-rows">
              <div className="spec-row">
                <label>Páginas</label>
                <div className="spec-static mono">{pages} {pages === 1 ? 'página' : 'páginas'}</div>
              </div>
              <div className="spec-row">
                <label>Tamanho do arquivo (MediaBox)</label>
                <div className="spec-static mono">{fmt(media.w)} × {fmt(media.h)} mm</div>
              </div>
              <div className="spec-row">
                <label>Formato fechado</label>
                <div className="inputs">
                  <input type="number" step="0.1" min="1" value={trimW} onChange={e => setTrimW(e.target.value)} />
                  <span className="x">×</span>
                  <input type="number" step="0.1" min="1" value={trimH} onChange={e => setTrimH(e.target.value)} />
                  <span className="unit">mm</span>
                </div>
              </div>
              <div className="spec-row">
                <label>Sangria</label>
                <div className="inputs">
                  <input type="number" step="0.5" min="0" value={bleed} onChange={e => setBleed(e.target.value)} />
                  <span className="unit">mm por lado</span>
                </div>
                {bleedNote && <div className="detected-note">{bleedNote}</div>}
              </div>
              <div className="spec-row">
                <label>Método de detecção</label>
                <div className="spec-static">{methodText}</div>
              </div>
            </div>
            <div className="modal-actions">
              <button className="btn" onClick={onCancel}>Trocar arquivo</button>
              <button className="btn primary" onClick={handleConfirm}>Confirmar e continuar</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
