/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
import { useEffect, useRef, useCallback } from 'react';
import { effectivePageBoxes } from '../utils/docOps.js';
import { boxRectPt } from '../utils/geometry.js';
import { releasePage } from '../lib/pdfPages.js';

const DEBUG = false;
const log = (...a) => DEBUG && console.log(...a);

// ── Desenha guias no guide-canvas (coordenadas CSS via vp.convertToViewportPoint) ───
function drawGuides(ctx, vp, state) {
  const drawBox = (rectPt, color, dashed, lw) => {
    const [ax, ay] = vp.convertToViewportPoint(rectPt.x, rectPt.y);
    const [bx, by] = vp.convertToViewportPoint(rectPt.x + rectPt.w, rectPt.y + rectPt.h);
    const x = Math.min(ax, bx), y = Math.min(ay, by);
    const w = Math.abs(bx - ax),  h = Math.abs(by - ay);
    ctx.strokeStyle = color;
    ctx.setLineDash(dashed ? [5, 4] : []);
    ctx.lineWidth = lw;
    ctx.strokeRect(x + 0.5, y + 0.5, w, h);
  };

  // Caixas da PÁGINA ATUAL. Em documentos de tamanhos MISTOS (combinados / saída
  // do encaixe), cada página tem caixas próprias — usamos state.pageBoxes. Para a
  // página do MESMO tamanho da analisada, usamos state.boxes (respeita a edição
  // manual na aba Caixas). Assim as guias batem em cada página.
  const pp = state.pdfPage ?? state.curPage ?? 1;
  const pb = effectivePageBoxes(state)[pp - 1];
  const differsInSize = pb && state.media &&
    (Math.abs(pb.media.w - state.media.w) > 0.5 || Math.abs(pb.media.h - state.media.h) > 0.5);
  const src = differsInSize
    ? { boxes: pb.boxes, media: pb.media, mediaRect: pb.mediaRect }
    : { boxes: state.boxes, media: state.media, mediaRect: state.mediaRect };

  if (src.boxes && src.mediaRect) {
    const trimRect  = boxRectPt(src.boxes, src.media, src.mediaRect, 'trim');
    const bleedRect = boxRectPt(src.boxes, src.media, src.mediaRect, 'bleed');
    const tr = src.boxes.trim, bl = src.boxes.bleed;
    const bleedDiffers = ['top', 'bot', 'left', 'right'].some(s => tr[s] !== bl[s]);
    if (bleedDiffers) drawBox(bleedRect, '#F59E0B', true, 1.2);
    drawBox(trimRect, '#E5322D', false, 1.4);
  } else if (state.trimRect) {
    drawBox(state.trimRect, '#E5322D', false, 1.4);
  }
  ctx.setLineDash([]);
}

// ── Componente ────────────────────────────────────────────────────────────────

