/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// N-Up: redimensiona todas as páginas do PDF para um novo TrimBox.
// Três modos: stretch (esticar), letterbox (proporcional com borda), cover (cortar para preencher).

import { useState, useEffect, useRef, useCallback } from 'react';
import { genAsync } from '../../utils/genAsync.js';
import Icon from '../Icon.jsx';
import { flushSync } from 'react-dom';
import { artSizeMm, bleedOffsetsMm, visualOrientation } from '../../imposition/layout.js';
import { generateResizedPDF } from '../../imposition/pdfOutput.js';
import { detectContentBoxes } from '../../utils/detectContent.js';
import { generateBleedPDF } from '../../imposition/autoBleed.js';
import { effectivePageBoxes } from '../../utils/docOps.js';
import { computeScaledBleed } from '../../utils/bleedUtils.js';
import PdfResizeWorker from '../../workers/pdfResizeWorker.js?worker';

const fmt  = n => (Math.round(n * 10) / 10).toFixed(1).replace('.', ',');
const fmt3 = n => (Math.round(n * 1000) / 1000).toFixed(3);

// Regra Dayall: sobra branca de até 2 mm por lado no "Proporcional" é
// preenchida esticando (sem fio branco); acima disso pede confirmação.
const FILL_TOL_MM = 2;

const PRESETS = [
  { id: 'source', name: 'Manter',   w: null, h: null },
  { id: 'a3',    name: 'A3',        w: 297, h: 420 },
  { id: 'a4',    name: 'A4',        w: 210, h: 297 },
  { id: 'a5',    name: 'A5',        w: 148, h: 210 },
  { id: 'a6',    name: 'A6',        w: 105, h: 148 },
  { id: 'sra3',  name: 'SRA3',      w: 320, h: 450 },
  { id: '33x48', name: '33×48',     w: 330, h: 480 },
  { id: '47x66', name: '47×66',     w: 470, h: 660 },
  { id: 'custom', name: 'Personaliz.', w: null, h: null },
];

