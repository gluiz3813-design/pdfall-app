/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Painel de páginas: miniaturas, organizar (arrastar), girar, excluir, seleção
// múltipla (Ctrl/Shift + clique ou modo Selecionar), EXTRAIR páginas para uma
// aba nova e arrastar páginas para OUTRA aba (copiar; com Shift = mover).
import { useCallback, useEffect, useRef, useState } from 'react';

const DEBUG = false;
const log = (...a) => DEBUG && console.log(...a);
import {
  DndContext, DragOverlay, closestCenter, PointerSensor,
  useSensor, useSensors,
} from '@dnd-kit/core';
import {
  SortableContext, rectSortingStrategy, arrayMove, useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { createRenderQueue, releasePage } from '../lib/pdfPages.js';

// Largura mínima por item para cada nível de zoom (1=menor, 4=maior)
const ZOOM_COL_W = { 1: 52, 2: 68, 3: 96, 4: 140 };
const GAP = 10, PADDING = 24;
// As miniaturas são renderizadas sob demanda (IntersectionObserver), então dá
// para listar bem mais páginas — antes, além da 80ª não dava para organizar.
const MAX_THUMBS = 600;
function computeCols(panelWidth, zoomLevel) {
  return Math.max(1, Math.min(8, Math.floor((panelWidth - PADDING + GAP) / (ZOOM_COL_W[zoomLevel] + GAP))));
}

// Sensor que não ativa drag quando o target é um botão
class NoButtonPointerSensor extends PointerSensor {
  static activators = [{
    eventName: 'onPointerDown',
    handler: ({ nativeEvent }) => !nativeEvent.target.closest('button'),
  }];
}

// ── Ícones ────────────────────────────────────────────────────────────────────
const IconRotate = (
  <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M10 4.5A4.5 4.5 0 1 1 7 1.1"/>
    <path d="M7 1l3 0 0 3"/>
  </svg>
);

const IconSelect = (
  <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <rect x="1.5" y="1.5" width="9" height="9" rx="1" strokeDasharray="2.5 1.5"/>
  </svg>
);

const IconTrash = (
  <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
    <path d="M2 3h8M4.5 3V2h3v1M3 3l.4 7h5.2L10 3M5 5.2v3M7 5.2v3"/>
  </svg>
);

const IconExtract = (
  <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
    <path d="M2.5 1.5h4l2 2v2"/><path d="M2.5 1.5v9h3"/><path d="M7 8.5h4M9.5 7l1.5 1.5L9.5 10"/>
  </svg>
);

const IconSend = (
  <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
    <rect x="1" y="3" width="10" height="7.5" rx="1"/><path d="M1 5h10M4 1.5h4"/>
  </svg>
);

// ── Render de miniatura ───────────────────────────────────────────────────────
// Renderiza num canvas PRÓPRIO e só então copia para o visível: evita o erro
// do pdf.js "Cannot use the same canvas during multiple render()" quando a
// mesma miniatura é redesenhada rápido (girar, reorganizar). Um token descarta
// resultados atrasados. Passa pela fila (2 por vez) e solta a página da
// memória do pdf.js ao terminar — ver lib/pdfPages.js.
const thumbQueue = createRenderQueue(2);
function renderThumb(pdfjsDoc, pdfPageNum, canvas, rotation = 0) {
  const token = (canvas._thumbToken = (canvas._thumbToken ?? 0) + 1);
  return thumbQueue(async () => {
    // Na espera da fila a miniatura pode ter sido trocada ou saído da tela.
    if (canvas._thumbToken !== token || !canvas.isConnected) return;
    await drawThumb(pdfjsDoc, pdfPageNum, canvas, rotation, token);
  });
}

async function drawThumb(pdfjsDoc, pdfPageNum, canvas, rotation, token) {
  let page = null, off = null;
  try {
    page = await pdfjsDoc.getPage(pdfPageNum);
    // Escala pela largura REAL da moldura (o CSS estica o canvas a 100%):
    // nítido em qualquer zoom de miniatura, sem renderizar pixels à toa.
    const base = page.getViewport({ scale: 1, rotation });
    const boxW = canvas.parentElement?.clientWidth || 120;
    const vp  = page.getViewport({ scale: Math.min(1, boxW / base.width), rotation });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    off = document.createElement('canvas');
    off.width  = Math.round(vp.width  * dpr);
    off.height = Math.round(vp.height * dpr);
    const octx = off.getContext('2d');
    octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    octx.fillStyle = '#fff';
    octx.fillRect(0, 0, vp.width, vp.height);
    await page.render({ canvasContext: octx, viewport: vp }).promise;
    if (canvas._thumbToken !== token) return;   // já pediram outra versão
    canvas.width  = off.width;
    canvas.height = off.height;
    canvas.getContext('2d').drawImage(off, 0, 0);
  } catch { /* falha silenciosa */ }
  finally {
    if (off) off.width = off.height = 0;   // devolve a memória do canvas na hora
    releasePage(page);
  }
}

// ── Item arrastável ───────────────────────────────────────────────────────────
function SortableThumbnail({
  id, displayPos, pdfPage, rotation, isSelected, isCurPage, isGroupDragging,
  sortingEnabled, selectMode, showRotateBtn, showDeleteBtn,
  onThumbClick, onRotate, onDelete, setThumbRef, setCanvasRef,
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id, disabled: !sortingEnabled });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition: isDragging ? undefined : transition,
  };

  return (
    <div
      ref={el => { setNodeRef(el); setThumbRef?.(el); }}
      style={style}
      className={`ws-thumb${isCurPage ? ' active' : ''}${isSelected ? ' selected' : ''}${isDragging || isGroupDragging ? ' dragging' : ''}`}
      data-page={displayPos}
      onClick={e => { if (!selectMode) onThumbClick?.(displayPos, e); }}
      {...(sortingEnabled ? { ...attributes, ...listeners } : {})}
    >
      <div className="thumb-frame">
        <canvas ref={el => { if (el) setCanvasRef?.(el); }} />
        {showRotateBtn && (
          <button
            className="thumb-rot-btn"
            onClick={e => { e.stopPropagation(); onRotate?.(pdfPage, e); }}
            title={`Girar 90° (atual: ${rotation}°)`}
          >
            {IconRotate}
            {rotation !== 0 && <span className="thumb-rot-badge">{rotation}</span>}
          </button>
        )}
        {showDeleteBtn && (
          <button
            className="thumb-del-btn"
            onClick={e => { e.stopPropagation(); onDelete?.(pdfPage); }}
            title="Excluir esta página"
          >
            {IconTrash}
          </button>
        )}
      </div>
      <div className="ws-pg-num">{displayPos}</div>
    </div>
  );
}

