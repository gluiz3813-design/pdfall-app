/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Corte e empilha (cut & stack): distribui as páginas em pilhas de posição,
// de modo que após cortar a prancheta as pilhas fiquem em sequência
// (página 1 sobre a 2, sobre a 3…) — para blocos, talões e apostilas coladas.
// Grade/geometria idênticas à Imposição; muda apenas o mapeamento página↔célula.

import { useState, useMemo } from 'react';
import { genAsync } from '../../utils/genAsync.js';
import { getAllSheets, hasTrimBox, artSizeMm, calcImpositionPlan } from '../../imposition/layout.js';
import { prepareArtWithBleed } from '../../imposition/autoBleed.js';

const fmt = n => (Math.round(n * 10) / 10).toFixed(1).replace('.', ',');

const STANDARD_IDS = ['a6', 'a5', 'a4', 'letter', 'legal', 'a3', 'sra3', 'sr33', '33x48', '47x66', '66x96'];

export default function PanelCorte({ state, onNewDoc }) {
  const allSheets = useMemo(() => [
    ...getAllSheets().filter(s => STANDARD_IDS.includes(s.id)),
    { id: 'custom', name: 'Personalizado', w: null, h: null },
  ], []);

  const [sheetId,     setSheetId]     = useState('sra3');
  const [customW,     setCustomW]     = useState('320');
  const [customH,     setCustomH]     = useState('450');
  const [orientation, setOrientation] = useState('best');
  const [userCols,    setUserCols]    = useState(0);
  const [userRows,    setUserRows]    = useState(0);
  const [gap,         setGap]         = useState(5);
  const [margin,      setMargin]      = useState(7);
  const [cropMarks,   setCropMarks]   = useState(true);
  const [markOffset,  setMarkOffset]  = useState(3.5);
  const [markLength,  setMarkLength]  = useState(7.0);
  const [duplex,      setDuplex]      = useState(false);
  const [flipEdge,    setFlipEdge]    = useState('long');
  const [autoBleed,   setAutoBleed]   = useState(false);
  const [bleedMM,     setBleedMM]     = useState(3);
  const [generating,  setGenerating]  = useState(false);
  const [genError,    setGenError]    = useState('');

  const trimDefined = hasTrimBox(state);
  const { artW, artH } = artSizeMm(state);
  const pages = state.pages ?? 0;
  const isCustom = sheetId === 'custom';

  const sheetObj = useMemo(() => {
    if (isCustom) return { id: 'custom', name: 'Personalizado', w: parseFloat(customW) || 0, h: parseFloat(customH) || 0 };
    return getAllSheets().find(s => s.id === sheetId) ?? { id: 'sra3', name: 'SRA3', w: 320, h: 450 };
  }, [isCustom, sheetId, customW, customH]);

  const plan = useMemo(() => {
    if (!state?.pdfBytes || !sheetObj.w || !sheetObj.h) return null;
    try {
      return calcImpositionPlan(state, {
        sheet: sheetObj, orientation,
        cols: userCols, rows: userRows,
        gap: Number(gap) || 0, margin: Number(margin) || 0,
      });
    } catch (e) {
      console.error('[PDFall Corte e empilha] plano:', e);
      return null;
    }
  }, [state, sheetObj, orientation, userCols, userRows, gap, margin]);

  const unitCount  = duplex ? Math.ceil(pages / 2) : pages;   // itens (F+V = 1 item)
  const sheetCount = plan && plan.count > 0 ? Math.ceil(unitCount / plan.count) : 0;
  const canGenerate = !!plan && plan.count > 0 && pages > 0 && !!state?.pdfBytes && !generating;

  const handleGenerate = async () => {
    if (!canGenerate) return;
    setGenError('');
    setGenerating(true);
    try {
      let srcBytes = state.pdfBytes, srcState = state, usePlan = plan;

      if (autoBleed && state.pdfjsDoc) {
        const prep = await prepareArtWithBleed(state.pdfBytes, state.pdfjsDoc, Number(bleedMM) || 3, state);
        srcBytes = prep.bytes;
        srcState = prep.wsState;
        usePlan = calcImpositionPlan(srcState, {
          sheet: sheetObj, orientation,
          cols: userCols, rows: userRows,
          gap: Number(gap) || 0, margin: Number(margin) || 0,
        });
      }

      const bytes = await genAsync('generateCutStackPDF', srcBytes, srcState, usePlan, {
        cropMarks, duplex, flipEdge,
        markOpts: { offsetMm: markOffset, lengthMm: markLength },
      });
      const base  = (state.fileName ?? 'documento').replace(/\.pdf$/i, '');
      onNewDoc(bytes, `${base} — Corte e empilha${duplex ? ' FV' : ''}.pdf`);
    } catch (err) {
      console.error('[PDFall Corte e empilha]', err);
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

      {/* Documento */}
      <div>
        <div className="panel-section-title">Documento</div>
        <div className="info-list">
          <div className="row"><span>Páginas</span><span className="mono">{pages}</span></div>
          <div className="row"><span>Corte</span><span className="mono">{fmt(artW)} × {fmt(artH)} mm</span></div>
        </div>
      </div>

      <div className="panel-divider" />

      {/* Folha */}
      <div>
        <div className="panel-section-title">Folha de impressão</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <select className="box-select" value={sheetId} onChange={e => setSheetId(e.target.value)}>
            {allSheets.map(s => (
              <option key={s.id} value={s.id}>{s.w ? `${s.name} — ${s.w} × ${s.h} mm` : s.name}</option>
            ))}
          </select>
          {isCustom && (
            <div className="crop-margin-grid">
              <div className="crop-field">
                <label>Largura</label>
                <div className="unit-row"><input type="text" inputMode="decimal" value={customW} onChange={e => setCustomW(e.target.value)} /><span>mm</span></div>
              </div>
              <div className="crop-field">
                <label>Altura</label>
                <div className="unit-row"><input type="text" inputMode="decimal" value={customH} onChange={e => setCustomH(e.target.value)} /><span>mm</span></div>
              </div>
            </div>
          )}
          <div className="imp-rot-group">
            {[['tall', 'Retrato'], ['wide', 'Paisagem'], ['best', 'Melhor encaixe']].map(([val, lbl]) => (
              <button key={val} className={`imp-rot-btn${orientation === val ? ' active' : ''}`} onClick={() => setOrientation(val)}>{lbl}</button>
            ))}
          </div>
        </div>
      </div>

      <div className="panel-divider" />

      {/* Grade e espaçamento */}
      <div>
        <div className="panel-section-title">Grade (0 = automático)</div>
        <div className="crop-margin-grid">
          <div className="crop-field">
            <label>Máx. colunas</label>
            <div className="unit-row"><input type="number" min="0" step="1" value={userCols} onChange={e => { const v = parseInt(e.target.value); setUserCols(isNaN(v) || v < 0 ? 0 : v); }} /><span>col</span></div>
          </div>
          <div className="crop-field">
            <label>Máx. linhas</label>
            <div className="unit-row"><input type="number" min="0" step="1" value={userRows} onChange={e => { const v = parseInt(e.target.value); setUserRows(isNaN(v) || v < 0 ? 0 : v); }} /><span>lin</span></div>
          </div>
          <div className="crop-field">
            <label>Gap entre artes</label>
            <div className="unit-row"><input type="number" min="0" step="0.5" value={gap} onChange={e => { const v = parseFloat(e.target.value); setGap(isNaN(v) || v < 0 ? 0 : v); }} /><span>mm</span></div>
          </div>
          <div className="crop-field">
            <label>Margem da folha</label>
            <div className="unit-row"><input type="number" min="0" step="0.5" value={margin} onChange={e => { const v = parseFloat(e.target.value); setMargin(isNaN(v) || v < 0 ? 0 : v); }} /><span>mm</span></div>
          </div>
        </div>
        <label className="lock-row" style={{ cursor: 'pointer', marginTop: 8 }}>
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
        <label className="lock-row" style={{ cursor: 'pointer', marginTop: 6 }}>
          <input type="checkbox" checked={duplex} onChange={e => setDuplex(e.target.checked)} />
          <span style={{ fontSize: 12 }}>Documento frente e verso (páginas alternadas 1F, 1V, 2F, 2V…)</span>
        </label>
        {duplex && (
          <div style={{ marginTop: 8 }}>
            <div className="panel-section-title">Viragem na impressão</div>
            <div className="imp-rot-group">
              <button className={`imp-rot-btn${flipEdge === 'long' ? ' active' : ''}`} onClick={() => setFlipEdge('long')}>Borda longa</button>
              <button className={`imp-rot-btn${flipEdge === 'short' ? ' active' : ''}`} onClick={() => setFlipEdge('short')}>Borda curta</button>
            </div>
            <p style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6 }}>
              O verso de cada prancha é montado espelhado conforme a viragem, para frente e verso de cada peça casarem após o corte. Na dúvida, borda longa é o padrão da maioria das impressoras.
            </p>
          </div>
        )}
      </div>

      <div className="panel-divider" />

      {/* Resultado */}
      {plan && (
        <div className="imp-result">
          <div className="imp-result-count">
            <span className="imp-count-num">{plan.count}</span>
            <span className="imp-count-label">posições · {plan.cols}×{plan.rows}</span>
          </div>
          <div className="info-list" style={{ marginTop: 10 }}>
            <div className="row"><span>Folha</span><span className="mono">{fmt(plan.sheetW)} × {fmt(plan.sheetH)} mm</span></div>
            <div className="row"><span>Folhas (altura da pilha)</span><span className="mono">{sheetCount}</span></div>
            <div className="row"><span>Aproveitamento</span><span className="mono">{plan.utilization}%</span></div>
          </div>
          {sheetCount > 0 && (
            <p style={{ fontSize: 11, color: 'var(--muted)', marginTop: 8 }}>
              {duplex
                ? `${unitCount} peça(s) F/V · ${sheetCount} prancha(s) físicas · ${sheetCount * 2} páginas de saída (frente, verso, …). Após o corte, cada pilha tem as peças em sequência com frente e verso casados.`
                : `Após o corte: ${plan.count} pilha(s) de ${sheetCount} folha(s). Empilhadas na ordem visual (esq→dir, cima→baixo), reconstituem as páginas 1–${pages} em sequência.`}
            </p>
          )}
          {plan.warnings.length > 0 && plan.warnings.map((w, i) => (
            <p key={i} style={{ fontSize: 11, color: 'var(--warn, #e8a13c)', margin: '4px 0 0' }}>⚠ {w}</p>
          ))}
        </div>
      )}

      {/* Sangria automática */}
      <div>
        <div className="panel-section-title">Sangria automática</div>
        <label className="lock-row" style={{ cursor: 'pointer' }}>
          <input type="checkbox" checked={autoBleed} onChange={e => setAutoBleed(e.target.checked)} />
          <span style={{ fontSize: 12 }}>Adicionar sangria antes de gerar</span>
        </label>
        {autoBleed && (
          <div className="crop-field" style={{ marginTop: 8 }}>
            <label>Sangria por lado</label>
            <div className="unit-row">
              <input type="number" min="0.5" max="20" step="0.5" value={bleedMM}
                onChange={e => { const v = parseFloat(e.target.value); setBleedMM(isNaN(v) || v < 0 ? 3 : v); }} />
              <span>mm</span>
            </div>
          </div>
        )}
        {autoBleed && (
          <p style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6 }}>
            Espelha as bordas da arte para criar a sangria antes de distribuir na folha. Requer renderização da página.
          </p>
        )}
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