export default function PanelNUp({ state, onNewDoc }) {
  const workerRef   = useRef(null);
  const pendingRef  = useRef(null); // { resolve, reject } da geração em curso

  // Cria o worker uma vez e destrói ao desmontar
  useEffect(() => {
    workerRef.current = new PdfResizeWorker();
    workerRef.current.onmessage = ({ data }) => {
      // Progresso por página — atualiza o status para não parecer travado.
      if (data.type === 'progress') { setGenStatus(data.msg); return; }
      if (pendingRef.current) {
        const { resolve, reject } = pendingRef.current;
        pendingRef.current = null;
        if (data.success) resolve(data.bytes instanceof Uint8Array ? data.bytes : new Uint8Array(data.bytes));
        else reject(new Error(data.error ?? 'Worker: erro desconhecido'));
      }
    };
    workerRef.current.onerror = (e) => {
      if (pendingRef.current) {
        const { reject } = pendingRef.current;
        pendingRef.current = null;
        reject(new Error('Worker: ' + (e?.message ?? 'erro desconhecido')));
      }
    };
    return () => { workerRef.current?.terminate(); workerRef.current = null; };
  }, []);

  const [targetId,      setTargetId]      = useState('a4');
  // Orientação do destino: 'auto' (manter a do arquivo), 'portrait' ou 'landscape'.
  const [orientation,   setOrientation]   = useState('auto');
  const [customW,       setCustomW]       = useState('210');
  const [customH,       setCustomH]       = useState('297');
  const [scaleMode,     setScaleMode]     = useState('letterbox');
  const [borderColor,   setBorderColor]   = useState('#ffffff');
  const [eyedropActive, setEyedropActive] = useState(false);
  const [generating,       setGenerating]       = useState(false);
  const [genStatus,        setGenStatus]        = useState('');
  const [genError,         setGenError]         = useState('');
  const [preserveBleed,    setPreserveBleed]    = useState(true);
  const [addBleedEnabled,  setAddBleedEnabled]  = useState(false);
  const [addBleedMM,       setAddBleedMM]       = useState(3);
  const [cropMarks,        setCropMarks]        = useState(false);
  const [fillAsk,          setFillAsk]          = useState(null);   // { gap } quando a sobra passa de 2 mm

  // Tamanhos das páginas — derivado do pageBoxes do analyzer (instantâneo; antes
  // recarregava o PDF inteiro no pdf-lib, pesado em arquivos grandes). Tamanhos
  // MISTOS não bloqueiam mais: o redimensionamento já usa a geometria de CADA
  // página (geomFor + pageBoxes, no worker e no fallback).
  const uniformity = (() => {
    if (!state.pdfBytes) return null;
    const pb = state.pageBoxes ?? [];
    const pageCount = state.pages ?? (pb.length || 1);
    const ref = pb[0]?.media ?? state.media ?? { w: 0, h: 0 };
    const EPS = 0.5;
    const distinct = [];
    for (const p of pb) {
      const m = p?.media; if (!m) continue;
      if (!distinct.some(d => Math.abs(d.w - m.w) < EPS && Math.abs(d.h - m.h) < EPS)) distinct.push(m);
    }
    return { uniform: distinct.length <= 1, pageCount, pageW: ref.w, pageH: ref.h, sizeCount: Math.max(1, distinct.length) };
  })();
  const checking = false;

  // Eyedropper — fallback via canvas quando EyeDropper API não disponível
  useEffect(() => {
    if (!eyedropActive) return;
    const canvas = document.getElementById('main-canvas');
    if (!canvas) { setEyedropActive(false); return; }
    const handler = e => {
      e.stopPropagation();
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const dpr  = window.devicePixelRatio || 1;
      const x    = Math.round((e.clientX - rect.left) * dpr);
      const y    = Math.round((e.clientY - rect.top)  * dpr);
      const [r, g, b] = canvas.getContext('2d').getImageData(x, y, 1, 1).data;
      setBorderColor('#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join(''));
      setEyedropActive(false);
    };
    document.addEventListener('click', handler, true);
    return () => document.removeEventListener('click', handler, true);
  }, [eyedropActive]);

  // Cursor crosshair global quando eyedrop ativo
  useEffect(() => {
    document.documentElement.classList.toggle('nup-eyedrop-cursor', eyedropActive);
    return () => document.documentElement.classList.remove('nup-eyedrop-cursor');
  }, [eyedropActive]);

  const handleEyedrop = useCallback(async () => {
    if (window.EyeDropper) {
      try { setBorderColor((await new window.EyeDropper().open()).sRGBHex); } catch { /* cancelado */ }
      return;
    }
    setEyedropActive(true);
  }, []);

  // ── Derivações (antes do preview useEffect) ───────────────────────────────
  const preset    = PRESETS.find(p => p.id === targetId);
  const isCustom  = targetId === 'custom';
  const isSource  = targetId === 'source';
  const { artW, artH } = artSizeMm(state);
  // Orientação visual do arquivo (dimensões CRUAS + /Rotate). Com 'auto', o
  // destino segue a orientação do arquivo — assim uma única automação atende
  // artes retrato e paisagem.
  const fileLandscape = visualOrientation(artW, artH, state.rotation ?? 0) === 'landscape';
  const landscape = orientation === 'auto' ? fileLandscape : orientation === 'landscape';
  const baseW    = isCustom ? (parseFloat(customW) || 0) : (preset?.w ?? 210);
  const baseH    = isCustom ? (parseFloat(customH) || 0) : (preset?.h ?? 297);
  const presetW  = landscape ? Math.max(baseW, baseH) : Math.min(baseW, baseH);
  const presetH  = landscape ? Math.min(baseW, baseH) : Math.max(baseW, baseH);
  // "Manter": usa as dimensões da arte de origem (escala 1×)
  const targetW  = isSource ? artW : presetW;
  const targetH  = isSource ? artH : presetH;
  const bld      = bleedOffsetsMm(state);
  const hasArt   = artW > 0.5 && artH > 0.5;
  const hasDest  = targetW > 0.5 && targetH > 0.5;
  const hasBleed = bld.left + bld.right + bld.top + bld.bot > 0.05;

  // ── Escala ────────────────────────────────────────────────────────────────
  let sx = 1, sy = 1, sc = 1;
  if (hasArt && hasDest) {
    if (scaleMode === 'stretch') {
      sx = targetW / artW;
      sy = targetH / artH;
    } else { // letterbox e "sem borda": proporcional (fit) — nunca distorce
      sc = Math.min(targetW / artW, targetH / artH);
      sx = sc; sy = sc;
    }
  }

  const effectivePreserveBleed = preserveBleed && !addBleedEnabled;
  const outBleed = (hasArt && hasDest)
    ? computeScaledBleed(scaleMode, artW, artH, targetW, targetH, bld, effectivePreserveBleed)
    : { left: 0, right: 0, top: 0, bot: 0 };
  const hasOutBleed = outBleed.left + outBleed.right + outBleed.top + outBleed.bot > 0.01;

  const artAspect   = artH > 0 ? artW / artH : 0;
  const tgtAspect   = targetH > 0 ? targetW / targetH : 0;
  const aspectMismatch = hasArt && hasDest && Math.abs(artAspect - tgtAspect) > 0.02;

  const canGenerate = !!state.pdfBytes && !generating && hasArt && hasDest;
  // "Manter" + tamanhos mistos: cada página fica no próprio tamanho.
  const keepSize = isSource && uniformity && !uniformity.uniform;

  // ── Geração ───────────────────────────────────────────────────────────────
  // Maior sobra branca (mm por lado) que o "Proporcional" deixaria, por página.
  const maxLetterboxGap = () => {
    if (scaleMode !== 'letterbox' || isSource) return 0;
    const pbs = effectivePageBoxes(state);
    const list = pbs.length ? pbs : [{ media: state.media, boxes: state.boxes }];
    let max = 0;
    for (const pb of list) {
      if (!pb?.media || !pb?.boxes) continue;
      const t = pb.boxes.trim;
      const aw = pb.media.w - t.left - t.right, ah = pb.media.h - t.top - t.bot;
      if (aw <= 0 || ah <= 0) continue;
      let tw = targetW, th = targetH;
      if (orientation === 'auto') {
        const mn = Math.min(targetW, targetH), mx = Math.max(targetW, targetH);
        [tw, th] = aw > ah ? [mx, mn] : [mn, mx];
      }
      const sc = Math.min(tw / aw, th / ah);
      max = Math.max(max, (tw - aw * sc) / 2, (th - ah * sc) / 2);
    }
    return max;
  };

  // choice: undefined (1º clique) | 'keep' (manter borda) | 'cover' (preencher cortando)
  const handleGenerate = async (choice) => {
    if (!canGenerate) return;
    if (typeof choice !== 'string') {
      const gap = maxLetterboxGap();
      if (gap > FILL_TOL_MM) { setFillAsk({ gap }); return; }
    }
    setFillAsk(null);
    const fillLarge = choice === 'cover' ? 'cover' : null;

    // flushSync força o React a pintar o spinner IMEDIATAMENTE, antes de qualquer trabalho
    flushSync(() => {
      setGenError('');
      setGenStatus('Preparando…');
      setGenerating(true);
    });

    try {
      const t = state.boxes.trim;
      const b = state.boxes.bleed;
      const wsForWorker = {
        media:     { w: state.media.w,     h: state.media.h },
        mediaRect: { x: state.mediaRect.x, y: state.mediaRect.y },
        boxes: {
          trim:  { left: t.left,  right: t.right,  top: t.top,  bot: t.bot  },
          bleed: { left: b.left,  right: b.right,  top: b.top,  bot: b.bot  },
        },
        // Caixas de CADA página — sem isso o worker aplicava a geometria da
        // página 0 em todas e quebrava documentos de tamanhos mistos.
        pageBoxes: effectivePageBoxes(state).map(pb => ({
          media:     { w: pb.media.w, h: pb.media.h },
          mediaRect: { x: pb.mediaRect.x, y: pb.mediaRect.y, w: pb.mediaRect.w, h: pb.mediaRect.h },
          boxes: {
            trim:  { ...pb.boxes.trim  },
            bleed: { ...pb.boxes.bleed },
          },
        })),
      };

      const bleedVal = addBleedEnabled ? (parseFloat(addBleedMM) || 3) : 0;

      // "Proporcional sem borda": detecta o CONTEÚDO (remove a margem branca) e
      // escala mantendo a PROPORÇÃO para caber no formato — a página de saída fica
      // do tamanho do conteúdo (ex.: A4 → 297×167mm), sem borda e SEM distorcer.
      // 'cover' legado cai aqui também.
      const cutWhite     = scaleMode === 'trimwhite' || scaleMode === 'cover';
      const effScaleType = cutWhite ? 'letterbox' : scaleMode;
      const noBorder     = cutWhite;
      let contentBoxes = null;
      if (cutWhite) {
        flushSync(() => setGenStatus('Detectando conteúdo…'));
        let doc = state.pdfjsDoc;
        if (!doc && window.pdfjsLib) {
          try {
            const raw = state.pdfBytes instanceof Uint8Array ? state.pdfBytes : new Uint8Array(state.pdfBytes);
            doc = await window.pdfjsLib.getDocument({ data: raw.slice(0) }).promise;
          } catch (e) { console.warn('[PDFall N-Up] sem pdf.js para detectar conteúdo:', e?.message ?? e); }
        }
        if (doc) contentBoxes = await detectContentBoxes(doc);
      }

      flushSync(() => setGenStatus('Redimensionando…'));

      let bytes;
      const worker = workerRef.current;

      if (worker) {
        try {
          // state.pdfBytes pode ser Uint8Array (saídas internas) OU ArrayBuffer
          // (arquivo aberto via file.arrayBuffer()). Normaliza antes de acessar
          // .buffer — em ArrayBuffer, .buffer é undefined e quebraria o worker.
          const raw = state.pdfBytes instanceof Uint8Array
            ? state.pdfBytes
            : new Uint8Array(state.pdfBytes);
          const srcBuffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
          bytes = await new Promise((resolve, reject) => {
            // Timeout: evita spinner eterno se o worker travar (OOM em arquivos grandes)
            const timeout = setTimeout(() => {
              if (pendingRef.current) {
                pendingRef.current = null;
                reject(new Error('Worker demorou demais — usando processamento principal'));
              }
            }, 90_000);
            pendingRef.current = {
              resolve: v => { clearTimeout(timeout); resolve(v); },
              reject:  e => { clearTimeout(timeout); reject(e); },
            };
            worker.postMessage(
              { id: 1, type: 'resize', srcBuffer,
                wsState: wsForWorker, targetW_mm: targetW, targetH_mm: targetH,
                scaleType: effScaleType,
                opts: { borderColor, preserveBleed: effectivePreserveBleed, outputBleedMM: 0, addBleedMM: 0,
                        autoOrient: orientation === 'auto' && !isSource, contentBoxes, noBorder, keepSize, fillTolMM: FILL_TOL_MM, fillLarge } },
              [srcBuffer]
            );
          });
        } catch (workerErr) {
          console.warn('[PDFall N-Up] Worker falhou, usando fallback:', workerErr?.message ?? workerErr);
          // Fallback pesado: pode normalizar via Ghostscript (baixa ~16 MB na 1ª
          // vez) — avisa o usuário que é uma conversão mais demorada.
          flushSync(() => setGenStatus('Convertendo (arquivo complexo, pode levar 1–2 min)…'));
          await new Promise(r => setTimeout(r, 30));
          bytes = await generateResizedPDF(
            state.pdfBytes, { ...state, pageBoxes: effectivePageBoxes(state) }, targetW, targetH, effScaleType,
            { borderColor, preserveBleed: effectivePreserveBleed, outputBleedMM: 0, autoOrient: orientation === 'auto' && !isSource, contentBoxes, noBorder, keepSize, fillTolMM: FILL_TOL_MM, fillLarge }
          );
        }
      } else {
        await new Promise(r => setTimeout(r, 30));
        bytes = await generateResizedPDF(
          state.pdfBytes, { ...state, pageBoxes: effectivePageBoxes(state) }, targetW, targetH, effScaleType,
          { borderColor, preserveBleed: effectivePreserveBleed, outputBleedMM: 0, autoOrient: orientation === 'auto' && !isSource, contentBoxes, noBorder, keepSize, fillTolMM: FILL_TOL_MM, fillLarge }
        );
      }

      // Sangria raster rápida: pdfjs (GPU) + JPEG — sem diferença de cor (tudo pdfjs)
      if (bleedVal > 0) {
        flushSync(() => setGenStatus('Adicionando sangria…'));
        // pdfjs recebe uma CÓPIA (pode destacar o buffer); `bytes` original fica
        // intacto para o embed vetorial dentro de generateBleedVectorPDF.
        const pdfjsDoc = await window.pdfjsLib.getDocument({ data: bytes.slice(0) }).promise;
        // generateBleedPDF: espelho VETORIAL da arte (preserva CMYK, sem emenda
        // RGB/CMYK nem costura raster). Cai para raster internamente se necessário.
        bytes = await generateBleedPDF(bytes, pdfjsDoc, bleedVal, null, (_pct, msg) => setGenStatus(msg));
      }

      // Marcas de corte: passada FINAL (fora da arte e da sangria já aplicada).
      if (cropMarks) {
        flushSync(() => setGenStatus('Adicionando marcas de corte…'));
        await new Promise(r => setTimeout(r, 30));
        bytes = await genAsync('addCropMarks', bytes);
      }

      const base         = (state.fileName ?? 'documento').replace(/\.pdf$/i, '');
      const lbl          = isSource ? 'normalizado' : isCustom ? `${fmt(targetW)}×${fmt(targetH)}mm` : (preset?.name ?? '');
      const orientSuffix = landscape && !isCustom && !isSource ? ' paisagem' : '';
      onNewDoc(bytes, `${base} — ${lbl}${orientSuffix}.pdf`);
    } catch (e) {
      console.error('[PDFall N-Up] Erro ao gerar:', e);
      setGenError('Erro ao gerar: ' + (e?.message ?? String(e)));
    } finally {
      setGenerating(false);
      setGenStatus('');
    }
  };

  // ── Render ────────────────────────────────────────────────────────────────
  if (!state.pdfBytes) {
    return (
      <div className="panel-content">
        <div className="nup-empty-msg">
          <span className="nup-empty-icon"><Icon name="file" size={28} stroke={1.5} /></span>
          <p>Nenhum documento disponível para redimensionamento.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="panel-content">

      {/* ── Verificação de páginas ─────────────────────────────────────── */}
      <div>
        <div className="panel-section-title">Verificação</div>
        {checking ? (
          <div className="nup-check-row nup-check-loading">
            <span className="nup-spin" />
            <span>Verificando páginas…</span>
          </div>
        ) : uniformity ? (
          <div className={`nup-check-row${uniformity.uniform ? ' ok' : ' warn'}`}>
            <span className="nup-check-icon">{uniformity.uniform ? '✓' : 'ℹ'}</span>
            <span>
              {uniformity.uniform
                ? <><strong>{uniformity.pageCount}</strong>{' '}
                    {uniformity.pageCount === 1 ? 'página' : 'páginas'} · {fmt(uniformity.pageW)} × {fmt(uniformity.pageH)} mm</>
                : <><strong>{uniformity.pageCount}</strong> páginas · {uniformity.sizeCount} tamanhos diferentes</>
              }
            </span>
          </div>
        ) : null}
      </div>

      {uniformity && !uniformity.uniform && (
        <p className="nup-mixed-msg">
          Tamanhos variados: cada página é redimensionada a partir do <strong>próprio tamanho</strong>
          {' '}(as medidas de &quot;Arte de origem&quot; abaixo são da página 1).
        </p>
      )}

      {uniformity && (<>

        <div className="panel-divider" />

        {/* ── Arte de origem ─────────────────────────────────────────── */}
        <div>
          <div className="panel-section-title">Arte de origem (TrimBox)</div>
          <div className="info-list">
            <div className="row">
              <span>TrimBox</span>
              <span className="mono">{fmt(artW)} × {fmt(artH)} mm</span>
            </div>
            {hasBleed && (<>
              <div className="row">
                <span>Sangria</span>
                <span className="mono">↑{fmt(bld.top)} ↓{fmt(bld.bot)} ←{fmt(bld.left)} →{fmt(bld.right)} mm</span>
              </div>
              <div className="row">
                <span>BleedBox</span>
                <span className="mono">{fmt(artW + bld.left + bld.right)} × {fmt(artH + bld.top + bld.bot)} mm</span>
              </div>
            </>)}
          </div>
          {!hasArt && (
            <p className="nup-warn-msg">Configure o TrimBox em <em>Caixas de página</em>.</p>
          )}
        </div>

        <div className="panel-divider" />

        {/* ── Tamanho de destino ─────────────────────────────────────── */}
        <div>
          <div className="panel-section-title">TrimBox de destino (formato fechado)</div>
          <div className="nup-presets">
            {PRESETS.map(p => (
              <button
                key={p.id}
                className={`nup-preset-btn${targetId === p.id ? ' active' : ''}`}
                onClick={() => setTargetId(p.id)}
              >
                {p.name}
              </button>
            ))}
          </div>

          {isCustom && (
            <>
              <div className="crop-margin-grid" style={{ marginTop: 10 }}>
                <div className="crop-field">
                  <label>Largura (TrimBox)</label>
                  <div className="unit-row">
                    <input type="number" min="10" step="0.5"
                      value={customW}
                      onChange={e => setCustomW(e.target.value)}
                    />
                    <span>mm</span>
                  </div>
                </div>
                <div className="crop-field">
                  <label>Altura (TrimBox)</label>
                  <div className="unit-row">
                    <input type="number" min="10" step="0.5"
                      value={customH}
                      onChange={e => setCustomH(e.target.value)}
                    />
                    <span>mm</span>
                  </div>
                </div>
              </div>
              <p style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 5, lineHeight: 1.5 }}>
                Dimensões do formato fechado. O BleedBox/MediaBox acompanham.
              </p>
            </>
          )}

          {!isSource && (
            <div style={{ marginTop: 10 }}>
              <div className="panel-section-title" style={{ fontSize: 11, marginBottom: 6 }}>Orientação</div>
              <div className="imp-rot-group">
                {[
                  ['auto',      'Manter do arquivo'],
                  ['portrait',  'Retrato'],
                  ['landscape', 'Paisagem'],
                ].map(([v, label]) => (
                  <button
                    key={v}
                    className={`imp-rot-btn${orientation === v ? ' active' : ''}`}
                    onClick={() => setOrientation(v)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 6, lineHeight: 1.5 }}>
                {orientation === 'auto'
                  ? <>Mantém a orientação do arquivo — arte {fileLandscape ? 'paisagem' : 'retrato'} → destino {fileLandscape ? 'paisagem' : 'retrato'} ({fmt(targetW)} × {fmt(targetH)} mm).</>
                  : <>Forçado: {fmt(targetW)} × {fmt(targetH)} mm.</>
                }
              </p>
            </div>
          )}

          {isSource ? (
            <p style={{ fontSize: 11, color: 'var(--muted)', marginTop: 8, lineHeight: 1.5 }}>
              Mantém as dimensões originais da arte ({fmt(artW)} × {fmt(artH)} mm). Útil para normalizar as caixas de página (TrimBox / BleedBox) sem alterar o conteúdo.
            </p>
          ) : (
            <p className="nup-dest-size">
              TrimBox solicitado: <strong>{fmt(targetW)} × {fmt(targetH)} mm</strong>
            </p>
          )}
        </div>

        <div className="panel-divider" />

        {/* ── Modo de escala ─────────────────────────────────────────── */}
        <div>
          <div className="panel-section-title">Modo de escala</div>

          <label className="imp-radio-row">
            <input type="radio" name="nup-scale" value="letterbox"
              checked={scaleMode === 'letterbox'}
              onChange={() => setScaleMode('letterbox')}
            />
            <span>
              <strong>Proporcional</strong>
              <span className="imp-option-sub">escala uniforme, espaço vazio preenchido com cor de borda, TrimBox exato</span>
            </span>
          </label>

          <label className="imp-radio-row" style={{ marginTop: 6 }}>
            <input type="radio" name="nup-scale" value="trimwhite"
              checked={scaleMode === 'trimwhite' || scaleMode === 'cover'}
              onChange={() => setScaleMode('trimwhite')}
            />
            <span>
              <strong>Proporcional sem borda</strong>
              <span className="imp-option-sub">mantém a proporção, remove a margem branca da arte e preenche o formato — nunca deixa borda branca; a sangria é aplicada normalmente</span>
            </span>
          </label>

          <label className="imp-radio-row" style={{ marginTop: 6 }}>
            <input type="radio" name="nup-scale" value="stretch"
              checked={scaleMode === 'stretch'}
              onChange={() => setScaleMode('stretch')}
            />
            <span>
              <strong>Distorcer proporção</strong>
              <span className="imp-option-sub">sx/sy independentes, TrimBox exato, pode distorcer a arte</span>
            </span>
          </label>

          {/* Cor de borda — visível apenas em modo letterbox */}
          {scaleMode === 'letterbox' && (
            <div className="nup-color-row">
              <label className="nup-color-label">Cor da borda</label>
              <input
                type="color"
                className="nup-color-input"
                value={borderColor}
                onChange={e => setBorderColor(e.target.value)}
                title="Escolher cor da borda"
              />
              <button
                className={`nup-eyedrop-btn${eyedropActive ? ' active' : ''}`}
                onClick={handleEyedrop}
                title={eyedropActive ? 'Clique em qualquer ponto da tela para capturar a cor' : 'Capturar cor da tela'}
              >
                {eyedropActive ? '✕' : (
                  <svg width="13" height="13" viewBox="0 0 13 13" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M9 1l3 3-6 6-3 1 1-3 6-6z"/>
                    <path d="M7.5 2.5l3 3"/>
                    <path d="M1.5 11.5l1-1"/>
                  </svg>
                )}
              </button>
              <span className="nup-color-hex">{borderColor}</span>
            </div>
          )}

          {/* Avisos de proporção */}
          {aspectMismatch && scaleMode === 'stretch' && (
            <div className="nup-warn-msg nup-warn-stretch" style={{ marginTop: 8 }}>
              Proporções diferem (fonte {fmt3(artAspect)} vs. destino {fmt3(tgtAspect)}) — a arte será distorcida: sx {fmt3(sx)}× vs. sy {fmt3(sy)}×.
            </div>
          )}
          {aspectMismatch && scaleMode === 'letterbox' && (
            <div className="nup-info-msg" style={{ marginTop: 8 }}>
              Proporções diferem — bandas de borda serão adicionadas (arte {fmt(artW * sc)} × {fmt(artH * sc)} mm no centro).
            </div>
          )}
          {aspectMismatch && scaleMode === 'cover' && (
            <div className="nup-info-msg" style={{ marginTop: 8 }}>
              Proporções diferem — região visível: {fmt(targetW / sc)} × {fmt(targetH / sc)} mm do centro da arte.
            </div>
          )}

          {hasBleed && !addBleedEnabled && (
            <label className="nup-orient-row" style={{ marginTop: 10 }}>
              <input
                type="checkbox"
                checked={preserveBleed}
                onChange={e => setPreserveBleed(e.target.checked)}
              />
              <span>
                Preservar sangria existente
                {scaleMode === 'cover' && ' (cover: sangria sempre zerada)'}
              </span>
            </label>
          )}
        </div>

        <div className="panel-divider" />

        {/* ── Sangria de saída ───────────────────────────────────────── */}
        <div>
          <div className="panel-section-title">Sangria de saída</div>
          <label className="nup-orient-row">
            <input
              type="checkbox"
              checked={addBleedEnabled}
              onChange={e => setAddBleedEnabled(e.target.checked)}
            />
            <span>Adicionar sangria ao resultado</span>
          </label>
          {addBleedEnabled && (
            <div className="crop-field" style={{ marginTop: 8 }}>
              <label>Sangria por lado</label>
              <div className="unit-row">
                <input
                  type="number" min="0.5" max="30" step="0.5"
                  value={addBleedMM}
                  onChange={e => { const v = parseFloat(e.target.value); setAddBleedMM(isNaN(v) ? 3 : v); }}
                />
                <span>mm</span>
              </div>
            </div>
          )}
          <p style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 6, lineHeight: 1.5 }}>
            Define sangria uniforme no PDF redimensionado. Útil para impor ou repetir depois.
          </p>
        </div>

        <div className="panel-divider" />

        {/* ── Marcas de corte ────────────────────────────────────────── */}
        <div>
          <div className="panel-section-title">Marcas de corte</div>
          <label className="nup-orient-row">
            <input
              type="checkbox"
              checked={cropMarks}
              onChange={e => setCropMarks(e.target.checked)}
            />
            <span>Adicionar marcas de corte</span>
          </label>
          <p style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 6, lineHeight: 1.5 }}>
            Marcas nas linhas de corte do TrimBox de saída, fora da arte (padrão Quite Imposing: recuo 10&nbsp;pt, 20&nbsp;pt, registro). A página cresce o necessário para acomodá-las.
          </p>
        </div>

        <div className="panel-divider" />

        {/* ── Resultado previsto ─────────────────────────────────────── */}
        {hasArt && hasDest && (
          <div>
            <div className="panel-section-title">Resultado previsto</div>
            <div className="info-list">
              <div className="row">
                <span>Escala</span>
                <span className="mono">
                  {scaleMode === 'stretch'
                    ? `sx ${fmt3(sx)}× · sy ${fmt3(sy)}×`
                    : `${fmt3(sc)}×`
                  }
                </span>
              </div>
              {scaleMode === 'letterbox' && (
                <div className="row">
                  <span>Arte na borda</span>
                  <span className="mono">{fmt(artW * sc)} × {fmt(artH * sc)} mm</span>
                </div>
              )}
              {scaleMode === 'cover' && (
                <div className="row">
                  <span>Região visível</span>
                  <span className="mono">{fmt(targetW / sc)} × {fmt(targetH / sc)} mm</span>
                </div>
              )}
              <div className="row">
                <span>TrimBox de saída</span>
                <span className="mono">{fmt(targetW)} × {fmt(targetH)} mm</span>
              </div>
              {hasOutBleed && (<>
                <div className="row">
                  <span>Sangria de saída</span>
                  <span className="mono">↑{fmt(outBleed.top)} ↓{fmt(outBleed.bot)} ←{fmt(outBleed.left)} →{fmt(outBleed.right)} mm</span>
                </div>
                <div className="row">
                  <span>BleedBox de saída</span>
                  <span className="mono">
                    {fmt(outBleed.left + targetW + outBleed.right)} × {fmt(outBleed.bot + targetH + outBleed.top)} mm
                  </span>
                </div>
              </>)}
              {hasBleed && !hasOutBleed && (
                <div className="row">
                  <span>Sangria de saída</span>
                  <span className="mono">zerada (BleedBox = TrimBox)</span>
                </div>
              )}
            </div>
          </div>
        )}

        <div className="panel-divider" />

        {/* ── Botão de geração ───────────────────────────────────────── */}
        <div>
          {genError && (
            <p style={{ fontSize: 11.5, color: 'var(--warn, #e8a13c)', marginBottom: 6 }}>⚠ {genError}</p>
          )}
          {fillAsk && !generating && (
            <div className="fill-ask" role="alertdialog" aria-label="Sobra de borda branca">
              <p>
                O formato tem proporção diferente da arte: vão sobrar até{' '}
                <strong className="mono">{fmt(fillAsk.gap)} mm</strong> de borda branca por lado.
              </p>
              <div className="fill-ask-actions">
                <button type="button" className="btn" onClick={() => handleGenerate('keep')}>Manter a borda</button>
                <button type="button" className="btn" onClick={() => handleGenerate('cover')}>Preencher cortando</button>
              </div>
              <button type="button" className="fill-ask-cancel" onClick={() => setFillAsk(null)}>Cancelar</button>
            </div>
          )}
          <button
            className="btn-primary"
            style={{ width: '100%', justifyContent: 'center', gap: 8 }}
            disabled={!canGenerate}
            onClick={() => handleGenerate()}
          >
            {generating && <span className="nup-spin" style={{ flexShrink: 0, borderColor: 'rgba(255,255,255,0.35)', borderTopColor: '#fff' }} />}
            {generating
              ? (genStatus || 'Gerando…')
              : isSource
              ? 'Normalizar (manter tamanho)'
              : `Redimensionar${preset && !isCustom ? ` — ${preset.name}` : ''}`
            }
          </button>
          {generating ? (
            <p style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6, textAlign: 'center', lineHeight: 1.5 }}>
              Processando em background — a interface continua responsiva.
            </p>
          ) : canGenerate ? (
            <p style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6, lineHeight: 1.5 }}>
              Nova aba: <em>
                {(state.fileName ?? 'documento').replace(/\.pdf$/i, '')} — {isCustom ? `${fmt(targetW)}×${fmt(targetH)}mm` : preset?.name}{landscape && !isCustom ? ' paisagem' : ''}.pdf
              </em>
            </p>
          ) : null}
        </div>

      </>)}
    </div>
  );
}
