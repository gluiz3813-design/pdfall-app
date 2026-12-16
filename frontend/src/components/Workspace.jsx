/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
import { useRef, useState, useCallback, useEffect, useMemo, Suspense } from 'react';
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, horizontalListSortingStrategy, useSortable, arrayMove } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import PreviewCanvas from './PreviewCanvas.jsx';
import ThumbnailPanel from './ThumbnailPanel.jsx';
import PanelArquivo from './panels/PanelArquivo.jsx';
import PanelCaixas from './panels/PanelCaixas.jsx';
import PanelCombinar from './panels/PanelCombinar.jsx';
import PanelNUp from './panels/PanelNUp.jsx';
import PanelImposicao from './panels/PanelImposicao.jsx';
import PanelStepRepeat from './panels/PanelStepRepeat.jsx';
import PanelBooklet from './panels/PanelBooklet.jsx';
import PanelCorte from './panels/PanelCorte.jsx';
import PanelModelos from './PanelModelos.jsx';
import PanelInicio from './panels/PanelInicio.jsx';
import TourOverlay from './TourOverlay.jsx';
import Icon from './Icon.jsx';
import { lazyWithReload } from '../utils/lazyWithReload.js';
import { isSupabaseConfigured } from '../lib/supabase.js';
import { bookletReaderPages, pairRectPts, packReaderPages } from '../lib/bookletReading.js';

// Visualizador "revista": só é baixado quando alguém clica em Folhear.
const FlipbookViewer = lazyWithReload(() => import('./FlipbookViewer.jsx'));
import { mm, syncLegacyFromBoxes, computeBleedFromSangria } from '../utils/geometry.js';
import { hasPendingPageOps } from '../utils/docOps.js';

// Descrição curta e objetiva de cada ferramenta, usada pelo mini-tour do workspace.
const TOOL_INFO = {
  inicio:     'Comece por aqui: o arquivo resumido e as tarefas mais comuns em um clique.',
  arquivo:    'Resumo do arquivo aberto: medidas, número de páginas e as cores/fontes detectadas. Confira aqui o que entrou.',
  crop:       'Defina o tamanho final (linha de corte) e a sangria. Dá para desenhar a área direto na pré-visualização.',
  imposicao:  'Distribui várias páginas numa folha maior, na ordem certa para imprimir, cortar e montar.',
  nup:        'Muda a arte para outro tamanho de folha com escala uniforme, preenchendo a sobra com a cor da borda.',
  steprepeat: 'Repete a mesma arte várias vezes na folha para aproveitar o máximo do papel (marcas e sangria opcionais).',
  booklet:    'Monta o miolo em cadernos (revista/livreto), já na imposição de páginas dobradas.',
  corte:      'Organiza a tiragem para cortar a pilha e já sair na ordem — inclusive frente e verso.',
  combinar:   'Combina vários PDFs num único arquivo, na ordem que você definir.',
  modelos:    'Suas automações salvas: aplique um fluxo pronto (sangria + imposição + marcas…) com um clique só.',
};