// Elemento de aba (destino de páginas) sob o ponteiro, se houver.
function tabTargetAt(x, y) {
  const el = document.elementFromPoint(x, y);
  return el?.closest?.('[data-doc-id], [data-doc-new]') ?? null;
}

const pointerOf = ({ activatorEvent, delta }) => ({
  x: (activatorEvent?.clientX ?? 0) + (delta?.x ?? 0),
  y: (activatorEvent?.clientY ?? 0) + (delta?.y ?? 0),
});

// ── Painel de miniaturas ──────────────────────────────────────────────────────
export default function ThumbnailPanel({
  pdfjsDoc, imageSrc, totalPages, curPage, onPageSelect,
  pageRotations, onRotatePage, onRotatePages,
  pageOrder: pageOrderProp,
  onReorder, onDeletePages, onTransferPages,
  docTabs = [], busy = false,
  panelWidth = 300, onResizeStart,
}) {
  // Ordem padrão se não fornecida (compatibilidade com docs antigos)
  const pageOrder = pageOrderProp ?? Array.from({ length: totalPages || 0 }, (_, i) => i + 1);

  const [zoomLevel,     setZoomLevel]     = useState(3);
  const [selectMode,    setSelectMode]    = useState(false);
  const [selectedPages, setSelectedPages] = useState(new Set()); // posições de exibição
  const [marquee,       setMarquee]       = useState(null);
  const [dragInfo,      setDragInfo]      = useState(null);      // { positions, img }
  const [sendOpen,      setSendOpen]      = useState(false);

  const listRef          = useRef(null);
  const canvasRefs       = useRef({});      // pos → canvas DOM
  const thumbElemRefs    = useRef({});      // pos → div DOM (para marquee)
  const wheelAccum       = useRef(0);
  const wheelLock        = useRef(false);
  const dragRef          = useRef({ active: false, x0: 0, y0: 0 });
  const prevRotationsRef = useRef({});
  const pageRotationsRef = useRef(pageRotations);
  const pageOrderRef     = useRef(pageOrder);
  const selectedPagesRef = useRef(selectedPages);
  const anchorRef        = useRef(null);    // âncora do Shift+clique
  const shiftRef         = useRef(false);   // Shift pressionado durante o arrasto
  const dropElRef        = useRef(null);    // aba destacada durante o arrasto
  // renderedRef: Map<displayPos, {pdfPage, rotation}> — evita re-renders desnecessários
  const renderedRef      = useRef(new Map());

  const maxThumbs = pdfjsDoc ? Math.min(totalPages || 0, MAX_THUMBS) : 0;
  const otherTabs = docTabs.filter(t => !t.active);

  // Mantém refs sincronizados
  useEffect(() => { pageRotationsRef.current = pageRotations; }, [pageRotations]);
  useEffect(() => { pageOrderRef.current = pageOrder; }, [pageOrder]);
  useEffect(() => { selectedPagesRef.current = selectedPages; }, [selectedPages]);

  // Nº de páginas mudou (excluir/mover/receber) → posições antigas não valem mais.
  const [seenTotal, setSeenTotal] = useState(totalPages);
  if (seenTotal !== totalPages) {
    setSeenTotal(totalPages);
    setSelectedPages(new Set());
    setSendOpen(false);
  }

  // ── Render lazy via IntersectionObserver ─────────────────────────────────
  useEffect(() => {
    if (!pdfjsDoc) return;
    renderedRef.current.clear();
    prevRotationsRef.current = { ...(pageRotations ?? {}) };

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const pos     = parseInt(entry.target.dataset.page);
          const pdfPage = pageOrderRef.current?.[pos - 1] ?? pos;
          const rot     = pageRotationsRef.current?.[pdfPage] ?? 0;
          const cached  = renderedRef.current.get(pos);
          if (cached?.pdfPage === pdfPage && cached?.rotation === rot) continue;
          const canvas  = canvasRefs.current[pos];
          if (!canvas) continue;
          renderedRef.current.set(pos, { pdfPage, rotation: rot });
          renderThumb(pdfjsDoc, pdfPage, canvas, rot);
        }
      },
      { root: listRef.current, rootMargin: '200px 0px' }
    );

    for (const el of Object.values(thumbElemRefs.current)) {
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [pdfjsDoc, maxThumbs]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Re-render quando rotações mudam ──────────────────────────────────────
  useEffect(() => {
    if (!pdfjsDoc) return;
    const prev = prevRotationsRef.current;
    const curr = pageRotations ?? {};
    const allKeys = new Set([...Object.keys(prev), ...Object.keys(curr)]);
    const changedPdfPages = [];
    for (const k of allKeys) {
      if ((prev[k] ?? 0) !== (curr[k] ?? 0)) changedPdfPages.push(parseInt(k));
    }
    prevRotationsRef.current = { ...curr };

    const order = pageOrderRef.current ?? [];
    for (const pdfPage of changedPdfPages) {
      const rot = curr[pdfPage] ?? 0;
      order.forEach((pp, idx) => {
        if (pp !== pdfPage) return;
        const pos = idx + 1;
        if (!renderedRef.current.has(pos) || !canvasRefs.current[pos]) return;
        renderedRef.current.set(pos, { pdfPage, rotation: rot });
        renderThumb(pdfjsDoc, pdfPage, canvasRefs.current[pos], rot);
      });
    }
  }, [pageRotations, pdfjsDoc, maxThumbs]);

  // ── Re-render posições cujo conteúdo mudou após reordenação ─────────────
  useEffect(() => {
    if (!pdfjsDoc) return;
    renderedRef.current.forEach((cached, pos) => {
      const newPdfPage = pageOrder[pos - 1] ?? pos;
      if (cached.pdfPage === newPdfPage) return;
      const rot = (pageRotations ?? {})[newPdfPage] ?? 0;
      if (!canvasRefs.current[pos]) return;
      renderedRef.current.set(pos, { pdfPage: newPdfPage, rotation: rot });
      renderThumb(pdfjsDoc, newPdfPage, canvasRefs.current[pos], rot);
    });
  }, [pageOrder, pdfjsDoc]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Scroll para página ativa ─────────────────────────────────────────────
  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-page="${curPage}"]`);
    if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [curPage]);

  // ── Roda do mouse → trocar página ───────────────────────────────────────
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const onWheel = e => {
      e.preventDefault();
      if (wheelLock.current) return;
      wheelAccum.current += e.deltaY;
      if (Math.abs(wheelAccum.current) < 40) return;
      const dir = wheelAccum.current > 0 ? 1 : -1;
      wheelAccum.current = 0;
      const next = curPage + dir;
      if (next >= 1 && next <= totalPages) {
        onPageSelect(next);
        wheelLock.current = true;
        setTimeout(() => { wheelLock.current = false; }, 90);
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [curPage, totalPages, onPageSelect]);

  // ── Marquee de seleção (só ativo no modo seleção) ───────────────────────
  useEffect(() => {
    const onMove = e => {
      if (!dragRef.current.active) return;
      const { x0, y0 } = dragRef.current;
      const x1 = x0, y1 = y0, x2 = e.clientX, y2 = e.clientY;
      setMarquee({ x1, y1, x2, y2 });
      const mx = [Math.min(x1, x2), Math.max(x1, x2)];
      const my = [Math.min(y1, y2), Math.max(y1, y2)];
      const sel = new Set();
      for (const [posStr, el] of Object.entries(thumbElemRefs.current)) {
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (r.left < mx[1] && r.right > mx[0] && r.top < my[1] && r.bottom > my[0]) {
          sel.add(parseInt(posStr));
        }
      }
      setSelectedPages(sel);
    };
    const onUp = () => {
      if (!dragRef.current.active) return;
      dragRef.current.active = false;
      setMarquee(null);
      const sel = selectedPagesRef.current;
      if (sel.size > 0) {
        log(`[PDFall Seleção] ${sel.size} página(s): posições ${[...sel].sort((a, b) => a - b).join(', ')}`);
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup',   onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup',   onUp);
    };
  }, []);

  // ── Seleção ──────────────────────────────────────────────────────────────
  const sortedSel   = [...selectedPages].sort((a, b) => a - b);
  const selPdfPages = sortedSel.map(pos => pageOrder[pos - 1] ?? pos);

  const clearSelection = useCallback(() => {
    setSelectedPages(new Set());
    setSendOpen(false);
  }, []);

  // Clique: simples = vai para a página (e limpa a seleção); Ctrl/⌘ = alterna;
  // Shift = intervalo a partir da última âncora.
  const handleThumbClick = (pos, e) => {
    if (e.ctrlKey || e.metaKey) {
      setSelectedPages(prev => {
        const n = new Set(prev);
        if (n.size === 0 && curPage && curPage !== pos) n.add(curPage);
        if (n.has(pos)) n.delete(pos); else n.add(pos);
        return n;
      });
      anchorRef.current = pos;
    } else if (e.shiftKey) {
      const a = anchorRef.current ?? curPage ?? pos;
      const [lo, hi] = a < pos ? [a, pos] : [pos, a];
      setSelectedPages(new Set(Array.from({ length: hi - lo + 1 }, (_, i) => lo + i)));
    } else {
      if (selectedPages.size) clearSelection();
      anchorRef.current = pos;
    }
    onPageSelect?.(pos);
  };

  // ── Handlers ─────────────────────────────────────────────────────────────
  const handlePanelMouseDown = e => {
    if (e.button !== 0 || e.target.closest('button')) return;
    if (!selectMode) return;
    e.preventDefault();
    dragRef.current = { active: true, x0: e.clientX, y0: e.clientY };
    setSelectedPages(new Set());
    setMarquee({ x1: e.clientX, y1: e.clientY, x2: e.clientX, y2: e.clientY });
  };

  const toggleSelectMode = () => {
    setSelectMode(prev => {
      if (prev) {
        dragRef.current.active = false;
        setMarquee(null);
        setSelectedPages(new Set());
      }
      return !prev;
    });
  };

  const handleRotate = (pdfPage, e) => {
    e.stopPropagation();
    const current = pageRotations?.[pdfPage] ?? 0;
    const next    = (current + 90) % 360;
    log(`[PDFall Girar] Pág PDF ${pdfPage}: ${current}° → ${next}°`);
    onRotatePage?.(pdfPage, next);
  };

  const handleRotateSelected = () => {
    onRotatePages?.(selPdfPages, 90);
  };

  const handleDeleteOne = (pdfPage) => {
    if (!onDeletePages) return;
    if ((totalPages ?? 0) <= 1) { window.alert('O documento precisa ter ao menos uma página.'); return; }
    if (window.confirm('Excluir esta página do documento?')) onDeletePages([pdfPage]);
  };

  const handleDeleteSelected = () => {
    if (!onDeletePages || !selPdfPages.length) return;
    if (selPdfPages.length >= (totalPages ?? 0)) { window.alert('Não é possível excluir todas as páginas.'); return; }
    if (window.confirm(`Excluir ${selPdfPages.length} página(s) do documento?`)) {
      onDeletePages(selPdfPages);
      setSelectMode(false);
      clearSelection();
    }
  };

  const handleExtract = () => {
    if (!onTransferPages || !selPdfPages.length) return;
    onTransferPages({ pdfPages: selPdfPages, toId: null, move: false });
    clearSelection();
  };

  const handleSend = (toId, move) => {
    if (!onTransferPages || !selPdfPages.length) return;
    onTransferPages({ pdfPages: selPdfPages, toId, move });
    setSelectMode(false);
    clearSelection();
  };

  // Teclado: Esc limpa a seleção; Delete exclui as selecionadas.
  const deleteSelRef = useRef(handleDeleteSelected);
  useEffect(() => { deleteSelRef.current = handleDeleteSelected; });
  useEffect(() => {
    const onKey = e => {
      if (e.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      if (!selectedPagesRef.current.size) return;
      if (e.key === 'Escape') clearSelection();
      else if (e.key === 'Delete') deleteSelRef.current?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [clearSelection]);

  // ── Dnd-kit ───────────────────────────────────────────────────────────────
  const sensors = useSensors(
    useSensor(NoButtonPointerSensor, { activationConstraint: { distance: 8 } })
  );

  // Shift durante o arrasto = MOVER (sem Shift = copiar) ao soltar numa aba.
  useEffect(() => {
    if (!dragInfo) return;
    const onKey = e => { shiftRef.current = e.shiftKey; };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKey); };
  }, [dragInfo]);

  const highlightDrop = el => {
    if (dropElRef.current === el) return;
    dropElRef.current?.classList.remove('page-drop-target');
    dropElRef.current = el;
    el?.classList.add('page-drop-target');
  };

  const isSelfTab = el => !!el?.dataset?.docId && !!docTabs.find(t => t.id === el.dataset.docId)?.active;

  const handleDragStart = ({ active, activatorEvent }) => {
    const pos = pageOrder.indexOf(active.id) + 1;
    const group = selectedPages.has(pos) && selectedPages.size > 1
      ? [...selectedPages].sort((a, b) => a - b)
      : [pos];
    if (!selectedPages.has(pos) && selectedPages.size) clearSelection();
    let img = null;
    try { img = canvasRefs.current[pos]?.toDataURL('image/png') ?? null; } catch { /* */ }
    shiftRef.current = !!activatorEvent?.shiftKey;
    setDragInfo({ positions: group, img });
  };

  const handleDragMove = ev => {
    if (!onTransferPages) return;
    const { x, y } = pointerOf(ev);
    const el = tabTargetAt(x, y);
    highlightDrop(el && !isSelfTab(el) ? el : null);
  };

  const finishDrag = () => { highlightDrop(null); setDragInfo(null); };

  const handleDragEnd = ev => {
    const { active, over } = ev;
    const info = dragInfo;
    finishDrag();
    if (!info) return;
    const positions = info.positions;
    const pdfPages  = positions.map(p => pageOrder[p - 1] ?? p);

    // Soltou sobre uma ABA? Copia (Shift = move) para ela — "+" = aba nova.
    if (onTransferPages) {
      const { x, y } = pointerOf(ev);
      const tabEl = tabTargetAt(x, y);
      if (tabEl && !isSelfTab(tabEl)) {
        const toId = tabEl.dataset.docId ?? null;
        onTransferPages({ pdfPages, toId, move: !!toId && shiftRef.current });
        clearSelection();
        return;
      }
    }

    if (!over || active.id === over.id) return;
    const overPos = pageOrder.indexOf(over.id) + 1;
    if (positions.length === 1) {
      const newOrder = arrayMove([...pageOrder], positions[0] - 1, overPos - 1);
      log(`[PDFall Reordenar] pos ${positions[0]} → ${overPos} | Ordem: [${newOrder.join(', ')}]`);
      onReorder?.(newOrder);
      return;
    }
    // Grupo: tira as selecionadas e reinsere juntas antes/depois do alvo.
    if (positions.includes(overPos)) return;
    const moving    = new Set(pdfPages);
    const rest      = pageOrder.filter(p => !moving.has(p));
    const activePos = pageOrder.indexOf(active.id) + 1;
    let ins = rest.indexOf(over.id);
    if (overPos > activePos) ins += 1;
    const newOrder = [...rest.slice(0, ins), ...pdfPages, ...rest.slice(ins)];
    onReorder?.(newOrder);
    setSelectedPages(new Set(pdfPages.map((_, i) => ins + i + 1)));
  };

  const cols = computeCols(panelWidth, zoomLevel);

  // ── Render ────────────────────────────────────────────────────────────────
  const sortingEnabled = !selectMode && !!pdfjsDoc && !busy;
  const dragCount   = dragInfo?.positions.length ?? 0;
  const draggingSet = dragCount > 1 ? new Set(dragInfo.positions) : null;
  const hasSel      = selectedPages.size > 0;

  return (
    <div className={`pages-panel${busy ? ' is-busy' : ''}`} style={{ width: panelWidth + 'px' }}>
      {onResizeStart && (
        <div className="thumb-resize-handle" onMouseDown={onResizeStart} />
      )}

      <div className="pages-panel-header">
        <span>Páginas</span>
        {pdfjsDoc && (
          <button
            className={`thumb-select-toggle${selectMode ? ' active' : ''}`}
            onClick={toggleSelectMode}
            title={selectMode ? 'Desativar modo seleção' : 'Selecionar páginas arrastando um retângulo (ou use Ctrl/Shift + clique)'}
          >
            {IconSelect}
            Selecionar
          </button>
        )}
      </div>

      {marquee && (
        <div className="thumb-marquee" style={{
          position: 'fixed',
          left:   Math.min(marquee.x1, marquee.x2),
          top:    Math.min(marquee.y1, marquee.y2),
          width:  Math.abs(marquee.x2 - marquee.x1),
          height: Math.abs(marquee.y2 - marquee.y1),
          pointerEvents: 'none',
          zIndex: 200,
        }} />
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={handleDragStart}
        onDragMove={handleDragMove}
        onDragEnd={handleDragEnd}
        onDragCancel={finishDrag}
      >
        <div
          className={`pages-panel-scroll${selectMode ? ' select-mode' : ''}`}
          ref={listRef}
          style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}
          onMouseDown={handlePanelMouseDown}
        >
          {/* Miniatura de imagem (não-PDF) */}
          {!pdfjsDoc && imageSrc && (
            <div
              className="ws-thumb active"
              data-page={1}
              onClick={() => onPageSelect(1)}
            >
              <div className="thumb-frame">
                <img src={imageSrc} alt="pré-visualização"
                  style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} />
              </div>
              <div className="ws-pg-num">1</div>
            </div>
          )}

          <SortableContext items={pageOrder.slice(0, maxThumbs)} strategy={rectSortingStrategy}>
            {Array.from({ length: maxThumbs }, (_, i) => i + 1).map(pos => {
              const pdfPage = pageOrder[pos - 1] ?? pos;
              const rot     = pageRotations?.[pdfPage] ?? 0;
              return (
                <SortableThumbnail
                  key={pdfPage}
                  id={pdfPage}
                  displayPos={pos}
                  pdfPage={pdfPage}
                  rotation={rot}
                  isSelected={selectedPages.has(pos)}
                  isCurPage={pos === curPage}
                  isGroupDragging={!!draggingSet?.has(pos)}
                  sortingEnabled={sortingEnabled}
                  selectMode={selectMode}
                  showRotateBtn={!!pdfjsDoc}
                  showDeleteBtn={!!pdfjsDoc && !!onDeletePages}
                  onThumbClick={handleThumbClick}
                  onRotate={handleRotate}
                  onDelete={handleDeleteOne}
                  setThumbRef={el => { thumbElemRefs.current[pos] = el; }}
                  setCanvasRef={el => { canvasRefs.current[pos] = el; }}
                />
              );
            })}
          </SortableContext>

          {totalPages > maxThumbs && (
            <div style={{ fontSize: '10.5px', color: 'var(--muted)', textAlign: 'center', padding: '6px 4px', gridColumn: '1/-1' }}>
              + {totalPages - maxThumbs} páginas
            </div>
          )}
        </div>

        <DragOverlay dropAnimation={null} className="thumb-drag-layer" style={{ pointerEvents: 'none' }}>
          {dragInfo ? (
            <div className="thumb-drag-overlay">
              <div className="thumb-drag-stack">
                {dragInfo.img ? <img src={dragInfo.img} alt="" /> : <div className="thumb-drag-blank" />}
                {dragCount > 1 && <span className="thumb-drag-count">{dragCount}</span>}
              </div>
              {onTransferPages && (
                <span className="thumb-drag-hint">Solte numa aba: copiar · Shift = mover · “+” = aba nova</span>
              )}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {hasSel && (
        <div className="pages-sel-bar">
          <div className="pages-sel-head">
            <strong>{selectedPages.size} selecionada{selectedPages.size > 1 ? 's' : ''}</strong>
            <button className="pages-sel-clear" onClick={clearSelection} title="Limpar seleção (Esc)">×</button>
          </div>
          <div className="pages-sel-actions">
            <button className="thumb-rotate-sel-btn" onClick={handleRotateSelected} title="Girar 90°">
              {IconRotate} Girar
            </button>
            {onTransferPages && (
              <button className="thumb-rotate-sel-btn" onClick={handleExtract} title="Criar uma aba nova só com estas páginas">
                {IconExtract} Extrair
              </button>
            )}
            {onTransferPages && (
              <div className="pages-send-wrap">
                <button className={`thumb-rotate-sel-btn${sendOpen ? ' active' : ''}`} onClick={() => setSendOpen(o => !o)}
                  title="Copiar ou mover para outra aba">
                  {IconSend} Enviar ▾
                </button>
                {sendOpen && (
                  <div className="pages-send-menu" role="menu">
                    {otherTabs.length === 0 && (
                      <div className="pages-send-empty">Nenhuma outra aba aberta.</div>
                    )}
                    {otherTabs.map(t => (
                      <div key={t.id} className="pages-send-row">
                        <span className="pages-send-name" title={t.name}>{t.name}</span>
                        <button onClick={() => handleSend(t.id, false)}>Copiar</button>
                        <button onClick={() => handleSend(t.id, true)}>Mover</button>
                      </div>
                    ))}
                    <div className="pages-send-row">
                      <span className="pages-send-name">Aba nova</span>
                      <button onClick={() => handleSend(null, false)}>Copiar</button>
                    </div>
                  </div>
                )}
              </div>
            )}
            {onDeletePages && (
              <button className="thumb-delete-sel-btn" onClick={handleDeleteSelected} title="Excluir páginas selecionadas (Delete)">
                {IconTrash} Excluir
              </button>
            )}
          </div>
        </div>
      )}

      <div className="pages-panel-footer">
        <span className="zoom-icon small" title="Miniaturas menores">
          <svg viewBox="0 0 24 24" fill="currentColor" style={{ width: 11, height: 11 }}>
            <path d="M3 20h18L13 8l-4 6-2-3z" />
          </svg>
        </span>
        <input type="range" id="thumb-zoom" min="1" max="4" step="1"
          value={zoomLevel} onChange={e => setZoomLevel(parseInt(e.target.value))} />
        <span className="zoom-icon large" title="Miniaturas maiores">
          <svg viewBox="0 0 24 24" fill="currentColor" style={{ width: 16, height: 16 }}>
            <path d="M3 20h18L13 8l-4 6-2-3z" />
          </svg>
        </span>
      </div>
    </div>
  );
}
