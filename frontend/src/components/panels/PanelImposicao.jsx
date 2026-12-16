/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Imposição: distribui cópias de uma arte numa folha maior (estilo Quite Imposing).
// Suporta 100% e escala, sangria compartilhada, aparar folha, marcas e moldura.

import { useState, useMemo } from 'react';
import { genAsync } from '../../utils/genAsync.js';
import Icon from '../Icon.jsx';
import {
  artSizeMm, bleedOffsetsMm, hasTrimBox,
  getAllSheets, calcImpositionPlan, calcImpositionLayout,
} from '../../imposition/layout.js';
import { prepareArtWithBleed } from '../../imposition/autoBleed.js';

const fmt = n => (Math.round(n * 10) / 10).toFixed(1).replace('.', ',');

const STANDARD_IDS = [
  'a6', 'a5', 'a4', 'letter', 'legal', 'a3', 'sra3', 'sr33', '33x48', '47x66', '66x96',
];

export default function PanelImposicao({ state, onNewDoc, simple = false }) {
  // ── Estado do painel ────────────────────────────────────────────────────────
  const [sheetId,     setSheetId]     = useState('sra3');
  const [customW,     setCustomW]     = useState('320');
  const [customH,     setCustomH]     = useState('450');
  const [orientation, setOrientation] = useState('best');

  const [trimSheet,   setTrimSheet]   = useState(false);
  const [scaleMode,   setScaleMode]   = useState('100');   // '100' | 'scale'
  const [scaleType,   setScaleType]   = useState('fit');   // 'fit' | 'stretch' | 'cover'
  const [userCols,    setUserCols]    = useState(0);
  const [userRows,    setUserRows]    = useState(0);
  const [margin,      setMargin]      = useState(0);
  const [gap,         setGap]         = useState(0);
  const [cropMarks,   setCropMarks]   = useState(true);
  const [pageFrame,   setPageFrame]   = useState(false);
  const [duplex,      setDuplex]      = useState(false);   // frente e verso
  const [markOffset,  setMarkOffset]  = useState(3.5);
  const [markLength,  setMarkLength]  = useState(7.0);
  const [autoBleed,   setAutoBleed]   = useState(false);
  const [bleedMM,     setBleedMM]     = useState(3);
  // Modo "tamanhos diferentes": encaixe simples, cada página é um bloco fechado.
  const [gangMode,    setGangMode]    = useState(false);
  // Controles PRÓPRIOS do encaixe — sangria e marcas LIGADAS por padrão, pois o
  // ponto do modo é justamente fechar cada bloco com sangria + marcas.
  const [gangBleed,   setGangBleed]   = useState(true);
  const [gangBleedMM, setGangBleedMM] = useState(3);
  const [gangMarks,   setGangMarks]   = useState(true);
  // "Só preparar": aplica sangria + marcas por página e devolve o PDF sem montar
  // na folha (cada arte fechada, uma por página) — o "individual" que o Luiz pediu.
  const [gangNoSheet, setGangNoSheet] = useState(false);
  const [generating,  setGenerating]  = useState(false);
  const [genError,    setGenError]    = useState('');

  // Tamanhos MISTOS (não apenas a mesma arte girada): a grade usa UMA célula
  // (tamanho da página 1), então páginas de outro tamanho estouravam/encavalavam.
  // Detecta pelo pageBoxes e liga o "encaixe de tamanhos diferentes" sozinho.
  const mixedSizes = useMemo(() => {
    const pb = state?.pageBoxes ?? [];
    if (pb.length < 2) return 0;
    const EPS = 0.5, sizes = [];
    for (const p of pb) {
      if (!p?.media || !p?.boxes?.trim) continue;
      const t = p.boxes.trim;
      const w = p.media.w - t.left - t.right, h = p.media.h - t.top - t.bot;
      const a = Math.min(w, h), b = Math.max(w, h);   // ignora só-orientação (girada)
      if (!sizes.some(s => Math.abs(s.a - a) < EPS && Math.abs(s.b - b) < EPS)) sizes.push({ a, b });
    }
    return sizes.length > 1 ? sizes.length : 0;
  }, [state?.pageBoxes]);
  const [gangAuto, setGangAuto] = useState(false);
  const [seenMixed, setSeenMixed] = useState(0);
  if (mixedSizes !== seenMixed) {
    setSeenMixed(mixedSizes);
    if (mixedSizes) { setGangMode(true); setGangAuto(true); }
  }

  const allSheets = useMemo(() => [
    ...getAllSheets().filter(s => STANDARD_IDS.includes(s.id)),
    { id: 'custom', name: 'Personalizado', w: null, h: null },
  ], []);

  const isCustom = sheetId === 'custom';

  const sheetObj = useMemo(() => {
    if (isCustom) {
      const w = parseFloat(customW) || 0;
      const h = parseFloat(customH) || 0;
      return { id: 'custom', name: 'Personalizado', w, h };
    }
    return getAllSheets().find(s => s.id === sheetId) ?? { id: 'sra3', name: 'SRA3', w: 320, h: 450 };
  }, [isCustom, sheetId, customW, customH]);

  // Hooks ANTES de qualquer early return (regra do React)
  const plan = useMemo(() => {
    if (!state?.pdfBytes || !sheetObj.w || !sheetObj.h) return null;
    try {
      if (scaleMode === '100') {
        const r = calcImpositionPlan(state, {
          sheet: sheetObj, orientation,
          cols: userCols, rows: userRows,
          gap: Number(gap), margin: Number(margin),
          trimSheet,
        });
        return r ? { planType: '100', ...r } : null;
      } else {
        const r = calcImpositionLayout(state, {
          sheet: sheetObj, orientation,
          maxCols: userCols, maxRows: userRows,
          gap: Number(gap), margin: Number(margin),
          scaleMode: 'scale', scaleType,
          trimSheet,
        });
        return r ? { planType: 'scale', ...r } : null;
      }
    } catch { return null; }
  }, [state, sheetObj, orientation, trimSheet, scaleMode, scaleType, userCols, userRows, gap, margin]);

  if (!state.pdfBytes) {
    return (
      <div className="panel-content">
        <div className="nup-empty-msg">
          <span className="nup-empty-icon"><Icon name="file" size={28} stroke={1.5} /></span>
          <p>Nenhum documento disponível para imposição.</p>
        </div>
      </div>
    );
  }

  const noTrimBox  = !hasTrimBox(state);
  const { artW, artH } = artSizeMm(state);
  const bld        = bleedOffsetsMm(state);
  const hasBleed   = bld.left + bld.right + bld.top + bld.bot > 0.05;

  const bleedSharedH = hasBleed && gap < 2 * Math.max(bld.left, bld.right);
  const bleedSharedV = hasBleed && gap < 2 * Math.max(bld.top,  bld.bot);

  const setNum = set => e => { const v = parseFloat(e.target.value); if (!isNaN(v) && v >= 0) set(v); };
  const setInt = set => e => { const v = parseInt(e.target.value);   if (!isNaN(v) && v >= 0) set(v); };

  const canGenerate = !generating && (gangMode
    ? !!state?.pdfBytes && !!sheetObj.w && !!sheetObj.h
    : (!!plan && plan.count > 0));

  // Dimensões da folha p/ gang (orientação: paisagem se 'wide', senão retrato)
  const gangLandscape = orientation === 'wide';
  const gangSheetW = gangLandscape ? Math.max(sheetObj.w, sheetObj.h) : Math.min(sheetObj.w, sheetObj.h);
  const gangSheetH = gangLandscape ? Math.min(sheetObj.w, sheetObj.h) : Math.max(sheetObj.w, sheetObj.h);

  const handleGenerate = async () => {
    if (!canGenerate) return;
    setGenError('');
    setGenerating(true);
    try {
      const base = (state.fileName ?? 'documento').replace(/\.pdf$/i, '');

      // ── Modo tamanhos diferentes: encaixe simples (cada página = 1 bloco) ──
      // PREPARA cada página INDIVIDUALMENTE (sangria espelhada + marcas por página,
      // no tamanho de cada uma) e SÓ ENTÃO encaixa os blocos fechados na folha.
      if (gangMode) {
        // Cada arquivo é a ARTE INTEIRA: força TrimBox = página inteira (ignora
        // TrimBox embutido/errado e o trim da página 0), para sangria e marcas
        // ficarem no tamanho certo de CADA página.
        let blockBytes = await genAsync('setFullPageTrim', state.pdfBytes);
        if (gangBleed && state.pdfjsDoc) {
          // wsState SEM caixas → a sangria nunca usa o trim de outra página;
          // cada página sangra pela sua própria dimensão (TrimBox=MediaBox).
          const prep = await prepareArtWithBleed(blockBytes, state.pdfjsDoc, Number(gangBleedMM) || 3,
            { fileName: state.fileName, pages: state.pages });
          blockBytes = prep.bytes;
        } else if (gangBleed && !state.pdfjsDoc) {
          console.warn('[PDFall Encaixe] sangria pedida mas pdfjsDoc indisponível — pulando sangria.');
        }
        if (gangMarks) {
          blockBytes = await genAsync('addCropMarks', blockBytes, { offsetMm: markOffset, lengthMm: markLength });
        }
        // Só preparar: devolve cada arte fechada (sangria + marcas), sem montar.
        if (gangNoSheet) {
          onNewDoc(blockBytes, `${base} — Preparado (sangria + marcas).pdf`);
          return;
        }
        const bytes = await genAsync('generateGangImpositionPDF', blockBytes, {
          sheetW: gangSheetW, sheetH: gangSheetH,
          margin: Number(margin) || 0, gap: Number(gap) || 3,
        });
        const lbl = isCustom ? `${fmt(gangSheetW)}×${fmt(gangSheetH)}mm` : sheetObj.name;
        onNewDoc(bytes, `${base} — Encaixe ${lbl}.pdf`);
        return;
      }

      if (!plan) return;
      const opts  = { cropMarks, pageFrame, duplex, flipEdge: 'long', markOpts: { offsetMm: markOffset, lengthMm: markLength } };
      // Sangria automática (espelhada) como pré-processo: gera a arte com anel de
      // sangria e reanalisa os boxes; a imposição então usa essa sangria real.
      let srcBytes = state.pdfBytes, srcState = state;
      if (autoBleed && state.pdfjsDoc) {
        const prep = await prepareArtWithBleed(state.pdfBytes, state.pdfjsDoc, Number(bleedMM) || 3, state);
        srcBytes = prep.bytes; srcState = prep.wsState;
      }
      const bytes = plan.planType === '100'
        ? await genAsync('generateImpositionPDF', srcBytes, srcState, plan, opts)
        : await genAsync('generateScaledImpositionPDF', srcBytes, srcState, plan, opts);

      const sheetLbl = isCustom
        ? `${fmt(plan.sheetW)}×${fmt(plan.sheetH)}mm`
        : `${sheetObj.name}${plan.landscape ? ' P' : ''}`;
      const scaleLbl = plan.planType === 'scale' ? ` ${scaleType}` : '';
      onNewDoc(bytes, `${base} — Imposição ${sheetLbl}${scaleLbl}.pdf`);
    } catch (e) {
      console.error('[PDFall Imposição] Erro ao gerar:', e);
      setGenError('Erro ao gerar: ' + (e?.message ?? String(e)));
    } finally {
      setGenerating(false);
    }
  };

  // Folhas de saída para o feedback ao vivo
  const srcPages    = state.pages ?? 1;
  const sheetCount  = plan && plan.count > 0 ? Math.ceil(srcPages / plan.count) : null;

  return (
    <div className="panel-content">

      {mixedSizes > 0 && (
        <div className="imp-mixed-banner">
          <strong>{mixedSizes} tamanhos de página diferentes</strong>
          <span>
            {gangMode
              ? (gangAuto ? 'Ativamos o encaixe de tamanhos diferentes: cada página entra na folha no próprio tamanho.' : 'Encaixe de tamanhos diferentes ativo.')
              : 'A grade usa o tamanho da página 1 — as outras podem sair cortadas ou sobrepostas. Prefira o encaixe abaixo.'}
          </span>
        </div>
      )}

      {/* ── Modo: tamanhos diferentes (encaixe simples) ──────────────── */}
      <label className="imp-radio-row" style={{ marginBottom: 8 }}>
        <input type="checkbox" checked={gangMode} onChange={e => { setGangMode(e.target.checked); setGangAuto(false); }} />
        <span>
          <strong>Tamanhos diferentes (encaixe simples)</strong>
          <span className="imp-option-sub">cada página vira um bloco fechado (arte + marcas já no arquivo) e é encaixada na folha — sem grade, sem escala</span>
        </span>
      </label>
      {gangMode && (
        <div className="imp-gang-box" style={{ margin: '0 0 12px', padding: 10, border: '1px solid var(--line)', borderRadius: 'var(--r-sm)', background: 'var(--panel-2)' }}>
          <p style={{ fontSize: 10.5, color: 'var(--muted)', margin: '0 0 8px', lineHeight: 1.5 }}>
            Cada página é fechada como um bloco (sangria + marcas por página, no tamanho de cada uma) e encaixada na folha. Grade e escala são ignoradas.
          </p>
          <label className="imp-radio-row" style={{ marginBottom: 6 }}>
            <input type="checkbox" checked={gangBleed} onChange={e => setGangBleed(e.target.checked)} disabled={!state?.pdfjsDoc} />
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <strong>Sangria espelhada por página</strong>
              {gangBleed && (
                <>
                  <input type="number" min="0.5" max="20" step="0.5" value={gangBleedMM}
                    onChange={e => { const v = parseFloat(e.target.value); setGangBleedMM(isNaN(v) ? 3 : v); }}
                    onClick={e => e.stopPropagation()}
                    style={{ width: 56 }} />
                  <span style={{ fontSize: 11, color: 'var(--muted)' }}>mm</span>
                </>
              )}
            </span>
          </label>
          <label className="imp-radio-row" style={{ marginBottom: 6 }}>
            <input type="checkbox" checked={gangMarks} onChange={e => setGangMarks(e.target.checked)} />
            <span><strong>Marcas de corte por página</strong></span>
          </label>
          <label className="imp-radio-row">
            <input type="checkbox" checked={gangNoSheet} onChange={e => setGangNoSheet(e.target.checked)} />
            <span>
              <strong>Só preparar (não montar na folha)</strong>
              <span className="imp-option-sub">devolve cada arte fechada com sangria + marcas, uma por página</span>
            </span>
          </label>
          {!state?.pdfjsDoc && (
            <p style={{ fontSize: 10, color: 'var(--warn, #F59E0B)', margin: '6px 0 0' }}>Renderizador indisponível — a sangria será pulada.</p>
          )}
        </div>
      )}

      {/* ── Arte de origem ───────────────────────────────────────────── */}
      <div>
        <div className="panel-section-title">
          Arte de origem{noTrimBox ? ' (MediaBox)' : ' (TrimBox)'}
        </div>
        {noTrimBox && (
          <p style={{ fontSize: 10.5, color: 'var(--muted)', marginBottom: 6, lineHeight: 1.5 }}>
            Sem TrimBox — usando página completa como arte, sangria = 0.{' '}
            Defina corte em <strong style={{ color: 'var(--text)' }}>Caixas de página</strong> para sangria.
          </p>
        )}
        <div className="info-list">
          <div className="row">
            <span>{noTrimBox ? 'MediaBox' : 'TrimBox'}</span>
            <span className="mono">{fmt(artW)} × {fmt(artH)} mm</span>
          </div>
          {hasBleed && (
            <div className="row">
              <span>Sangria</span>
              <span className="mono">↑{fmt(bld.top)} ↓{fmt(bld.bot)} ←{fmt(bld.left)} →{fmt(bld.right)} mm</span>
            </div>
          )}
        </div>
      </div>

      <div className="panel-divider" />

      {/* ── Folha de impressão ──────────────────────────────────────── */}
      <div>
        <div className="panel-section-title">Folha de impressão</div>
        <select className="box-select" value={sheetId} onChange={e => setSheetId(e.target.value)}>
          {allSheets.map(s => (
            <option key={s.id} value={s.id}>
              {s.name}{s.w ? ` — ${s.w} × ${s.h} mm` : ''}
            </option>
          ))}
        </select>

        {isCustom && (
          <div className="crop-margin-grid" style={{ marginTop: 10 }}>
            <div className="crop-field">
              <label>Largura</label>
              <div className="unit-row">
                <input type="number" min="50" step="1" value={customW} onChange={e => setCustomW(e.target.value)} />
                <span>mm</span>
              </div>
            </div>
            <div className="crop-field">
              <label>Altura</label>
              <div className="unit-row">
                <input type="number" min="50" step="1" value={customH} onChange={e => setCustomH(e.target.value)} />
                <span>mm</span>
              </div>
            </div>
          </div>
        )}

        <div style={{ marginTop: 8 }}>
          <div className="imp-rot-group">
            {[['tall', 'Retrato'], ['wide', 'Paisagem'], ['best', 'Melhor encaixe'], ['art', 'Manter do arquivo']].map(([val, lbl]) => (
              <button key={val}
                className={`imp-rot-btn${orientation === val ? ' active' : ''}`}
                onClick={() => setOrientation(val)}
                title={val === 'art' ? 'A folha segue a orientação da arte (não vira sozinha)' : undefined}
              >{lbl}</button>
            ))}
          </div>
        </div>

        <div style={{ marginTop: 8 }}>
          <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 4 }}>Aparar folha</div>
          <div className="imp-rot-group">
            <button className={`imp-rot-btn${!trimSheet ? ' active' : ''}`}
              onClick={() => setTrimSheet(false)}>Não aparar</button>
            <button className={`imp-rot-btn${trimSheet ? ' active' : ''}`}
              onClick={() => setTrimSheet(true)}>Aparar ao conteúdo</button>
          </div>
          {plan && (
            <p style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 5, lineHeight: 1.5 }}>
              {trimSheet
                ? `Saída: ${fmt(plan.sheetW)} × ${fmt(plan.sheetH)} mm (nominal ${fmt(plan.rawSheetW ?? plan.sheetW)} × ${fmt(plan.rawSheetH ?? plan.sheetH)})`
                : `${fmt(plan.sheetW)} × ${fmt(plan.sheetH)} mm · ${plan.landscape ? 'paisagem' : 'retrato'}`
              }
            </p>
          )}
        </div>
      </div>

      <div className="panel-divider" />

      {/* ── Escala ──────────────────────────────────────────────────── */}
      <div>
        <div className="panel-section-title">Escala</div>
        <div className="imp-rot-group">
          <button className={`imp-rot-btn${scaleMode === '100' ? ' active' : ''}`}
            onClick={() => setScaleMode('100')}>100% (tamanho real)</button>
          <button className={`imp-rot-btn${scaleMode === 'scale' ? ' active' : ''}`}
            onClick={() => setScaleMode('scale')}>Escalar</button>
        </div>
        {scaleMode === 'scale' && (
          <div className="imp-rot-group" style={{ marginTop: 6 }}>
            {[['fit', 'Proporcional'], ['stretch', 'Distorcer'], ['cover', 'Cortar']].map(([val, lbl]) => (
              <button key={val}
                className={`imp-rot-btn${scaleType === val ? ' active' : ''}`}
                onClick={() => setScaleType(val)}>{lbl}</button>
            ))}
          </div>
        )}
        {scaleMode === 'scale' && plan && plan.scale && !plan.scale.fits && (
          <p style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 4, lineHeight: 1.5 }}>
            Arte maior que a célula a 100% — escala aplicada.
          </p>
        )}
      </div>

      <div className="panel-divider" />

      {/* ── Grade e espaçamento ─────────────────────────────────────── */}
      <div>
        <div className="panel-section-title">Grade e espaçamento</div>
        <div className="crop-margin-grid">
          <div className="crop-field">
            <label>Margem da folha</label>
            <div className="unit-row">
              <input type="number" min="0" step="0.5" value={margin} onChange={setNum(setMargin)} />
              <span>mm</span>
            </div>
          </div>
          <div className="crop-field">
            <label>Gap entre artes</label>
            <div className="unit-row">
              <input type="number" min="0" step="0.5" value={gap} onChange={setNum(setGap)} />
              <span>mm</span>
            </div>
          </div>
        </div>

        {!simple && <><div className="crop-margin-grid" style={{ marginTop: 8 }}>
          <div className="crop-field">
            <label>
              Colunas
              {userCols === 0 && plan?.autoCols != null ? ` (auto: ${plan.autoCols})` : ''}
            </label>
            <div className="unit-row">
              <input type="number" min="0" step="1" value={userCols} onChange={setInt(setUserCols)} />
              <span>col</span>
            </div>
          </div>
          <div className="crop-field">
            <label>
              Linhas
              {userRows === 0 && plan?.autoRows != null ? ` (auto: ${plan.autoRows})` : ''}
            </label>
            <div className="unit-row">
              <input type="number" min="0" step="1" value={userRows} onChange={setInt(setUserRows)} />
              <span>lin</span>
            </div>
          </div>
        </div>
        <p style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 4 }}>0 = automático (máximo que cabe)</p></>}
      </div>

      <div className="panel-divider" />

      {/* ── Marcas e visual ─────────────────────────────────────────── */}
      <div>
        <div className="panel-section-title">Marcas e visual</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          <label className="lock-row" style={{ cursor: 'pointer' }}>
            <input type="checkbox" checked={cropMarks} onChange={e => setCropMarks(e.target.checked)} />
            <span style={{ fontSize: 12 }}>Marcas de corte</span>
          </label>
          <label className="lock-row" style={{ cursor: 'pointer' }}>
            <input type="checkbox" checked={pageFrame} onChange={e => setPageFrame(e.target.checked)} />
            <span style={{ fontSize: 12 }}>Moldura ao redor de cada página</span>
          </label>
          <label className="lock-row" style={{ cursor: 'pointer' }}>
            <input type="checkbox" checked={duplex} onChange={e => setDuplex(e.target.checked)} />
            <span style={{ fontSize: 12 }}>Frente e verso (1F, 1V, 2F, 2V…)</span>
          </label>
        </div>
        {duplex && (
          <p style={{ fontSize: 10.5, color: 'var(--muted)', margin: '6px 0 0', lineHeight: 1.5 }}>
            Gera folhas de frente e verso: a frente em ordem e o verso espelhado (tombo pela borda longa), centralizados para casar atrás.
          </p>
        )}
        {cropMarks && (
          <div className="crop-margin-grid" style={{ marginTop: 8 }}>
            <div className="crop-field">
              <label>Recuo da marca</label>
              <div className="unit-row">
                <input type="number" min="0" max="20" step="0.5" value={markOffset}
                  onChange={e => { const v = parseFloat(e.target.value); setMarkOffset(isNaN(v) || v < 0 ? 0 : v); }} />
                <span>mm</span>
              </div>
            </div>
            <div className="crop-field">
              <label>Comprimento</label>
              <div className="unit-row">
                <input type="number" min="1" max="30" step="0.5" value={markLength}
                  onChange={e => { const v = parseFloat(e.target.value); setMarkLength(isNaN(v) || v < 1 ? 1 : v); }} />
                <span>mm</span>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="panel-divider" />

      {/* ── Resultado previsto (grade uniforme; oculto no modo encaixe) ─ */}
      {gangMode ? (
        <div className="info-list">
          <div className="row"><span>Modo</span><span className="mono">{gangNoSheet ? 'Só preparar (sangria + marcas)' : 'Encaixe de tamanhos diferentes'}</span></div>
          {!gangNoSheet && <div className="row"><span>Folha</span><span className="mono">{fmt(gangSheetW)} × {fmt(gangSheetH)} mm</span></div>}
          <div className="row"><span>Páginas (blocos)</span><span className="mono">{state?.pages ?? 1}</span></div>
        </div>
      ) : plan && plan.count > 0 ? (
        <div>
          <div className="panel-section-title">Resultado previsto</div>

      <div className="panel-divider" />

      <div>
        <div className="panel-section-title">Sangria automática</div>
        <label className="lock-row" style={{ cursor: 'pointer' }}>
          <input type="checkbox" checked={autoBleed} onChange={e => setAutoBleed(e.target.checked)} disabled={!state?.pdfjsDoc} />
          <span style={{ fontSize: 12 }}>Puxar sangria por espelhamento antes de impor</span>
        </label>
        {autoBleed && (
          <div className="crop-field" style={{ marginTop: 8 }}>
            <label>Sangria por lado</label>
            <div className="unit-row">
              <input type="number" min="0.5" max="20" step="0.5" value={bleedMM}
                     onChange={e => { const v = parseFloat(e.target.value); setBleedMM(isNaN(v) ? 3 : v); }} />
              <span>mm</span>
            </div>
          </div>
        )}
        <p style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 6 }}>
          Cria sangria real espelhando as bordas da arte (vetor preservado). Útil quando o arquivo não tem sangria.
        </p>
      </div>
          <div className="imp-result-count" style={{ margin: '4px 0 10px' }}>
            <span className="imp-count-num">{plan.count}</span>
            <span className="imp-count-label">
              arte{plan.count !== 1 ? 's' : ''} por folha · {plan.cols}×{plan.rows}
            </span>
          </div>
          <div className="info-list">
            <div className="row">
              <span>Páginas no documento</span>
              <span className="mono">{srcPages}</span>
            </div>
            {sheetCount && (
              <div className="row">
                <span>Folhas na saída</span>
                <span className="mono">{sheetCount}</span>
              </div>
            )}
            <div className="row">
              <span>Aproveitamento</span>
              <span className="mono">{plan.utilization}%</span>
            </div>
            {plan.planType === 'scale' && plan.scale && (
              <div className="row">
                <span>Arte escalada</span>
                <span className="mono">
                  {fmt(artW * plan.scale.scaleX)} × {fmt(artH * plan.scale.scaleY)} mm
                  {plan.scale.scaleX === plan.scale.scaleY
                    ? ` (${(plan.scale.scaleX * 100).toFixed(0)}%)`
                    : ` (sx${(plan.scale.scaleX * 100).toFixed(0)}% sy${(plan.scale.scaleY * 100).toFixed(0)}%)`
                  }
                </span>
              </div>
            )}
            {plan.planType === '100' && (
              <>
                <div className="row">
                  <span>Início do grid</span>
                  <span className="mono">X {fmt(plan.startX)} · Y {fmt(plan.startY)} mm</span>
                </div>
                {hasBleed && (
                  <div className="row">
                    <span>Sangria entre artes</span>
                    <span className="mono">
                      {bleedSharedH || bleedSharedV
                        ? `gap/2 = ${fmt(gap / 2)} mm por lado`
                        : 'integral (gap suficiente)'}
                    </span>
                  </div>
                )}
                <div className="row">
                  <span>Cortes X</span>
                  <span className="mono" style={{ fontSize: 10 }}>
                    {plan.cutX.map(x => fmt(x)).join(' · ')} mm
                  </span>
                </div>
                <div className="row">
                  <span>Cortes Y</span>
                  <span className="mono" style={{ fontSize: 10 }}>
                    {plan.cutY.map(y => fmt(y)).join(' · ')} mm
                  </span>
                </div>
              </>
            )}
          </div>

          {plan.warnings?.length > 0 && (
            <div style={{ marginTop: 8 }}>
              {plan.warnings.map((w, i) => (
                <div key={i} className="imp-warning">{w}</div>
              ))}
            </div>
          )}
        </div>
      ) : plan ? (
        <div className="imp-warning">A arte não cabe na folha com esses parâmetros.</div>
      ) : null}

      <div className="panel-divider" />

      {/* ── Geração ─────────────────────────────────────────────────── */}
      <div>
        {genError && (
          <p style={{ fontSize: 11.5, color: 'var(--warn, #e8a13c)', marginBottom: 6 }}>⚠ {genError}</p>
        )}
        <button
          className="btn-primary"
          style={{ width: '100%', justifyContent: 'center' }}
          disabled={!canGenerate}
          onClick={handleGenerate}
        >
          {generating
            ? 'Gerando…'
            : gangMode
            ? (gangNoSheet ? 'Gerar PDF — preparar' : 'Gerar PDF — encaixe')
            : `Gerar PDF imposto${plan && plan.count > 0 ? ` — ${plan.cols}×${plan.rows}` : ''}`
          }
        </button>
        {canGenerate && (
          <p style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6, lineHeight: 1.5 }}>
            Nova aba: <em>
              {(state.fileName ?? 'documento').replace(/\.pdf$/i, '')} — {gangMode ? (gangNoSheet ? 'Preparado' : 'Encaixe ') : 'Imposição '}
              {gangMode
                ? (gangNoSheet ? '' : (isCustom ? `${fmt(gangSheetW)}×${fmt(gangSheetH)}mm` : sheetObj.name))
                : (isCustom ? `${fmt(plan.sheetW)}×${fmt(plan.sheetH)}mm` : `${sheetObj.name}${plan?.landscape ? ' P' : ''}`)
              }{!gangMode && plan?.planType === 'scale' ? ` ${scaleType}` : ''}.pdf
            </em>
          </p>
        )}
      </div>

    </div>
  );
}