// ── SVG Icons ─────────────────────────────────────────────────────────────────
const IconFile    = (<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 1.5h6l3 3v8h-9z"/><path d="M8.5 1.5v3h3"/></svg>);
const IconBoxes   = (<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round"><rect x="1.5" y="1.5" width="11" height="11" rx="1"/><rect x="4" y="4" width="6" height="6"/></svg>);
const IconNUp     = (<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="2" width="10" height="10" rx="1"/><path d="M7 5v4M5 7h4"/></svg>);
const IconImp     = (<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="1" width="12" height="12" rx="1"/><line x1="7" y1="1" x2="7" y2="13"/><line x1="1" y1="7" x2="13" y2="7"/></svg>);
const IconSR      = (<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round"><rect x="1.5" y="1.5" width="4" height="4" rx=".5"/><rect x="8.5" y="1.5" width="4" height="4" rx=".5"/><rect x="1.5" y="8.5" width="4" height="4" rx=".5"/><rect x="8.5" y="8.5" width="4" height="4" rx=".5"/></svg>);
const IconBooklet = (<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round"><path d="M7 12.5V2"/><path d="M2 2h5v10.5H2a.5.5 0 0 1-.5-.5V2.5A.5.5 0 0 1 2 2z"/><path d="M12 2H7v10.5h5a.5.5 0 0 0 .5-.5V2.5A.5.5 0 0 0 12 2z"/></svg>);
const IconCut     = (<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round"><rect x="1.5" y="2" width="11" height="2.5" rx=".5"/><rect x="1.5" y="5.75" width="11" height="2.5" rx=".5"/><rect x="1.5" y="9.5" width="11" height="2.5" rx=".5"/></svg>);
const IconMerge   = (<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="2" width="5" height="6" rx=".75"/><rect x="8" y="2" width="5" height="6" rx=".75"/><path d="M3.5 8v2.5h7V8"/><path d="M7 10.5V13"/></svg>);
const IconModelos    = (<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round"><polygon points="7,1.5 8.8,5.2 13,5.7 10,8.6 10.7,12.8 7,10.8 3.3,12.8 4,8.6 1,5.7 5.2,5.2"/></svg>);
const IconGrip    = (<svg width="10" height="14" viewBox="0 0 10 14" fill="none"><circle cx="3" cy="3" r="1.3" fill="currentColor"/><circle cx="7" cy="3" r="1.3" fill="currentColor"/><circle cx="3" cy="7" r="1.3" fill="currentColor"/><circle cx="7" cy="7" r="1.3" fill="currentColor"/><circle cx="3" cy="11" r="1.3" fill="currentColor"/><circle cx="7" cy="11" r="1.3" fill="currentColor"/></svg>);

// Modo rápido: apenas as abas essenciais com rótulos leigos
const QUICK_TABS = {
  inicio:   'Início',
  arquivo:  'Arquivo',
  crop:     'Tamanho e sangria',
  combinar: 'Juntar arquivos',
  modelos:  'Um clique',
};

const IconHome = (<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round"><path d="M2 6.5L7 2l5 4.5V12H8.5V9h-3v3H2z"/></svg>);

const ALL_TABS = [
  { id: 'inicio',        label: 'Início',           icon: IconHome        },
  { id: 'arquivo',       label: 'Arquivo',          icon: IconFile        },
  { id: 'crop',          label: 'Caixas de página', icon: IconBoxes       },
  { id: 'imposicao',     label: 'Imposição',        icon: IconImp         },
  { id: 'nup',           label: 'Redimensionar',    icon: IconNUp         },
  { id: 'steprepeat',    label: 'Step & Repeat',    icon: IconSR          },
  { id: 'booklet',       label: 'Booklet',          icon: IconBooklet     },
  { id: 'corte',         label: 'Corte e empilha',  icon: IconCut         },
  { id: 'combinar',      label: 'Combinar',         icon: IconMerge       },
  { id: 'modelos',       label: 'Modelos',          icon: IconModelos     },
];

const DEFAULT_TAB_ORDER = ALL_TABS.map(t => t.id);

function loadTabOrder() {
  try {
    const raw = localStorage.getItem('pdfall-tab-order');
    if (!raw) return DEFAULT_TAB_ORDER;
    const saved = JSON.parse(raw);
    if (!Array.isArray(saved)) return DEFAULT_TAB_ORDER;
    const valid = saved.filter(id => ALL_TABS.some(t => t.id === id));
    const missing = DEFAULT_TAB_ORDER.filter(id => !valid.includes(id));
    return [...valid, ...missing];
  } catch { return DEFAULT_TAB_ORDER; }
}

function saveTabOrder(order) {
  try { localStorage.setItem('pdfall-tab-order', JSON.stringify(order)); } catch { /* */ }
}

// ── Sortable tab button (reorder mode) ───────────────────────────────────────
function SortableTab({ tab, isActive, onClick }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: tab.id });
  return (
    <button
      ref={setNodeRef}
      data-tour={`tab-${tab.id}`}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1 }}
      className={`tab-btn tab-btn-reorder${isActive ? ' active' : ''}`}
      onClick={onClick}
    >
      <span className="tab-drag-grip" {...attributes} {...listeners}>{IconGrip}</span>
      {tab.icon}{tab.label}
    </button>
  );
}

const ZOOM_STEPS = [null, 50, 75, 100, 125, 150, 200, 300, 400];
const zoomLabel  = z => z == null ? 'Ajustar' : `${z}%`;

const PANEL_MIN = 200, PANEL_MAX = 520, PANEL_DEFAULT = 258;
function getSavedPanelWidth() {
  try { const v = parseInt(localStorage.getItem('pdfall-panel-w')); return v >= PANEL_MIN && v <= PANEL_MAX ? v : PANEL_DEFAULT; }
  catch { return PANEL_DEFAULT; }
}

const THUMB_MIN = 140, THUMB_MAX = 500, THUMB_DEFAULT = 300;
function getSavedThumbWidth() {
  try { const v = parseInt(localStorage.getItem('pdfall-thumb-w')); return v >= THUMB_MIN && v <= THUMB_MAX ? v : THUMB_DEFAULT; }
  catch { return THUMB_DEFAULT; }
}

export default function Workspace({
  state, onStateChange, onNewDoc, uiMode = 'avancado', tourNonce = 0,
  docTabs = [], onCommitPageOps, onDeletePages, onTransferPages, onInsertBlank,
  toolsLocked = false, onRequireLogin, onSetMode,
}) {
  const simple = uiMode === 'rapido';
  const [tabOrder,    setTabOrder]    = useState(loadTabOrder);
  const [reorderMode, setReorderMode] = useState(false);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  const handleDragEnd = useCallback(({ active, over }) => {
    if (!over || active.id === over.id) return;
    setTabOrder(prev => {
      const oldIdx = prev.indexOf(active.id);
      const newIdx = prev.indexOf(over.id);
      const next = arrayMove(prev, oldIdx, newIdx);
      saveTabOrder(next);
      return next;
    });
  }, []);

  const orderedTabs = tabOrder
    .map(id => ALL_TABS.find(t => t.id === id))
    .filter(Boolean);

  const visibleTabs = simple
    ? [ALL_TABS[0], ...orderedTabs.filter(t => t.id !== 'inicio')]
        .filter(t => QUICK_TABS[t.id])
        .map(t => ({ ...t, label: QUICK_TABS[t.id] }))
    : orderedTabs.filter(t => t.id !== 'inicio');

  // ── Mini-tour das ferramentas (uma vez por modo; refeito pelo "?" do topo) ──
  const [tourSteps, setTourSteps] = useState(null);
  const tourKey = simple ? 'pdfall-tour-ws-rapido' : 'pdfall-tour-ws-avancado';

  const buildTourSteps = useCallback(() => {
    const steps = [{
      selector: null,
      title: simple ? 'Ferramentas essenciais' : 'Todas as ferramentas',
      body: simple
        ? 'Arquivo carregado! No modo “Um clique” você tem o essencial. Vou mostrar cada aba rapidinho.'
        : 'Arquivo carregado! Esta é a régua completa de pré-impressão. Vou mostrar o que cada ferramenta faz — leva uns segundos.',
    }];
    for (const t of visibleTabs) {
      if (!TOOL_INFO[t.id]) continue;
      steps.push({ selector: `[data-tour="tab-${t.id}"]`, title: t.label, body: TOOL_INFO[t.id], tab: t.id });
    }
    steps.push({
      selector: '[data-tour="download"]',
      title: 'Quando terminar, salve aqui',
      body: 'Baixe o PDF final já com tudo aplicado. Na hora de baixar você escolhe CMYK, converter fontes em curvas e achatar.',
    });
    return steps;
  }, [simple, visibleTabs]);

  // Dispara sozinho na 1ª vez em cada modo (só volta se limpar o cache do navegador).
  useEffect(() => {
    let seen = true;
    try { seen = !!localStorage.getItem(tourKey); } catch { seen = true; }
    if (seen) return;
    const id = setTimeout(() => setTourSteps(buildTourSteps()), 350);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tourKey]);

  // Pedido explícito pelo ícone "?" do cabeçalho — força, ignora o localStorage.
  useEffect(() => {
    if (!tourNonce) return;
    setTourSteps(buildTourSteps());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tourNonce]);

  const closeTour = useCallback(() => {
    try { localStorage.setItem(tourKey, '1'); } catch { /* */ }
    setTourSteps(null);
  }, [tourKey]);

  const [activeTabRaw,   setActiveTab]      = useState(simple ? 'inicio' : 'arquivo');
  // No modo rápido, aba exclusiva do avançado (ex.: corte) cai para 'arquivo'
  // por DERIVAÇÃO — sem setState em effect (evita render em cascata).
  const activeTab = simple
    ? (QUICK_TABS[activeTabRaw] ? activeTabRaw : 'inicio')
    : (activeTabRaw === 'inicio' ? 'arquivo' : activeTabRaw);
  const [drawActive,     setDrawActive]     = useState(false);
  const [showFlip,       setShowFlip]       = useState(false);
  // Alvo do desenho na prévia: 'trim' (aba Caixas) ou 'mask' (máscara, aba Arquivo).
  const [drawTarget,     setDrawTarget]     = useState('trim');
  const [maskRects,      setMaskRects]      = useState([]);   // em pontos PDF da página
  const drawTargetRef = useRef('trim');
  const maskRectsRef  = useRef([]);
  useEffect(() => { drawTargetRef.current = drawTarget; }, [drawTarget]);
  useEffect(() => { maskRectsRef.current = maskRects; }, [maskRects]);
  const [previewLabel,   setPreviewLabel]   = useState('Pré-visualização com guias');
  const [zoomIdx,        setZoomIdx]        = useState(0);

  const [panelWidth,     setPanelWidth]     = useState(getSavedPanelWidth);
  const [thumbPanelWidth, setThumbPanelWidth] = useState(getSavedThumbWidth);

  // ── Zoom ──────────────────────────────────────────────────────────────────
  const zoom    = ZOOM_STEPS[zoomIdx];
  const zoomIn  = useCallback(() => setZoomIdx(i => Math.min(i + 1, ZOOM_STEPS.length - 1)), []);
  const zoomOut = useCallback(() => setZoomIdx(i => Math.max(i - 1, 0)), []);
  const zoomFit = useCallback(() => setZoomIdx(0), []);
  const handleCtrlWheel = useCallback(dy => { if (dy > 0) zoomOut(); else zoomIn(); }, [zoomIn, zoomOut]);

  // ── Panel resize ──────────────────────────────────────────────────────────
  const panelWidthRef = useRef(panelWidth);
  useEffect(() => { panelWidthRef.current = panelWidth; }, [panelWidth]);

  const handlePanelResizeDown = useCallback(e => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX, startW = panelWidthRef.current;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    const onMove = ev => { const w = Math.max(PANEL_MIN, Math.min(PANEL_MAX, startW + ev.clientX - startX)); setPanelWidth(w); panelWidthRef.current = w; };
    const onUp = () => {
      document.body.style.cursor = ''; document.body.style.userSelect = '';
      try { localStorage.setItem('pdfall-panel-w', String(panelWidthRef.current)); } catch { /* */ }
      window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp);
  }, []);

  // ── Thumb panel resize (borda esquerda → arrastar esquerda = aumentar) ────
  const thumbPanelWidthRef = useRef(thumbPanelWidth);
  useEffect(() => { thumbPanelWidthRef.current = thumbPanelWidth; }, [thumbPanelWidth]);

  const handleThumbResizeDown = useCallback(e => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX, startW = thumbPanelWidthRef.current;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    const onMove = ev => {
      const w = Math.max(THUMB_MIN, Math.min(THUMB_MAX, startW + (startX - ev.clientX)));
      setThumbPanelWidth(w);
      thumbPanelWidthRef.current = w;
    };
    const onUp = () => {
      document.body.style.cursor = ''; document.body.style.userSelect = '';
      try { localStorage.setItem('pdfall-thumb-w', String(thumbPanelWidthRef.current)); } catch { /* */ }
      window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp);
  }, []);

  // ── Draw mode ─────────────────────────────────────────────────────────────
  const drawCanvasRef    = useRef(null);
  const mainViewRef      = useRef({ vp: null, cssW: 0, cssH: 0 });
  const drawModeRef      = useRef({ dragging: false, sx: 0, sy: 0, ex: 0, ey: 0 });
  const stateRef         = useRef(state);
  const onStateChangeRef = useRef(onStateChange);
  useEffect(() => { stateRef.current = state; },           [state]);
  useEffect(() => { onStateChangeRef.current = onStateChange; }, [onStateChange]);

  const getDrawPos = useCallback(e => {
    const dc = drawCanvasRef.current; if (!dc) return { x: 0, y: 0 };
    const rect = dc.getBoundingClientRect(), { cssW, cssH } = mainViewRef.current;
    return { x: Math.max(0, Math.min(cssW, e.clientX - rect.left)), y: Math.max(0, Math.min(cssH, e.clientY - rect.top)) };
  }, []);

  const redrawDrawCanvas = useCallback(() => {
    const dc = drawCanvasRef.current; if (!dc) return;
    const dm = drawModeRef.current, { cssW, cssH, vp } = mainViewRef.current;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const ctx = dc.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, cssW, cssH);
    const color = '#E5322D';
    if (drawTargetRef.current === 'mask') {
      // Máscaras já desenhadas: brancas com contorno vermelho (o contorno não vai para o arquivo).
      const box = r => {
        const [ax, ay] = vp.convertToViewportPoint(r.x, r.y), [bx, by] = vp.convertToViewportPoint(r.x + r.w, r.y + r.h);
        return [Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay)];
      };
      ctx.setLineDash([]); ctx.lineWidth = 1.5; ctx.strokeStyle = color; ctx.fillStyle = '#fff';
      if (vp) for (const r of maskRectsRef.current) { const [x, y, w, h] = box(r); ctx.fillRect(x, y, w, h); ctx.strokeRect(x + .75, y + .75, w - 1.5, h - 1.5); }
      if (dm.dragging) {
        const rx = Math.min(dm.sx, dm.ex), ry = Math.min(dm.sy, dm.ey);
        ctx.fillRect(rx, ry, Math.abs(dm.ex - dm.sx), Math.abs(dm.ey - dm.sy));
        ctx.strokeRect(rx + .75, ry + .75, Math.abs(dm.ex - dm.sx) - 1.5, Math.abs(dm.ey - dm.sy) - 1.5);
      }
      return;
    }
    if (!dm.dragging) return;
    const rx = Math.min(dm.sx, dm.ex), ry = Math.min(dm.sy, dm.ey);
    const rw = Math.abs(dm.ex - dm.sx), rh = Math.abs(dm.ey - dm.sy);
    ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(0, 0, cssW, cssH);
    ctx.clearRect(rx, ry, rw, rh);
    ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.setLineDash([]);
    ctx.strokeRect(rx + 0.75, ry + 0.75, rw - 1.5, rh - 1.5);
    if (vp && rw > 6 && rh > 6) {
      const [x1, y1] = vp.convertToPdfPoint(rx, ry), [x2, y2] = vp.convertToPdfPoint(rx + rw, ry + rh);
      const wMm = mm(Math.abs(x2 - x1)), hMm = mm(Math.abs(y2 - y1));
      const label = `${(Math.round(wMm*10)/10).toFixed(1).replace('.', ',')} × ${(Math.round(hMm*10)/10).toFixed(1).replace('.', ',')} mm`;
      ctx.font = "600 12px 'IBM Plex Mono', monospace"; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const lw = ctx.measureText(label).width + 16;
      if (rw > lw && rh > 26) {
        ctx.fillStyle = 'rgba(13,16,21,0.78)';
        ctx.beginPath(); ctx.roundRect(rx + rw/2 - lw/2, ry + rh/2 - 12, lw, 24, 4); ctx.fill();
        ctx.fillStyle = color; ctx.fillText(label, rx + rw/2, ry + rh/2);
      }
    }
  }, []);

  const applyDrawnRect = useCallback(() => {
    const { vp } = mainViewRef.current, dm = drawModeRef.current; if (!vp) return;
    const rx = Math.min(dm.sx, dm.ex), ry = Math.min(dm.sy, dm.ey);
    const rw = Math.abs(dm.ex - dm.sx), rh = Math.abs(dm.ey - dm.sy); if (rw < 5 || rh < 5) return;
    const [x1, y1] = vp.convertToPdfPoint(rx, ry), [x2, y2] = vp.convertToPdfPoint(rx + rw, ry + rh);
    const pdfX = Math.min(x1, x2), pdfY = Math.min(y1, y2), pdfW = Math.abs(x2 - x1), pdfH = Math.abs(y2 - y1);
    if (drawTargetRef.current === 'mask') {
      setMaskRects(list => [...list, { x: pdfX, y: pdfY, w: pdfW, h: pdfH }]);
      return;
    }
    const s = stateRef.current, M = s.mediaRect;
    const DEFAULT_SANGRIA = 3;
    const sangria = s.sangria ?? { top: DEFAULT_SANGRIA, bot: DEFAULT_SANGRIA, left: DEFAULT_SANGRIA, right: DEFAULT_SANGRIA };
    const newTrim = {
      left:  Math.max(0, mm(pdfX - M.x)),
      bot:   Math.max(0, mm(pdfY - M.y)),
      right: Math.max(0, mm(M.x + M.w - (pdfX + pdfW))),
      top:   Math.max(0, mm(M.y + M.h - (pdfY + pdfH))),
    };
    const newBleed = computeBleedFromSangria(newTrim, sangria);
    const nb = { trim: newTrim, bleed: newBleed };
    onStateChangeRef.current({ boxes: nb, boxesEdited: true, ...syncLegacyFromBoxes(nb, s.media, s.mediaRect) });
  }, []);

  useEffect(() => {
    if (!drawActive) return;
    const onMove = e => {
      const dm = drawModeRef.current; if (!dm.dragging) return;
      const dc = drawCanvasRef.current; if (!dc) return;
      const rect = dc.getBoundingClientRect(), { cssW, cssH } = mainViewRef.current;
      dm.ex = Math.max(0, Math.min(cssW, e.clientX - rect.left));
      dm.ey = Math.max(0, Math.min(cssH, e.clientY - rect.top));
      redrawDrawCanvas();
    };
    const onUp = () => {
      const dm = drawModeRef.current; if (!dm.dragging) return;
      dm.dragging = false; applyDrawnRect();
      const dc = drawCanvasRef.current; if (dc) dc.getContext('2d').clearRect(0, 0, dc.width, dc.height);
      if (drawTargetRef.current === 'mask') requestAnimationFrame(redrawDrawCanvas);
    };
    window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp);
    return () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
  }, [drawActive, redrawDrawCanvas, applyDrawnRect]);

  const handleViewportReady = useCallback((vp, scale, cssW, cssH) => {
    mainViewRef.current = { vp, scale, cssW, cssH };
    const dc = drawCanvasRef.current;
    if (dc) { const mc = document.getElementById('main-canvas'); if (mc) { dc.width = mc.width; dc.height = mc.height; dc.style.width = mc.style.width; dc.style.height = mc.style.height; } }
    if (drawTargetRef.current === 'mask') redrawDrawCanvas();
  }, [redrawDrawCanvas]);

  // Lista de máscaras mudou (nova, desfeita, limpa) → redesenha por cima da prévia.
  useEffect(() => { if (drawActive && drawTarget === 'mask') redrawDrawCanvas(); }, [maskRects, drawActive, drawTarget, redrawDrawCanvas]);

  const deactivateDraw = useCallback(() => {
    setDrawActive(false); setPreviewLabel('Pré-visualização com guias');
    const dc = drawCanvasRef.current;
    if (dc) { dc.classList.remove('active'); dc.getContext('2d').clearRect(0, 0, dc.width, dc.height); }
  }, []);

  const switchTab = useCallback(id => {
    if (drawActive && id !== (drawTarget === 'mask' ? 'arquivo' : 'crop')) deactivateDraw();
    setActiveTab(id);
    // Barra de abas rola no celular: traz a aba escolhida para a vista.
    requestAnimationFrame(() => document.querySelector(`[data-tour="tab-${id}"]`)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }));
  }, [drawActive, drawTarget, deactivateDraw]);

  const toggleDraw = useCallback(() => {
    if (drawActive && drawTarget === 'trim') { deactivateDraw(); return; }
    setDrawTarget('trim'); drawTargetRef.current = 'trim';
    setDrawActive(true); drawCanvasRef.current?.classList.add('active');
    setPreviewLabel('Modo desenho: arraste para definir o TrimBox');
  }, [drawActive, drawTarget, deactivateDraw]);

  const toggleMaskDraw = useCallback(() => {
    if (drawActive && drawTarget === 'mask') { deactivateDraw(); return; }
    setDrawTarget('mask'); drawTargetRef.current = 'mask';
    setDrawActive(true); drawCanvasRef.current?.classList.add('active');
    setPreviewLabel('Máscara: arraste sobre a página para cobrir uma área');
    requestAnimationFrame(redrawDrawCanvas);
  }, [drawActive, drawTarget, deactivateDraw, redrawDrawCanvas]);

  const maskProps = {
    maskActive: drawActive && drawTarget === 'mask',
    onMaskToggle: toggleMaskDraw,
    maskRects,
    onMaskUndo: () => setMaskRects(l => l.slice(0, -1)),
    onMaskClear: () => setMaskRects([]),
  };

  const handleDrawMouseDown = useCallback(e => {
    if (e.button !== 0) return;
    const p = getDrawPos(e);
    drawModeRef.current = { dragging: true, sx: p.x, sy: p.y, ex: p.x, ey: p.y };
  }, [getDrawPos]);

  const handleReorder = useCallback((newOrder) => {
    onStateChange({ pageOrder: newOrder });
  }, [onStateChange]);

  // Organização feita nas miniaturas (ordem/giro) é GRAVADA no PDF logo após
  // a última mudança — as ferramentas leem os bytes, então só assim respeitam
  // a ordem nova. Enquanto grava, o painel de ferramentas fica bloqueado.
  const pendingOps = hasPendingPageOps(state);
  const commitRef = useRef(onCommitPageOps);
  useEffect(() => { commitRef.current = onCommitPageOps; }, [onCommitPageOps]);
  useEffect(() => {
    if (!pendingOps || state.pageOpsBusy) return;
    const t = setTimeout(() => commitRef.current?.(), 450);
    return () => clearTimeout(t);
  }, [pendingOps, state.pageOrder, state.pageRotations, state.pageOpsBusy]);
  const pagesLocked = pendingOps || !!state.pageOpsBusy;

  const pageOrder = state.pageOrder ?? Array.from({ length: state.pages || 0 }, (_, i) => i + 1);
  const pdfPage   = pageOrder[state.curPage - 1] ?? state.curPage;
  const workspaceState = { ...state, activeTab, showAllBoxes: state.showAllBoxes !== false, pdfPage };

  // Livreto: folha deitada com duas páginas lado a lado. O Folhear pode mostrar
  // na ordem de leitura (ligado sozinho quando o arquivo veio da aba Booklet).
  const flipBooklet = useMemo(() => {
    const pages = bookletReaderPages({ sheets: state.pages, rect: pairRectPts(state), spreads: state.bookletSpreads ?? null });
    return pages && { pages, auto: !!state.bookletSpreads };
  }, [state.pages, state.mediaRect, state.boxes, state.bookletSpreads]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className="screen-work open">
      {/* ── Tab bar ──────────────────────────────────────────────────────── */}
      <div className={`tab-bar${reorderMode ? ' tab-bar-reordering' : ''}${simple ? ' tab-bar-quick' : ''}`}>
        {reorderMode ? (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={visibleTabs.map(t => t.id)} strategy={horizontalListSortingStrategy}>
              {visibleTabs.map(tab => (
                <SortableTab key={tab.id} tab={tab} isActive={activeTab === tab.id} onClick={() => switchTab(tab.id)} />
              ))}
            </SortableContext>
          </DndContext>
        ) : (
          visibleTabs.map(tab => (
            <button key={tab.id} data-tour={`tab-${tab.id}`} className={`tab-btn${activeTab === tab.id ? ' active' : ''}`} onClick={() => switchTab(tab.id)}>
              {tab.icon}{tab.label}
            </button>
          ))
        )}
        <button
          className={`tab-reorder-btn${reorderMode ? ' active' : ''}`}
          title={reorderMode ? 'Concluir reordenação' : 'Reordenar ferramentas'}
          onClick={() => setReorderMode(m => !m)}
        >
          {reorderMode ? '✓' : (
            <svg width="13" height="13" viewBox="0 0 13 13" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
              <path d="M2 3h9M2 6.5h9M2 10h9"/>
            </svg>
          )}
        </button>
      </div>

      <div className="work-body">
        {/* ── Left panel ───────────────────────────────────────────────── */}
        <div className={`work-panel${pagesLocked ? ' pages-locked' : ''}`} style={{ width: panelWidth }}>
          <div className="panel-resize-handle" onMouseDown={handlePanelResizeDown} />
          {pagesLocked && (
            <div className="pages-lock-overlay" role="status">
              <span className="nup-spin" /> Aplicando organização das páginas…
            </div>
          )}
          {activeTab === 'inicio'     && (
            <PanelInicio
              state={state}
              toolsLocked={toolsLocked}
              onPick={t => {
                if (t.tools && toolsLocked) { onRequireLogin?.(); return; }
                if (t.tools && simple) onSetMode?.('avancado');
                switchTab(t.id);
              }}
            />
          )}
          {activeTab === 'arquivo'    && <PanelArquivo state={state} onNewDoc={onNewDoc} onStateChange={onStateChange} onInsertBlank={onInsertBlank} {...maskProps} />}
          {activeTab === 'crop'       && <PanelCaixas state={state} onStateChange={onStateChange} onDrawToggle={toggleDraw} drawActive={drawActive && drawTarget === 'trim'} onNewDoc={onNewDoc} />}
          {activeTab === 'imposicao'  && <PanelImposicao state={state} onNewDoc={onNewDoc} simple={simple} />}
          {/* PanelNUp fica montado após primeira visita para preservar worker e estado de geração */}
          {state.pdfBytes && <div style={{ display: activeTab === 'nup' ? 'contents' : 'none' }}><PanelNUp state={state} onStateChange={onStateChange} onNewDoc={onNewDoc} /></div>}
          {activeTab === 'steprepeat' && <PanelStepRepeat state={state} onNewDoc={onNewDoc} simple={simple} />}
          {activeTab === 'booklet'    && <PanelBooklet state={state} onNewDoc={onNewDoc} simple={simple} />}
          {activeTab === 'corte'      && <PanelCorte state={state} onNewDoc={onNewDoc} />}
          {activeTab === 'combinar'    && <PanelCombinar onNewDoc={onNewDoc} />}
          {activeTab === 'modelos'    && <PanelModelos state={state} onNewDoc={onNewDoc} simple={simple} />}
        </div>

        {/* ── Preview area ─────────────────────────────────────────────── */}
        <div className="preview-area">
          <div className="preview-toolbar">
            <span className="preview-label-text">
              {['nup', 'imposicao', 'steprepeat', 'booklet', 'corte'].includes(activeTab) ? 'Arte original' : previewLabel}
            </span>
            <div className="zoom-controls">
              <button className="zoom-btn" onClick={zoomOut} disabled={zoomIdx <= 0}>−</button>
              <button className="zoom-level" onClick={zoomFit} title="Ajustar à tela">{zoomLabel(zoom)}</button>
              <button className="zoom-btn" onClick={zoomIn} disabled={zoomIdx >= ZOOM_STEPS.length - 1}>+</button>
            </div>
            <div className="pager">
              <button onClick={() => onStateChange({ curPage: state.curPage - 1 })} disabled={state.curPage <= 1}>‹</button>
              <span className="mono">{state.curPage} / {state.pages}</span>
              <button onClick={() => onStateChange({ curPage: state.curPage + 1 })} disabled={state.curPage >= state.pages}>›</button>
            </div>
            {state.pdfjsDoc && (
              <button type="button" className="flip-open-btn" onClick={() => setShowFlip(true)}
                title="Folhear o documento como uma revista">
                <Icon name="book" size={15} /><span>Folhear</span>
              </button>
            )}
          </div>

          <PreviewCanvas
            state={workspaceState}
            zoom={zoom}
            onViewportReady={handleViewportReady}
            drawCanvasRef={drawCanvasRef}
            drawCanvasHandlers={drawActive ? { onMouseDown: handleDrawMouseDown } : {}}
            onCtrlWheel={handleCtrlWheel}
          />
        </div>

        <ThumbnailPanel
          pdfjsDoc={state.pdfjsDoc}
          imageSrc={state.imageSrc}
          totalPages={state.pages}
          curPage={state.curPage}
          onPageSelect={pg => onStateChange({ curPage: pg })}
          pageRotations={state.pageRotations ?? {}}
          onRotatePage={(pg, rot) =>
            onStateChange({ pageRotations: { ...(state.pageRotations ?? {}), [pg]: rot } })
          }
          onRotatePages={(pages, delta) => {
            const nr = { ...(state.pageRotations ?? {}) };
            pages.forEach(pg => { nr[pg] = ((nr[pg] ?? 0) + delta) % 360; });
            onStateChange({ pageRotations: nr });
          }}
          pageOrder={pageOrder}
          onReorder={handleReorder}
          onDeletePages={onDeletePages}
          onTransferPages={onTransferPages}
          docTabs={docTabs}
          busy={!!state.pageOpsBusy}
          panelWidth={thumbPanelWidth}
          onResizeStart={handleThumbResizeDown}
        />
      </div>

      {showFlip && state.pdfjsDoc && (
        <Suspense fallback={null}>
          <FlipbookViewer
            pdfjsDoc={state.pdfjsDoc}
            pageOrder={pageOrder}
            pageRotations={state.pageRotations ?? {}}
            total={pageOrder?.length || state.pages}
            startPage={state.curPage}
            fileName={state.fileName}
            booklet={flipBooklet}
            onClose={() => setShowFlip(false)}
            onShare={isSupabaseConfigured ? async (onProgress, { bookletOn } = {}) => {
              const { createShare } = await import('../lib/flipShare.js');
              const identity = pageOrder.every((p, i) => p === i + 1);
              const rot = Object.fromEntries(Object.entries(state.pageRotations ?? {}).filter(([, r]) => r));
              return createShare({
                bytes: state.pdfBytes,
                name: state.fileName,
                pages: pageOrder.length || state.pages,
                view: bookletOn && flipBooklet
                  ? { booklet: packReaderPages(flipBooklet.pages) }
                  : identity && !Object.keys(rot).length ? null : { order: identity ? null : pageOrder, rotations: rot },
                onProgress,
              });
            } : undefined}
          />
        </Suspense>
      )}

      {tourSteps && (
        <TourOverlay
          steps={tourSteps}
          onStep={step => { if (step?.tab) switchTab(step.tab); }}
          onDone={closeTour}
        />
      )}
    </section>
  );
}