export default function PreviewCanvas({
  state,
  zoom,
  onViewportReady,
  drawCanvasRef,
  drawCanvasHandlers = {},
  onCtrlWheel,
}) {
  const canvasRef    = useRef(null); // renderiza a página (PDF ou imagem)
  const guideRef     = useRef(null); // overlay transparente para as guias
  const hostRef      = useRef(null);
  const vpRef        = useRef(null); // viewport atual; null enquanto renderiza
  const renderIdRef  = useRef(0);    // token de cancelamento
  const renderTaskRef = useRef(null); // pdfjs RenderTask em andamento
  const shownPageRef  = useRef(null); // página do pdf.js na tela (mantida p/ zoom rápido)

  // Atualiza refs com os props mais recentes — síncrono, antes de qualquer effect
  const stateRef = useRef(state);
  stateRef.current = state;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const onViewportReadyRef = useRef(onViewportReady);
  onViewportReadyRef.current = onViewportReady;

  // ── Redesenha somente as guias (sem re-renderizar a página) ────────────────
  const redrawGuides = useCallback(() => {
    const gc = guideRef.current;
    const vp = vpRef.current;
    if (!gc || !vp) return;
    const s   = stateRef.current;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = gc.width  / dpr;
    const cssH = gc.height / dpr;
    const ctx  = gc.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    drawGuides(ctx, vp, s);

    // Log de depuração
    if (s.boxes && s.mediaRect) {
      const boxName = 'trim';
      const tr  = boxRectPt(s.boxes, s.media, s.mediaRect, boxName);
      const [ax, ay] = vp.convertToViewportPoint(tr.x, tr.y);
      const [bx, by] = vp.convertToViewportPoint(tr.x + tr.w, tr.y + tr.h);
      log(
        `[PDFall guias] ${boxName}: PDF(${tr.x.toFixed(1)},${tr.y.toFixed(1)} ${tr.w.toFixed(1)}×${tr.h.toFixed(1)}pt)` +
        ` → canvas(${Math.min(ax,bx).toFixed(0)},${Math.min(ay,by).toFixed(0)} ${Math.abs(bx-ax).toFixed(0)}×${Math.abs(by-ay).toFixed(0)}px)` +
        ` | vp ${Number(vp.width).toFixed(0)}×${Number(vp.height).toFixed(0)}px`
      );
    }
  }, []); // estável — lê dos refs

  // ── Render completo: página + guias ─────────────────────────────────────────
  const renderFull = useCallback(() => {
    const s      = stateRef.current;
    const z      = zoomRef.current;
    const canvas = canvasRef.current;
    const gc     = guideRef.current;
    const host   = hostRef.current;
    if (!canvas || !gc || !host) return;

    const hasPdf = !!s?.pdfjsDoc;
    const hasImg = s?.fileType === 'image' && !!s?.imageSrc;
    if (!hasPdf && !hasImg) return;

    // Cancela render pdfjs em andamento para não corromper o canvas
    if (renderTaskRef.current) {
      try { renderTaskRef.current.cancel(); } catch { /* render já finalizado */ }
      renderTaskRef.current = null;
    }

    // Invalida viewport enquanto o render async ainda não terminou
    vpRef.current = null;
    const id   = ++renderIdRef.current;
    const dpr  = Math.min(window.devicePixelRatio || 1, 2);
    const maxW = Math.max(280, host.clientWidth  - 48);
    const maxH = Math.max(280, host.clientHeight - 48);

    // Chamado quando a página terminou de renderizar no #main-canvas
    const done = (vp, cssW, cssH, scale) => {
      if (id !== renderIdRef.current) return; // render cancelado

      // Sincroniza guide-canvas com o main-canvas
      gc.width        = Math.round(cssW * dpr);
      gc.height       = Math.round(cssH * dpr);
      gc.style.width  = `${Math.round(cssW)}px`;
      gc.style.height = `${Math.round(cssH)}px`;

      vpRef.current = vp;
      if (onViewportReadyRef.current) onViewportReadyRef.current(vp, scale, cssW, cssH);

      // Desenha guias no overlay com o estado mais atual
      const ctx = gc.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);
      drawGuides(ctx, vp, stateRef.current);
      log(`[PDFall render] ok | ${cssW.toFixed(0)}×${cssH.toFixed(0)}px escala=${scale.toFixed(4)} id=${id}`);
    };

    if (hasImg) {
      const aspect = s.mediaRect.w / s.mediaRect.h;
      let fitW = Math.min(maxW, 900);
      if (fitW / aspect > maxH) fitW = maxH * aspect;
      const tW    = Math.max(80, z != null ? fitW * (z / 100) : fitW);
      const scale = tW / s.mediaRect.w;
      const cssH  = Math.round(s.mediaRect.h * scale);

      const img = new Image();
      img.onload = () => {
        if (id !== renderIdRef.current) return;
        canvas.width        = Math.round(tW   * dpr);
        canvas.height       = Math.round(cssH * dpr);
        canvas.style.width  = `${Math.round(tW)}px`;
        canvas.style.height = `${Math.round(cssH)}px`;
        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.drawImage(img, 0, 0, tW, cssH);
        done({
          width:  tW,
          height: cssH,
          convertToViewportPoint: (px, py) => [px * scale, cssH - py * scale],
          convertToPdfPoint:      (vx, vy) => [vx / scale, (cssH - vy) / scale],
        }, tW, cssH, scale);
      };
      img.onerror = () => { if (id === renderIdRef.current) console.error('[PDFall] erro imagem'); };
      img.src = s.imageSrc;
    } else {
      const pdfPage = s.pdfPage ?? s.curPage; // pdfPage = página real após reordenação
      s.pdfjsDoc.getPage(pdfPage).then(page => {
        if (id !== renderIdRef.current) return;
        const rotation = s.pageRotations?.[pdfPage] ?? 0;
        const base = page.getViewport({ scale: 1, rotation });
        let fitW = Math.min(maxW, 900);
        if (base.height * (fitW / base.width) > maxH) fitW = maxH * (base.width / base.height);
        const tW    = Math.max(80, z != null ? fitW * (z / 100) : fitW);
        const scale = tW / base.width;
        const vp    = page.getViewport({ scale, rotation });

        canvas.width        = Math.round(vp.width  * dpr);
        canvas.height       = Math.round(vp.height * dpr);
        canvas.style.width  = `${Math.round(vp.width)}px`;
        canvas.style.height = `${Math.round(vp.height)}px`;
        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, vp.width, vp.height);

        const task = page.render({ canvasContext: ctx, viewport: vp });
        renderTaskRef.current = task;
        task.promise.then(() => {
          renderTaskRef.current = null;
          // Trocou de página: solta a anterior da memória do pdf.js. A atual
          // fica guardada para o zoom redesenhar sem reler o arquivo.
          if (shownPageRef.current && shownPageRef.current !== page) releasePage(shownPageRef.current);
          shownPageRef.current = page;
          done(vp, vp.width, vp.height, scale);
        }).catch(err => {
          renderTaskRef.current = null;
          // RenderingCancelledException é esperado quando trocamos de página rapidamente
          if (id === renderIdRef.current && err?.name !== 'RenderingCancelledException') {
            console.error('[PDFall] erro render PDF:', err);
          }
        });
      }).catch(err => {
        if (id === renderIdRef.current) console.error('[PDFall] erro getPage:', err);
      });
    }
  }, []); // estável — lê dos refs

  // ── Effect 1: render completo quando página / arquivo / zoom muda ──────────
  useEffect(() => {
    renderFull();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.pdfjsDoc, state?.curPage, state?.pdfPage, state?.imageSrc, state?.fileType, zoom, renderFull,
      state?.pageRotations?.[state?.pdfPage ?? state?.curPage]]);

  // Ao sair da tela, solta a página que estava sendo mostrada.
  useEffect(() => () => { releasePage(shownPageRef.current); shownPageRef.current = null; }, []);

  // ── Effect 2: só redesenha guias quando valores das caixas mudam ──────────
  // NÃO re-renderiza a página — mantém o canvas intacto, reduz o flicker
  useEffect(() => {
    if (vpRef.current) {
      redrawGuides();
    }
    // Se vpRef.current === null: render completo em andamento, ele desenhará as guias ao terminar
  }, [state?.boxes, state?.activeBox, state?.showAllBoxes, state?.bleed, state?.activeTab, redrawGuides]);

  // ── Resize da janela → re-render completo ─────────────────────────────────
  useEffect(() => {
    window.addEventListener('resize', renderFull);
    return () => window.removeEventListener('resize', renderFull);
  }, [renderFull]);

  // ── Ctrl+scroll → zoom ────────────────────────────────────────────────────
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !onCtrlWheel) return;
    const handler = e => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      onCtrlWheel(e.deltaY);
    };
    host.addEventListener('wheel', handler, { passive: false });
    return () => host.removeEventListener('wheel', handler);
  }, [onCtrlWheel]);

  // Tamanho da PÁGINA EXIBIDA (em docs de tamanhos variados, não o da pág 1).
  const pageMedia = state?.pageBoxes?.[(state.pdfPage ?? state.curPage ?? 1) - 1]?.media ?? state?.media;
  const fmtMm = n => Number.isFinite(n) ? (Math.round(n * 10) / 10).toFixed(1).replace('.', ',') : '?';

  return (
    <div className="canvas-host" ref={hostRef}>
      <div className="main-canvas-wrap" id="main-canvas-wrap">
        <canvas ref={canvasRef} id="main-canvas" />
        <canvas ref={guideRef}  id="guide-canvas" />
        <canvas ref={drawCanvasRef} id="draw-canvas" {...drawCanvasHandlers} />
        {pageMedia && (
          <div className="preview-page-size">
            {fmtMm(pageMedia.w)} × {fmtMm(pageMedia.h)} mm
          </div>
        )}
      </div>
    </div>
  );
}
