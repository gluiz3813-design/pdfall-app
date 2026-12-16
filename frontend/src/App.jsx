/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
import { useState, useCallback, useEffect, useRef, Suspense } from 'react';
import Icon from './components/Icon.jsx';
import DropZone from './components/DropZone.jsx';
import ConfirmedModal from './components/ConfirmedModal.jsx';
import SetPasswordModal from './components/SetPasswordModal.jsx';
import TourOverlay from './components/TourOverlay.jsx';
import BrandLoader from './components/BrandLoader.jsx';
import DownloadDock from './components/DownloadDock.jsx';

const TOUR_STEPS = [
  {
    selector: null,
    title: 'Bem-vindo às Ferramentas',
    body: 'Aqui ficam as ferramentas completas de pré-impressão: imposição, booklet, step & repeat, sangria automática, redimensionar e mais. Tudo roda no seu navegador — seus arquivos não saem do seu computador.',
  },
  {
    selector: '[data-tour="drop"]',
    title: 'Comece por um arquivo',
    body: 'Solte um PDF ou imagem aqui (ou clique para escolher). Assim que abrir, as ferramentas aparecem para você impor, sangrar e marcar o arquivo.',
  },
  {
    selector: '[data-tour="automacoes"]',
    title: 'Automações de um clique',
    body: 'Monte fluxos prontos (ex.: sangria + imposição + marcas) e aplique com um clique — sem precisar refazer os ajustes toda vez.',
  },
  {
    selector: '[data-tour="mode"]',
    title: 'Troque de modo quando quiser',
    body: 'Volte para “Um clique” para automações rápidas, ou fique em “Ferramentas” para o controle total. Você escolhe a qualquer momento.',
  },
  {
    selector: '[data-tour="bug"]',
    title: 'Achou algo errado?',
    body: 'Use este botão para reportar um problema (pode anexar um print). Chega direto para a gente e ajuda a melhorar o PDFall.',
  },
];
import { lazyWithReload } from './utils/lazyWithReload.js';
// Code-splitting: o Workspace (todos os painéis, dnd-kit, autoBleed, worker de
// resize) e os modais on-demand só são baixados quando realmente usados — fora
// do bundle inicial, deixando a landing page (DropZone) bem mais leve.
// lazyWithReload: se um deploy novo trocar os hashes, recarrega em vez de quebrar.
const DownloadModal      = lazyWithReload(() => import('./components/DownloadModal.jsx'));
const Workspace          = lazyWithReload(() => import('./components/Workspace.jsx'));
const AuthModal          = lazyWithReload(() => import('./components/AuthModal.jsx'));
const AutomationsManager = lazyWithReload(() => import('./components/AutomationsManager.jsx'));
const BugReportModal     = lazyWithReload(() => import('./components/BugReportModal.jsx'));
const BugReportsAdmin    = lazyWithReload(() => import('./components/BugReportsAdmin.jsx'));
import { useAuth } from './lib/AuthContext.jsx';
import { initBoxesFromDetection, sangriaFromBoxes, PT_PER_MM } from './utils/geometry.js';
import './App.css';
import './theme-dayall.css';
// Pipeline de arquivo sob demanda (fora do bundle inicial da landing).
let _fp = null;
const fp = () => (_fp ??= Promise.all([import('./utils/fileProcessing.js'), import('./lib/pdfLibs.js').then(m => m.ensurePdfLibs())]).then(([m]) => m));
const PresetManager = lazyWithReload(() => import('./components/PresetManager.jsx'));
const SpecModal      = lazyWithReload(() => import('./components/SpecModal.jsx'));
const MultiFileModal = lazyWithReload(() => import('./components/MultiFileModal.jsx'));
const LegalModal     = lazyWithReload(() => import('./components/LegalModal.jsx'));


function getInitialTheme() {
  try {
    const stored = localStorage.getItem('pdfall-theme');
    if (stored === 'light' || stored === 'dark') return stored;
  } catch { /* */ }
  return 'dark';   // escuro é a cara da Dayall; o claro fica no botão do topo
}

let _nextDocId = 0;
const newDocId = () => `doc-${++_nextDocId}`;

// ── DocTabBar ─────────────────────────────────────────────────────────────────
const IconDownload = (
  <svg width="13" height="13" viewBox="0 0 13 13" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6.5 1v8M3.5 6l3 3 3-3M1 11h11"/>
  </svg>
);

