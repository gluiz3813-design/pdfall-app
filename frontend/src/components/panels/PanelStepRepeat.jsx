/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Step & Repeat: repete a MESMA arte em grade numa folha.
// Padrão (igual Quite Imposing): TODAS as páginas — cada página do documento
// gera sua própria folha com as cópias daquela página. Opcional: só a atual.
// Auto: folha fixa, grade máxima, rotação 0°/90°/auto.
// Manual: cols×rows definem o tamanho da folha resultante.
// Sangria compartilhada e marcas clipadas — mesmas regras da Imposição.

import { useState, useMemo } from 'react';
import { genAsync } from '../../utils/genAsync.js';
import { getAllSheets, hasTrimBox, artSizeMm, bleedOffsetsMm, calcStepRepeatPlan } from '../../imposition/layout.js';
import { prepareArtWithBleed } from '../../imposition/autoBleed.js';

const fmt = n => (Math.round(n * 10) / 10).toFixed(1).replace('.', ',');

export default function PanelStepRepeat({ state, onNewDoc, simple = false }) {
  const allSheets = useMemo(() => getAllSheets(), []);

  const [gridMode,     setGridMode]     = useState('auto');   // 'auto' | 'manual'
  const [pagesMode,    setPagesMode]    = useState('all');    // 'all' | 'current' (QI: all)
  const [sheetId,      setSheetId]      = useState('sra3');
  const [landscape,    setLandscape]    = useState(false);
  const [rotationMode, setRotationMode] = useState('auto');   // 'auto' | '0' | '90'
  const [cols,         setCols]         = useState(2);
  const [rows,         setRows]         = useState(2);
  const [gap,          setGap]          = useState(5);
  const [gapH,         setGapH]         = useState(5);
  const [gapV,         setGapV]         = useState(5);
  const [margin,       setMargin]       = useState(7);
  const [customSheetW, setCustomSheetW] = useState('320');
  const [customSheetH, setCustomSheetH] = useState('450');
  const [cropMarks,    setCropMarks]    = useState(true);
  const [markOffset,   setMarkOffset]   = useState(3.5);
  const [markLength,   setMarkLength]   = useState(7.0);
  const [autoBleed,    setAutoBleed]    = useState(false);
  const [bleedMM,      setBleedMM]      = useState(3);
  const [generating,   setGenerating]   = useState(false);
  const [genError,     setGenError]     = useState('');


  const trimDefined = hasTrimBox(state);
  const { artW, artH } = artSizeMm(state);
  const bld = bleedOffsetsMm(state);
  const hasBleed = bld.left > 0 || bld.right > 0 || bld.top > 0 || bld.bot > 0;

  // keepSource: repetir preservando as marcas JÁ EMBUTIDAS (ex.: booklet), sem
  // recortar no trim nem desenhar marcas novas. Ligado automaticamente quando
  // "adicionar marcas" está DESMARCADO e o arquivo tem margem ALÉM da sangria
  // (onde ficam as marcas de corte). Arte simples só com sangria não entra.
  const marginBeyondBleedW = (state.media.w - artW) - (bld.left + bld.right);
  const marginBeyondBleedH = (state.media.h - artH) - (bld.top + bld.bot);
  const fileHasMarks = marginBeyondBleedW > 3 || marginBeyondBleedH > 3;
  const keepSource   = !cropMarks && fileHasMarks;

  const isAuto     = gridMode === 'auto';
  const isCustomSheet = sheetId === 'custom';
  const sheet = useMemo(() => {
    if (isCustomSheet) {
      const w = parseFloat(customSheetW) || 320;
      const h = parseFloat(customSheetH) || 450;
      return { id: 'custom', name: 'Personalizado', w, h };
    }
    return allSheets.find(s => s.id === sheetId) ?? allSheets[0];
  }, [allSheets, sheetId, isCustomSheet, customSheetW, customSheetH]);

  const plan = useMemo(() => {
    if (artW <= 0.1 || artH <= 0.1) return null;
    try {
      return calcStepRepeatPlan(state, {
        mode: gridMode, sheet, landscape, rotationMode,
        cols, rows,
        gap: Number(gap) || 0, gapH: Number(gapH) || 0, gapV: Number(gapV) || 0,
        margin: Number(margin) || 0,
        keepSource,
      });
    } catch (e) {
      console.error('[PDFall Step & Repeat] plano:', e);
      return null;
    }
  }, [state, artW, artH, gridMode, sheet, landscape, rotationMode, cols, rows, gap, gapH, gapV, margin, keepSource]);

  const canGenerate = !!plan && plan.count > 0 && !!state?.pdfBytes && !generating;

  const setNum = setter => e => { const v = parseFloat(e.target.value); setter(isNaN(v) || v < 0 ? 0 : v); };
  const setInt = setter => e => { const v = parseInt(e.target.value);   setter(isNaN(v) || v < 1 ? 1 : v); };

  const handleGenerate = async () => {
    if (!canGenerate) return;
    setGenError('');
    setGenerating(true);
    try {
      let srcBytes = state.pdfBytes, srcState = state, usePlan = plan;
      // Otimização: se a arte JÁ tem sangria suficiente, não gerar de novo
      // (evita reprocessar e perder qualidade). bleedOffsetsMm = sangria existente.
      const existBleed = bleedOffsetsMm(state);
      const minBleed   = Math.min(existBleed.left, existBleed.right, existBleed.top, existBleed.bot);
      const needBleed  = Number(bleedMM) || 3;
      const alreadyHasBleed = minBleed >= needBleed - 0.3;
      if (autoBleed && state.pdfjsDoc && !alreadyHasBleed) {
        const prep = await prepareArtWithBleed(state.pdfBytes, state.pdfjsDoc, needBleed, state);
        srcBytes = prep.bytes; srcState = prep.wsState;
        // Recalcular o plano com a arte que agora tem sangria (bleed real nos boxes)
        usePlan = calcStepRepeatPlan(srcState, {
          mode: gridMode, sheet, landscape, rotationMode,
          cols, rows,
          gap: Number(gap) || 0, gapH: Number(gapH) || 0, gapV: Number(gapV) || 0,
          margin: Number(margin) || 0,
          keepSource,
        });
      }
      const bytes = await genAsync('generateStepRepeatPDF', srcBytes, srcState, usePlan, {
        pagesMode, cropMarks, keepSource,
        markOpts: { offsetMm: markOffset, lengthMm: markLength },
      });
      const base  = (state.fileName ?? 'documento').replace(/\.pdf$/i, '');
      const scope = pagesMode === 'current' ? ` (pág ${state.curPage})` : '';
      onNewDoc(bytes, `${base} — Step & Repeat ${plan.count}x${scope}.pdf`);
    } catch (err) {
      console.error('[PDFall Step & Repeat]', err);
      setGenError('Erro ao gerar: ' + (err?.message ?? String(err)));
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="panel-content">
      {!trimDefined && (
        <div className="panel-warn">
          ⚠ TrimBox não definido — o tamanho total da página será usado como área de arte. Se as páginas tiverem tamanhos diferentes ou margens inesperadas, o resultado pode não ser o esperado.
        </div>
      )}

      {/* Arte */}
      <div>
        <div className="panel-section-title">Arte (página {state.curPage})</div>
        <div className="info-list">
          <div className="row"><span>Corte</span><span className="mono">{fmt(artW)} × {fmt(artH)} mm</span></div>
          {hasBleed && (
            <div className="row">
              <span>Sangria</span>
              <span className="mono">
                {bld.left === bld.right && bld.top === bld.bot && bld.left === bld.top
                  ? `${fmt(bld.left)} mm`
                  : `↑${fmt(bld.top)} ↓${fmt(bld.bot)} ←${fmt(bld.left)} →${fmt(bld.right)} mm`}
              </span>
            </div>
          )}
        </div>
      </div>

      <div className="panel-divider" />

      {/* Modo */}
      {!simple && <div>
        <div className="panel-section-title">Modo</div>
        <div className="imp-rot-group">
          <button className={`imp-rot-btn${isAuto ? ' active' : ''}`}  onClick={() => setGridMode('auto')}>Auto (máximo)</button>
          <button className={`imp-rot-btn${!isAuto ? ' active' : ''}`} onClick={() => setGridMode('manual')}>Manual (C × L)</button>
        </div>
      </div>}

      {/* Páginas a repetir */}
      {!simple && <div>
        <div className="panel-section-title">Páginas</div>
        <div className="imp-rot-group">
          <button className={`imp-rot-btn${pagesMode === 'all' ? ' active' : ''}`} onClick={() => setPagesMode('all')}>Todas (1 folha por página)</button>
          <button className={`imp-rot-btn${pagesMode === 'current' ? ' active' : ''}`} onClick={() => setPagesMode('current')}>Só a página atual</button>
        </div>
      </div>}

      {/* Folha — modo auto */}
      {isAuto && (
        <div>
          <div className="panel-section-title">Folha de impressão</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <select className="box-select" value={sheetId} onChange={e => setSheetId(e.target.value)}>
              {allSheets.map(s => <option key={s.id} value={s.id}>{s.name} — {s.w} × {s.h} mm</option>)}
              <option value="custom">Personalizado…</option>
            </select>
            {isCustomSheet && (
              <div className="crop-margin-grid" style={{ marginTop: 4 }}>
                <div className="crop-field">
                  <label>Largura</label>
                  <div className="unit-row">
                    <input type="number" min="10" step="1" value={customSheetW}
                      onChange={e => setCustomSheetW(e.target.value)} />
                    <span>mm</span>
                  </div>
                </div>
                <div className="crop-field">
                  <label>Altura</label>
                  <div className="unit-row">
                    <input type="number" min="10" step="1" value={customSheetH}
                      onChange={e => setCustomSheetH(e.target.value)} />
                    <span>mm</span>
                  </div>
                </div>
              </div>
            )}
            {!isCustomSheet && (
              <label className="lock-row" style={{ cursor: 'pointer' }}>
                <input type="checkbox" checked={landscape} onChange={e => setLandscape(e.target.checked)} />
                <span style={{ fontSize: 12 }}>Paisagem</span>
              </label>
            )}
          </div>
        </div>
      )}

      {/* Grade — modo manual */}
      {!isAuto && (
        <div>
          <div className="panel-section-title">Grade</div>
          <div className="crop-margin-grid">
            <div className="crop-field">
              <label>Colunas</label>
              <div className="unit-row"><input type="number" min="1" step="1" value={cols} onChange={setInt(setCols)} /><span>col</span></div>
            </div>
            <div className="crop-field">
              <label>Linhas</label>
              <div className="unit-row"><input type="number" min="1" step="1" value={rows} onChange={setInt(setRows)} /><span>lin</span></div>
            </div>
          </div>
        </div>
      )}

      <div className="panel-divider" />

      {/* Espaçamento */}
      <div>
        <div className="panel-section-title">Espaçamento</div>
        <div className="crop-margin-grid">
          {isAuto ? (
            <div className="crop-field">
              <label>Gap entre cópias</label>
              <div className="unit-row"><input type="number" min="0" step="0.5" value={gap} onChange={setNum(setGap)} /><span>mm</span></div>
            </div>
          ) : (<>
            <div className="crop-field">
              <label>Gap horizontal</label>
              <div className="unit-row"><input type="number" min="0" step="0.5" value={gapH} onChange={setNum(setGapH)} /><span>mm</span></div>
            </div>
            <div className="crop-field">
              <label>Gap vertical</label>
              <div className="unit-row"><input type="number" min="0" step="0.5" value={gapV} onChange={setNum(setGapV)} /><span>mm</span></div>
            </div>
          </>)}
          <div className="crop-field">
            <label>Margem da folha</label>
            <div className="unit-row"><input type="number" min="0" step="0.5" value={margin} onChange={setNum(setMargin)} /><span>mm</span></div>
          </div>
        </div>
      </div>

      {/* Rotação — modo auto */}
      {isAuto && !simple && (
        <div>
          <div className="panel-section-title">Rotação</div>
          <div className="imp-rot-group">
            {[['auto', 'Auto'], ['0', '0°'], ['90', '90°']].map(([val, lbl]) => (
              <button key={val} className={`imp-rot-btn${rotationMode === val ? ' active' : ''}`} onClick={() => setRotationMode(val)}>{lbl}</button>
            ))}
          </div>
        </div>
      )}

      <div className="panel-divider" />

      {/* Resultado */}
      {plan && (
        <div className="imp-result">
          <div className="imp-result-count">
            <span className="imp-count-num">{plan.count}</span>
            <span className="imp-count-label">cópias · {plan.cols}×{plan.rows}{plan.rotated ? ' · 90°' : ''}</span>
          </div>
          <div className="info-list" style={{ marginTop: 10 }}>
            <div className="row">
              <span>{isAuto ? 'Folha' : 'Folha resultante'}</span>
              <span className="mono">{fmt(plan.sheetW)} × {fmt(plan.sheetH)} mm</span>
            </div>
            <div className="row"><span>Aproveitamento</span><span className="mono">{plan.utilization}%</span></div>
          </div>
          {plan.warnings.length > 0 && (
            <div style={{ marginTop: 8 }}>
              {plan.warnings.map((w, i) => (
                <p key={i} style={{ fontSize: 11, color: 'var(--warn, #e8a13c)', margin: '2px 0' }}>⚠ {w}</p>
              ))}
            </div>
          )}
        </div>
      )}

      <div>
        <div className="panel-section-title">Marcas de corte</div>
        <label className="lock-row" style={{ cursor: 'pointer' }}>
          <input type="checkbox" checked={cropMarks} onChange={e => setCropMarks(e.target.checked)} />
          <span style={{ fontSize: 12 }}>Marcas de corte</span>
        </label>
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
        {keepSource && (
          <p style={{ fontSize: 10.5, color: 'var(--accent)', margin: '8px 0 0', lineHeight: 1.5 }}>
            ✓ Este arquivo já tem marcas — elas serão preservadas ao repetir (a folha
            inteira é repetida, sem adicionar marcas novas).
          </p>
        )}
      </div>

      <div className="panel-divider" />

      <div>
        <div className="panel-section-title">Sangria automática</div>
        <label className="lock-row" style={{ cursor: 'pointer' }}>
          <input type="checkbox" checked={autoBleed} onChange={e => setAutoBleed(e.target.checked)} disabled={!state?.pdfjsDoc} />
          <span style={{ fontSize: 12 }}>Puxar sangria por espelhamento antes de repetir</span>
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

      <div className="panel-divider" />

      {genError && (
        <p style={{ fontSize: 11.5, color: 'var(--warn, #e8a13c)', marginBottom: 6 }}>⚠ {genError}</p>
      )}

      <button className="btn-primary" style={{ width: '100%', justifyContent: 'center' }} disabled={!canGenerate} onClick={handleGenerate}>
        {generating ? 'Gerando…' : 'Gerar e visualizar'}
      </button>

      {!state?.pdfBytes && (
        <p style={{ fontSize: 11, color: 'var(--muted)', textAlign: 'center' }}>Disponível apenas para PDFs</p>
      )}

    </div>
  );
}