function DocTabBar({ docs, activeDocId, onActivate, onClose, onOpenNew, onDownload, downloading }) {
  const hasDoc = docs.length > 0;
  return (
    <div className="doc-tab-bar">
      {docs.map(doc => (
        <button
          key={doc.id}
          className={`doc-tab${activeDocId === doc.id ? ' active' : ''}${doc.wsState.pageOpsBusy ? ' busy' : ''}`}
          data-doc-id={doc.id}
          onClick={() => onActivate(doc.id)}
          title={doc.wsState.fileName}
        >
          <span className="doc-tab-name">{doc.wsState.fileName ?? 'Sem título'}</span>
          <span
            className="doc-tab-close"
            role="button"
            tabIndex={-1}
            onClick={e => { e.stopPropagation(); onClose(doc.id); }}
            title="Fechar"
          >×</span>
        </button>
      ))}
      <div className="doc-tab-actions">
        {hasDoc && (
          <button
            className="doc-tab-download"
            data-tour="download"
            onClick={onDownload}
            disabled={downloading}
            title="Baixar PDF"
          >
            {IconDownload}
            <span>{downloading ? 'Aguarde…' : 'Baixar PDF'}</span>
          </button>
        )}
        <button className="doc-tab-add" data-doc-new="1" onClick={onOpenNew} title="Abrir arquivo · solte páginas aqui para criar uma aba nova">
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <path d="M6 1v10M1 6h10"/>
          </svg>
        </button>
      </div>
    </div>
  );
}

// ── App ───────────────────────────────────────────────────────────────────────
export default function App() {
  const [docs,         setDocs]         = useState([]);
  const [activeDocId,  setActiveDocId]  = useState(null);
  const [pendingFile,  setPendingFile]  = useState(null);  // single file → SpecModal
  const [pendingFiles, setPendingFiles] = useState(null);  // multi-file → MultiFileModal
  const [loading,      setLoading]      = useState(false);
  const [loadingMsg,   setLoadingMsg]   = useState('');
  const [error,        setError]        = useState(null);
  const [theme,        setTheme]        = useState(getInitialTheme);
  const [showAuth,     setShowAuth]     = useState(false);
  const [showAutomations, setShowAutomations] = useState(false);
  const [showBugReport, setShowBugReport] = useState(false);
  const [showBugAdmin, setShowBugAdmin] = useState(false);
  const [legalDoc, setLegalDoc] = useState(null);  // 'privacidade' | 'termos' | null
  const [showTour, setShowTour] = useState(false);
  const [tourNonce, setTourNonce] = useState(0);  // ++ para refazer o tour do workspace
  // Volta da confirmação de e-mail → mostra a tela de boas-vindas. Detecta tanto
  // ?confirmed=1 (legado) quanto #...&type=signup (padrão que o Supabase anexa).
  const [justConfirmed, setJustConfirmed] = useState(() => {
    try {
      const q = new URLSearchParams(window.location.search);
      const h = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
      return q.get('confirmed') === '1' || h.get('type') === 'signup';
    } catch { return false; }
  });
  const { user, enabled: authEnabled, isDev, signOut, recovery, clearRecovery } = useAuth();

  // Folhear compartilhado: quando o dev entra, apaga em segundo plano os links
  // vencidos (7 dias) e seus arquivos — o armazenamento grátis não lota.
  useEffect(() => {
    if (!isDev) return;
    const t = setTimeout(() => {
      import('./lib/flipShare.js')
        .then(m => m.purgeExpiredShares())
        .then(n => { if (n) console.info(`[PDFall] Folhear: ${n} arquivo(s) vencido(s) apagado(s).`); })
        .catch(() => {});
    }, 8000);
    return () => clearTimeout(t);
  }, [isDev]);

  // Limpa o ?confirmed=1 da URL (sem recarregar) para não reaparecer ao atualizar.
  useEffect(() => {
    if (!justConfirmed) return;
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('confirmed');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    } catch { /* */ }
  }, [justConfirmed]);
  const [uiMode,       setUiMode]       = useState(() => {
    try { return localStorage.getItem('pdfall-uimode') === 'avancado' ? 'avancado' : 'rapido'; }
    catch { return 'rapido'; }
  });
  const [showPresets, setShowPresets] = useState(false);
  const toggleUiMode = () => setUiMode(m => {
    const next = m === 'rapido' ? 'avancado' : 'rapido';
    try { localStorage.setItem('pdfall-uimode', next); } catch { /* */ }
    return next;
  });

  const fileInputRef = useRef(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try { localStorage.setItem('pdfall-theme', theme); } catch { /* */ }
  }, [theme]);

  const toggleTheme = useCallback(() => setTheme(t => t === 'dark' ? 'light' : 'dark'), []);

  // ── Helpers ───────────────────────────────────────────────────────────────

  // Analisa bytes de PDF e constrói um objeto {id, wsState} pronto para adicionar a docs.
  // clean=true: etapa de RIP do UPLOAD (normaliza + recorta marcas embutidas).
  // clean=false: SAÍDA de ferramenta (imposição/repetir/booklet) — já é final; NÃO
  //   pode ser re-recortada, senão a detecção de marcas da folha imposta pode
  //   cortar a própria imposição ("some a edição"). Também evita um GS redundante.
  const buildDocFromBytes = useCallback(async (bytes, fileName, clean = true) => {
    const { analyzePDF, cleanPDFMarksAfterRip } = await fp();
    const result    = await analyzePDF(bytes, () => {});
    const cleaned   = clean ? await cleanPDFMarksAfterRip(result, () => {}) : result;
    const sangria   = sangriaFromBoxes(cleaned.boxes ?? { trim: { top: 0, bot: 0, left: 0, right: 0 }, bleed: { top: 0, bot: 0, left: 0, right: 0 } });
    const pageOrder = Array.from({ length: cleaned.pages ?? 1 }, (_, i) => i + 1);
    const wsState   = { ...cleaned, sangria, showAllBoxes: true, curPage: 1, cropPages: [], pageRotations: {}, pageOrder, fileName };
    return { id: newDocId(), wsState };
  }, []);

  // ── File loading: single file (+ button) ─────────────────────────────────
  const processFile = useCallback(async file => {
    setError(null);
    setLoading(true);
    setLoadingMsg('');
    try {
      const isImg = /^image\/(jpeg|png)$/.test(file.type) || /\.(jpe?g|png)$/i.test(file.name);
      const { analyzeImage, analyzePDF, cleanPDFMarksAfterRip } = await fp();
      const result   = isImg
        ? await analyzeImage(file, msg => setLoadingMsg(msg))
        : await analyzePDF(await file.arrayBuffer(), msg => setLoadingMsg(msg));
      const analyzed = isImg ? result : await cleanPDFMarksAfterRip(result, msg => setLoadingMsg(msg));
      setPendingFile({ analyzed, fileName: file.name });
    } catch (e) {
      console.error(e);
      const msg = e?.message || String(e);
      // Erro de proteção já é uma mensagem completa e clara — mostra sem o prefixo.
      setError(/protegido|bloqueado|danificado/i.test(msg) ? msg : 'Não foi possível ler este arquivo. ' + msg);
    } finally {
      setLoading(false);
    }
  }, []);

  // ── File loading: multiple files (DropZone) ───────────────────────────────
  const processFiles = useCallback(async (files, validationError) => {
    if (!files || files.length === 0) {
      if (validationError) setError(validationError);
      return;
    }
    if (validationError) setError(validationError); else setError(null);

    if (files.length === 1) {
      processFile(files[0]);
      return;
    }

    // 2+ files → process all, show MultiFileModal
    setLoading(true);
    setLoadingMsg(`Processando ${files.length} arquivo(s)…`);
    try {
      const { fileToItem } = await fp();
      const items = [];
      for (const file of files) {
        setLoadingMsg(`Lendo "${file.name}" (${items.length + 1} de ${files.length})…`);
        items.push(await fileToItem(file));
        // Devolve o controle ao navegador entre arquivos: a barra de progresso
        // pinta e a aba não "congela" em lotes grandes.
        await new Promise(r => setTimeout(r, 0));
      }
      setPendingFiles(items);
    } catch (e) {
      console.error('[PDFall] Erro ao processar arquivos:', e);
      setError('Erro ao processar arquivo: ' + (e?.message ?? e));
    } finally {
      setLoading(false);
      setLoadingMsg('');
    }
  }, [processFile]);

  const handleFileInputChange = useCallback(e => {
    const file = e.target.files[0];
    if (file) processFile(file);
    e.target.value = '';
  }, [processFile]);

  // ── SpecModal (arquivo único) ─────────────────────────────────────────────
  const handleModalConfirm = useCallback(({ trimW, trimH, bleed }) => {
    if (!pendingFile) return;
    const { analyzed, fileName } = pendingFile;

    const cx = analyzed.trimRect.x + analyzed.trimRect.w / 2;
    const cy = analyzed.trimRect.y + analyzed.trimRect.h / 2;
    const wPt = trimW * PT_PER_MM, hPt = trimH * PT_PER_MM;
    const newTrimRect = { x: cx - wPt / 2, y: cy - hPt / 2, w: wPt, h: hPt };
    // Sangria não mexida no modal → mantém a medida POR LADO lida do arquivo;
    // valor digitado novo vale para os 4 lados.
    const keepSides   = Math.abs(bleed - (analyzed.bleed ?? 0)) < 0.01;
    const baseState   = { ...analyzed, trim: { w: trimW, h: trimH }, trimRect: newTrimRect, bleed,
      detectedBleed: keepSides ? analyzed.detectedBleed : null };
    const boxes       = initBoxesFromDetection(baseState);
    const sangria     = sangriaFromBoxes(boxes);
    const pageOrder   = Array.from({ length: baseState.pages ?? 1 }, (_, i) => i + 1);
    const wsState     = { ...baseState, boxes, sangria, activeBox: 'trim', showAllBoxes: true, curPage: 1, cropPages: [], pageRotations: {}, pageOrder, fileName };
    const docId       = newDocId();
    setDocs(prev => [...prev, { id: docId, wsState }]);
    setActiveDocId(docId);
    setPendingFile(null);
  }, [pendingFile]);

  const handleModalCancel = useCallback(() => {
    setPendingFile(null);
    setError(null);
  }, []);

  // ── MultiFileModal: abrir separadamente ──────────────────────────────────
  const handleOpenSeparately = useCallback(async items => {
    setPendingFiles(null);
    setLoading(true);
    try {
      const newDocs = [];
      for (const item of items) {
        setLoadingMsg(`Abrindo "${item.fileName}" (${newDocs.length + 1} de ${items.length})…`);
        newDocs.push(await buildDocFromBytes(item.pdfBytes, item.fileName));
        await new Promise(r => setTimeout(r, 0));
      }
      setDocs(prev => [...prev, ...newDocs]);
      if (newDocs.length > 0) setActiveDocId(newDocs[0].id);
    } catch (e) {
      console.error('[PDFall] Erro ao abrir separadamente:', e);
      setError('Erro ao abrir arquivos: ' + (e?.message ?? e));
    } finally {
      setLoading(false);
      setLoadingMsg('');
    }
  }, [buildDocFromBytes]);

  // ── MultiFileModal: combinar num só ──────────────────────────────────────
  const handleCombineMulti = useCallback(async items => {
    setPendingFiles(null);
    setLoading(true);
    setLoadingMsg('Combinando…');
    try {
      const { combineItems } = await fp();
      const bytes    = await combineItems(items);
      const baseName = items.map(it => it.fileName.replace(/\.[^.]+$/, '')).join('+').slice(0, 60);
      const doc      = await buildDocFromBytes(bytes, `${baseName}_combinado.pdf`);
      setDocs(prev => [...prev, doc]);
      setActiveDocId(doc.id);
    } catch (e) {
      console.error('[PDFall] Erro ao combinar:', e);
      setError('Erro ao combinar: ' + (e?.message ?? e));
    } finally {
      setLoading(false);
      setLoadingMsg('');
    }
  }, [buildDocFromBytes]);

  // ── Doc management ────────────────────────────────────────────────────────
  const handleDocClose = useCallback(id => {
    setDocs(prev => {
      const next = prev.filter(d => d.id !== id);
      setActiveDocId(cur => {
        if (cur !== id) return cur;
        if (next.length === 0) return null;
        const idx = prev.findIndex(d => d.id === id);
        return next[Math.min(idx, next.length - 1)].id;
      });
      return next;
    });
  }, []);

  const handleDocActivate = useCallback(id => setActiveDocId(id), []);

  const handleStateChange = useCallback((id, updates) => {
    setDocs(prev => prev.map(d => d.id === id ? { ...d, wsState: { ...d.wsState, ...updates } } : d));
  }, []);

  // ── New doc from tool output (imposição, N-Up, etc.) ─────────────────────
  const handleNewDoc = useCallback(async (bytes, fileName, extra = null) => {
    setLoading(true);
    setLoadingMsg('Abrindo resultado…');
    try {
      // clean=false: saída de ferramenta já é final — não re-RIPar (não recortar).
      const doc = await buildDocFromBytes(bytes, fileName, false);
      if (extra) doc.wsState = { ...doc.wsState, ...extra };   // ex.: ordem do livreto p/ o Folhear
      setDocs(prev => [...prev, doc]);
      setActiveDocId(doc.id);
    } catch (e) {
      console.error('[PDFall] Erro ao abrir resultado:', e);
    } finally {
      setLoading(false);
      setLoadingMsg('');
    }
  }, [buildDocFromBytes]);

  // ── Operações de página (organizar / excluir / extrair / mover entre abas) ──
  // Tudo é GRAVADO nos bytes do documento (composePdf) — assim imposição,
  // repetir, booklet etc. respeitam a ordem, os giros e as exclusões. As
  // operações são serializadas (uma de cada vez) e leem o estado mais recente.
  const docsRef = useRef(docs);
  useEffect(() => { docsRef.current = docs; }, [docs]);
  const opsChain = useRef(Promise.resolve());
  const [notice, setNotice] = useState(null);

  // Downloads em segundo plano (CMYK, curvas, achatar): a janela fecha na hora
  // e o andamento aparece no canto; o arquivo é salvo sozinho quando fica pronto.
  const [dlJobs, setDlJobs] = useState([]);
  const dlSeq = useRef(0);
  const patchJob = useCallback((id, patch) => setDlJobs(js => js.map(j => j.id === id ? { ...j, ...patch } : j)), []);
  const startDownloadJob = useCallback(opts => {
    const id = ++dlSeq.current;
    setDlJobs(js => [...js, { id, fileName: opts.fileName, state: 'running', status: 'Preparando…' }]);
    Promise.all([import('./utils/downloadJob.js'), import('./lib/pdfLibs.js').then(m => m.ensurePdfLibs())])
      .then(([m]) => m.runDownloadJob(opts, p => patchJob(id, p)))
      .then(() => {
        patchJob(id, { state: 'done' });
        setTimeout(() => setDlJobs(js => js.filter(j => j.id !== id)), 4000);
      })
      .catch(e => {
        console.error('[PDFall download]', e);
        patchJob(id, { state: 'error', error: e?.userFacing ? e.message : 'Erro ao processar: ' + (e?.message ?? String(e)) });
      });
  }, [patchJob]);
  // Avisa antes de fechar a aba com um download ainda em andamento.
  const dlRunning = dlJobs.some(j => j.state === 'running');
  useEffect(() => {
    if (!dlRunning) return;
    const h = e => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dlRunning]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  const setBusy = useCallback((ids, busy) => {
    setDocs(prev => prev.map(d => ids.includes(d.id) ? { ...d, wsState: { ...d.wsState, pageOpsBusy: busy } } : d));
  }, []);

  const runDocOp = useCallback((ids, fn) => {
    const job = opsChain.current.then(async () => {
      setBusy(ids, true);
      try { await fn(); }
      catch (e) {
        console.error('[PDFall Páginas] Erro:', e);
        setError('Não foi possível organizar as páginas: ' + (e?.message ?? String(e)));
      } finally { setBusy(ids, false); }
    });
    opsChain.current = job.catch(() => {});
    return job;
  }, [setBusy]);

  // Aplica ao documento os updates de bytes novos, liberando o renderizador antigo.
  const commitBytes = useCallback(async (id, bytes) => {
    const cur = docsRef.current.find(d => d.id === id);
    if (!cur) return;
    const { refreshDocState, disposeLater } = await fp();
    const updates = await refreshDocState(cur.wsState, bytes);
    setDocs(prev => prev.map(d => d.id === id ? { ...d, wsState: { ...d.wsState, ...updates } } : d));
    disposeLater(cur.wsState.pdfjsDoc);
  }, []);

  // Grava a ordem/giros que estão só na tela.
  const handleCommitPageOps = useCallback(id => runDocOp([id], async () => {
    const cur = docsRef.current.find(d => d.id === id);
    if (!cur?.wsState?.pdfBytes) return;
    const { composePdf, partsFromState } = await fp();
    try {
      const bytes = await composePdf(partsFromState(cur.wsState), { self: cur.wsState.pdfBytes });
      await commitBytes(id, bytes);
    } catch (e) {
      // Desfaz a organização só-na-tela: sem isso o Workspace tentaria gravar
      // de novo em loop. O documento volta à ordem real dos bytes.
      const n = cur.wsState.pages ?? 0;
      setDocs(prev => prev.map(d => d.id === id ? { ...d, wsState: { ...d.wsState,
        pageOrder: Array.from({ length: n }, (_, i) => i + 1), pageRotations: {} } } : d));
      throw e;
    }
  }), [runDocOp, commitBytes]);

  // Exclui páginas (números de página do PDF), preservando ordem e giros pendentes.
  const handleDeletePages = useCallback((id, pdfPages) => runDocOp([id], async () => {
    const cur = docsRef.current.find(d => d.id === id);
    if (!cur?.wsState?.pdfBytes) return;
    const { composePdf, partsFromState } = await fp();
    const del = new Set(pdfPages);
    const parts = partsFromState(cur.wsState).filter(p => !del.has(p.page));
    if (parts.length === 0) return;   // nunca apaga todas
    const bytes = await composePdf(parts, { self: cur.wsState.pdfBytes });
    await commitBytes(id, bytes);
  }), [runDocOp, commitBytes]);

  // Insere páginas em branco do tamanho da página de referência ("Leerseiten
  // einfügen" do QI). where: 'start' | 'end' | 'after' (depois da página
  // visível `afterPos`, 1-based na ordem da tela) | 'mult4' (completa o fim até
  // múltiplo de 4, para livreto).
  const handleInsertBlank = useCallback((id, { count = 1, where = 'end', afterPos = 1 }) => runDocOp([id], async () => {
    const cur = docsRef.current.find(d => d.id === id);
    if (!cur?.wsState?.pdfBytes) return;
    const { composePdf, partsFromState } = await fp();
    const parts = partsFromState(cur.wsState);
    const pos = where === 'start' ? 0 : where === 'after' ? Math.min(Math.max(1, afterPos), parts.length) : parts.length;
    const ref = parts[Math.max(0, pos - 1)] ?? parts[0];
    const media = cur.wsState.pageBoxes?.[ref.page - 1]?.media ?? cur.wsState.media;
    const quarter = (ref.rot ?? 0) % 180 !== 0;
    const w = (quarter ? media.h : media.w) * 72 / 25.4, h = (quarter ? media.w : media.h) * 72 / 25.4;
    const n = where === 'mult4' ? (4 - parts.length % 4) % 4 : Math.max(1, Math.min(500, count | 0));
    if (!n) { setNotice('O documento já tem um múltiplo de 4 páginas'); return; }
    parts.splice(pos, 0, ...Array.from({ length: n }, () => ({ blank: true, w, h })));
    const bytes = await composePdf(parts, { self: cur.wsState.pdfBytes });
    await commitBytes(id, bytes);
    setNotice(`${n} página${n > 1 ? 's' : ''} em branco inserida${n > 1 ? 's' : ''}`);
  }), [runDocOp, commitBytes]);

  // Copia/move páginas para outra aba (toId) ou para uma aba NOVA (toId null).
  const handleTransferPages = useCallback(({ fromId, pdfPages, toId = null, move = false }) => {
    const ids = toId ? [fromId, toId] : [fromId];
    return runDocOp(ids, async () => {
      const from = docsRef.current.find(d => d.id === fromId);
      if (!from?.wsState?.pdfBytes || !pdfPages?.length) return;
      const { composePdf, partsFromState } = await fp();
      const rots = from.wsState.pageRotations ?? {};
      const moved = pdfPages.map(page => ({ src: 'from', page, rot: rots[page] ?? 0 }));
      const n = moved.length, label = `${n} página${n > 1 ? 's' : ''}`;
      const baseName = (from.wsState.fileName ?? 'documento').replace(/\.pdf$/i, '');

      if (!toId) {
        const bytes = await composePdf(moved, { from: from.wsState.pdfBytes });
        const doc = await buildDocFromBytes(bytes, `${baseName} — págs extraídas.pdf`, false);
        setDocs(prev => [...prev, doc]);
        setActiveDocId(doc.id);
        setNotice(`${label} extraída${n > 1 ? 's' : ''} para uma aba nova`);
      } else {
        const to = docsRef.current.find(d => d.id === toId);
        if (!to?.wsState?.pdfBytes) return;
        const bytes = await composePdf(
          [...partsFromState(to.wsState, 'to'), ...moved],
          { to: to.wsState.pdfBytes, from: from.wsState.pdfBytes },
        );
        await commitBytes(toId, bytes);
        setNotice(`${label} ${move ? 'movida' : 'copiada'}${n > 1 ? 's' : ''} para “${to.wsState.fileName ?? 'outra aba'}”`);
      }

      if (move) {
        const fromNow = docsRef.current.find(d => d.id === fromId) ?? from;
        const gone = new Set(pdfPages);
        const rest = partsFromState(fromNow.wsState).filter(p => !gone.has(p.page));
        if (rest.length === 0) {
          handleDocClose(fromId);   // moveu tudo → a aba de origem some
        } else {
          await commitBytes(fromId, await composePdf(rest, { self: fromNow.wsState.pdfBytes }));
        }
      }
    });
  }, [runDocOp, commitBytes, buildDocFromBytes, handleDocClose]);

  // ── Download PDF ──────────────────────────────────────────────────────────
  const [downloading, setDownloading] = useState(false);
  const [downloadDoc, setDownloadDoc] = useState(null); // { bytes, fileName }

  const handleDownload = useCallback(async () => {
    const doc = docs.find(d => d.id === activeDocId);
    if (!doc?.wsState?.pdfBytes || downloading) return;
    try { await (await import('./lib/pdfLibs.js')).ensurePdfLibs(); } catch { /* tratado abaixo */ }
    if (!window.PDFLib) {
      setError('O leitor de PDF não carregou. Verifique a conexão e tente baixar de novo.');
      return;
    }
    setDownloading(true);
    setError(null);
    try {
      const { pdfBytes, pageRotations, pageOrder, fileName } = doc.wsState;
      const hasReorder = pageOrder?.some((pg, idx) => pg !== idx + 1);
      let bytes = pdfBytes;
      let effectiveRotations = pageRotations ?? {};
      const { reorderPages, applyRotationsToPDF } = await fp();
      if (hasReorder) {
        bytes = await reorderPages(pdfBytes, pageOrder);
        const remapped = {};
        pageOrder.forEach((origPage, idx) => {
          const rot = (pageRotations ?? {})[origPage];
          if (rot && rot !== 0) remapped[idx + 1] = rot;
        });
        effectiveRotations = remapped;
      }
      const hasRotations = Object.values(effectiveRotations).some(r => r && r !== 0);
      if (hasRotations) bytes = await applyRotationsToPDF(bytes, effectiveRotations);
      // Blindagem: nunca abrir o modal de download com um PDF vazio/destacado
      // (evita o "arquivo bugado" silencioso). Falha visível é melhor que corrupta.
      if (!bytes || bytes.byteLength === 0) {
        throw new Error('o PDF gerado ficou vazio — reabra o arquivo e tente de novo');
      }
      setDownloadDoc({ bytes, fileName: fileName ?? 'documento.pdf' });
    } catch (e) {
      console.error('[PDFall Download] Erro:', e);
      setError('Não foi possível preparar o download: ' + (e?.message ?? String(e)));
    } finally {
      setDownloading(false);
    }
  }, [docs, activeDocId, downloading]);

  // ── Visibility ────────────────────────────────────────────────────────────
  const activeDoc     = docs.find(d => d.id === activeDocId) ?? null;
  const showWorkspace = docs.length > 0;
  const showDropZone  = !showWorkspace && !loading && !pendingFile && !pendingFiles;

  // Regra de acesso: "Um clique" (rapido) é livre para todos; "Ferramentas"
  // (avancado) exige login. Se o auth não estiver ativo (sem Supabase), nada
  // trava. `effectiveUiMode` garante que um 'avancado' salvo no localStorage
  // não vaze para um visitante deslogado.
  const toolsLocked     = authEnabled && !user;
  const effectiveUiMode = toolsLocked ? 'rapido' : uiMode;

  // Mini-tour: mostra uma vez, quando um usuário logado entra em "Ferramentas".
  useEffect(() => {
    if (effectiveUiMode !== 'avancado' || !user) return;
    try {
      if (localStorage.getItem('pdfall-tour-tools')) return;
    } catch { return; }
    setShowTour(true);
  }, [effectiveUiMode, user]);

  const closeTour = () => {
    try { localStorage.setItem('pdfall-tour-tools', '1'); } catch { /* */ }
    setShowTour(false);
  };

  // Ícone "?" do cabeçalho: refaz o tour do contexto atual. Com um arquivo aberto,
  // pede ao Workspace o tour das ferramentas do modo atual; senão, o tour de intro.
  const handleHelp = () => {
    if (showWorkspace && activeDoc) setTourNonce(n => n + 1);
    else setShowTour(true);
  };

  return (
    <>
      {recovery && (
        <SetPasswordModal onDone={clearRecovery} />
      )}

      {justConfirmed && !recovery && (
        <ConfirmedModal email={user?.email} onStart={() => setJustConfirmed(false)} />
      )}

      <header className={showWorkspace ? undefined : 'is-landing'}>
        <div className="logo">
          <span className="logo-name">PDF<span>all</span></span>
          <span className="logo-sep" />
          <span className="logo-sub">Dayall</span>
        </div>
        <div className="cmyk"><i /><i /><i /><i /></div>
        <div className="header-right">
          <button
            className="auto-manage-btn"
            data-tour="automacoes"
            onClick={() => { if (toolsLocked) { setShowAuth(true); return; } setShowAutomations(true); }}
            title="Automações — criar, organizar e publicar (sem precisar abrir um arquivo)"
          >
            <svg width="13" height="13" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
              <path d="M10.5 2L4 10h5.5L8 17l8.5-9.5H11L13 2z"/>
            </svg>
            <span>Automações</span>
          </button>
          {isDev && (
            <button
              className="auto-manage-btn"
              onClick={() => setShowBugAdmin(true)}
              title="Relatos de bug enviados pelos usuários (admin)"
            >
              <Icon name="bug" size={14} />
              <span>Relatos</span>
            </button>
          )}
          {authEnabled && user && showWorkspace && (
            <button
              className="settings-btn bug-head-btn"
              data-tour="bug"
              onClick={() => setShowBugReport(true)}
              title="Reportar um problema"
              aria-label="Reportar um problema"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M8 6a4 4 0 0 1 8 0M4.5 11h15M12 9v10M6 13a6 6 0 0 0 12 0M4 8l2.5 1.5M20 8l-2.5 1.5M3.5 17l3-1M20.5 17l-3-1"/>
              </svg>
            </button>
          )}
          <button
            className="settings-btn"
            onClick={handleHelp}
            title="Rever o tour de ajuda"
          >?</button>
          <button
            className="settings-btn"
            onClick={() => setShowPresets(true)}
            title="Meus modelos — importar e exportar"
          ><Icon name="gear" size={16} /></button>
          <div className="mode-seg" role="group" aria-label="Modo de uso" data-tour="mode">
            <button
              className={`mode-seg-btn${effectiveUiMode === 'rapido' ? ' active' : ''}`}
              onClick={() => effectiveUiMode !== 'rapido' && toggleUiMode()}
              title="Automações com um clique — livre para todos"
            >Um clique</button>
            <button
              className={`mode-seg-btn${effectiveUiMode === 'avancado' ? ' active' : ''}`}
              onClick={() => {
                if (toolsLocked) { setShowAuth(true); return; }
                if (uiMode !== 'avancado') toggleUiMode();
              }}
              title={toolsLocked ? 'Entre para acessar as ferramentas' : 'Todas as ferramentas de pré-impressão'}
            >Ferramentas{toolsLocked && <span className="mode-seg-lock"><Icon name="lock" size={11} stroke={2} /></span>}</button>
          </div>
          <span className="header-meta">100% local</span>
          <button
            className="theme-toggle"
            onClick={toggleTheme}
            title={theme === 'dark' ? 'Mudar para tema claro' : 'Mudar para tema escuro'}
          >
            {theme === 'dark' ? <Icon name="sun" size={15} /> : <Icon name="moon" size={15} />}
          </button>
          {authEnabled && (user ? (
            <div className="acct-chip" title={user.email}>
              <span className="acct-email">{user.email?.split('@')[0]}</span>
              <button className="acct-logout" onClick={() => signOut()} title="Sair da conta">Sair</button>
            </div>
          ) : (
            <button className="acct-login-btn" onClick={() => setShowAuth(true)} title="Entrar ou criar conta">
              Entrar
            </button>
          ))}
        </div>
      </header>

      {showPresets && (
        <Suspense fallback={null}>
          <PresetManager onClose={() => setShowPresets(false)} />
        </Suspense>
      )}

      {showAuth && (
        <Suspense fallback={null}>
          <AuthModal onClose={() => setShowAuth(false)} />
        </Suspense>
      )}

      {showAutomations && (
        <Suspense fallback={null}>
          <AutomationsManager onClose={() => setShowAutomations(false)} />
        </Suspense>
      )}

      {showBugAdmin && isDev && (
        <Suspense fallback={null}>
          <BugReportsAdmin onClose={() => setShowBugAdmin(false)} />
        </Suspense>
      )}

      {showBugReport && (
        <Suspense fallback={null}>
          <BugReportModal
            onClose={() => setShowBugReport(false)}
            context={{
              tool: effectiveUiMode,
              fileName: activeDoc?.wsState?.fileName ?? null,
              docs: docs.length,
              url: (typeof location !== 'undefined' ? location.href : null),
            }}
          />
        </Suspense>
      )}

      {showWorkspace && error && (
        <div className="ws-error-toast" role="alert">
          <span>⚠ {error}</span>
          <button onClick={() => setError(null)} aria-label="Fechar" title="Fechar">×</button>
        </div>
      )}

      {showWorkspace && notice && (
        <div className="ws-notice-toast" role="status">✓ {notice}</div>
      )}

      {showWorkspace && (
        <DocTabBar
          docs={docs}
          activeDocId={activeDocId}
          onActivate={handleDocActivate}
          onClose={handleDocClose}
          onOpenNew={() => fileInputRef.current?.click()}
          onDownload={handleDownload}
          downloading={downloading}
        />
      )}

      {showDropZone && (
        <DropZone onFiles={processFiles} loading={loading} loadingMsg={loadingMsg} error={error} theme={theme}
          onFeedback={authEnabled && user ? () => setShowBugReport(true) : undefined}
          onLegal={setLegalDoc} />
      )}

      {loading && !showWorkspace && !pendingFiles && (
        <DropZone onFiles={processFiles} loading={true} loadingMsg={loadingMsg} error={null} theme={theme} />
      )}

      {loading && showWorkspace && (
        <div className="loading-overlay">
          <BrandLoader message={loadingMsg || 'Carregando…'} />
        </div>
      )}

      {pendingFile && !loading && (
<Suspense fallback={null}>
        <SpecModal
          open
          state={pendingFile.analyzed}
          fileName={pendingFile.fileName}
          onCancel={handleModalCancel}
          onConfirm={handleModalConfirm}
        />
</Suspense>
      )}

      {pendingFiles && !loading && (
<Suspense fallback={null}>
        <MultiFileModal
          items={pendingFiles}
          onOpenSeparately={handleOpenSeparately}
          onCombine={handleCombineMulti}
          onCancel={() => setPendingFiles(null)}
        />
</Suspense>
      )}

      {downloadDoc && (
        <Suspense fallback={null}>
          <DownloadModal
            bytes={downloadDoc.bytes}
            fileName={downloadDoc.fileName}
            onClose={() => setDownloadDoc(null)}
            onStartJob={startDownloadJob}
          />
        </Suspense>
      )}
      <DownloadDock jobs={dlJobs} onDismiss={id => setDlJobs(js => js.filter(j => j.id !== id))} />

      {showWorkspace && activeDoc && (
        <Suspense fallback={
          <div className="loading-overlay">
            <BrandLoader message="Carregando ferramentas…" />
          </div>
        }>
          <Workspace
            uiMode={effectiveUiMode}
            key={activeDocId}
            tourNonce={tourNonce}
            state={activeDoc.wsState}
            onStateChange={updates => handleStateChange(activeDocId, updates)}
            onNewDoc={handleNewDoc}
            docTabs={docs.map(d => ({ id: d.id, name: d.wsState.fileName ?? 'Sem título', active: d.id === activeDocId }))}
            onCommitPageOps={() => handleCommitPageOps(activeDocId)}
            onDeletePages={pages => handleDeletePages(activeDocId, pages)}
            onInsertBlank={opts => handleInsertBlank(activeDocId, opts)}
            onTransferPages={opts => handleTransferPages({ fromId: activeDocId, ...opts })}
            toolsLocked={toolsLocked}
            onRequireLogin={() => setShowAuth(true)}
            onSetMode={m => { setUiMode(m); try { localStorage.setItem('pdfall-uimode', m); } catch { /* */ } }}
          />
        </Suspense>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.jpg,.jpeg,.png"
        style={{ display: 'none' }}
        onChange={handleFileInputChange}
      />

      {authEnabled && user && !showWorkspace && (
        <button
          className="bug-fab"
          data-tour="bug"
          onClick={() => setShowBugReport(true)}
          title="Reportar um problema"
          aria-label="Reportar um problema"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M8 6a4 4 0 0 1 8 0M4.5 11h15M12 9v10M6 13a6 6 0 0 0 12 0M4 8l2.5 1.5M20 8l-2.5 1.5M3.5 17l3-1M20.5 17l-3-1"/>
          </svg>
          <span className="bug-fab-label">Reportar bug</span>
        </button>
      )}

      {legalDoc && <Suspense fallback={null}><LegalModal doc={legalDoc} onClose={() => setLegalDoc(null)} /></Suspense>}

      {showTour && <TourOverlay steps={TOUR_STEPS} onDone={closeTour} />}

      <footer className="app-footer">
        © 2026{' '}
        <a href="https://dayall.com.br" target="_blank" rel="noopener noreferrer">
          Dayall Company
        </a>
        {' '}· PDFall
        {' '}·{' '}
        <button className="footer-link" onClick={() => setLegalDoc('privacidade')}>Privacidade</button>
        {' '}·{' '}
        <button className="footer-link" onClick={() => setLegalDoc('termos')}>Termos</button>
      </footer>
    </>
  );
}
