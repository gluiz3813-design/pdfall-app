/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Booklet: imposição de caderno (dobra e grampo / saddle-stitch), 2-up a 100%.
// Fiel ao Quite Imposing (validado contra PDF de referência):
// • Folha AUTOMÁTICA (padrão) = 2 × página mais larga + 2×margem, mais alta + 2×margem.
// • Documentos NÃO uniformes são aceitos — cada página usa o próprio tamanho,
//   encostada na lombada e centralizada na vertical.
// • Brancas até múltiplo de 4, creep opcional, marcas de corte estilo QI.

import { useState, useMemo } from 'react';
import { genAsync } from '../../utils/genAsync.js';
import { getAllSheets, hasTrimBox, artSizeMm, sheetSizeMm, calcBookletSpreads, calcBookletSignatures, calcBookletAutoSheet } from '../../imposition/layout.js';
import { prepareArtWithBleed } from '../../imposition/autoBleed.js';

const fmt = n => (Math.round(n * 10) / 10).toFixed(1).replace('.', ',');

export default function PanelBooklet({ state, onNewDoc, simple = false }) {
  const allSheets = useMemo(() => getAllSheets(), []);

  const [sheetMode,  setSheetMode]  = useState('auto');  // 'auto' (QI) | 'manual'
  const [sheetId,    setSheetId]    = useState('sra3');
  const [landscape,  setLandscape]  = useState(true);
  const [margin,     setMargin]     = useState(15);      // QI usa 15 mm na referência
  const [creep,      setCreep]      = useState(0);
  const [cropMarks,  setCropMarks]  = useState(true);
  const [markOffset, setMarkOffset] = useState(3.5);
  const [markLength, setMarkLength] = useState(7.0);
  const [binding,    setBinding]    = useState('saddle');  // 'saddle' (grampo) | 'perfect' (lombada quadrada)
  const [sigPages,   setSigPages]   = useState(16);
  const [sigFill,    setSigFill]    = useState('full');    // último caderno: 'full' | 'mult4'
  const [autoBleed,  setAutoBleed]  = useState(false);
  const [bleedMM,    setBleedMM]    = useState(3);
  const [generating, setGenerating] = useState(false);
  const [error,      setError]      = useState(null);

  const trimDefined = hasTrimBox(state);
  const { artW, artH } = artSizeMm(state);
  const pages = state.pages ?? 0;

  // Tamanhos reais das páginas (para a folha automática e avisos) — vêm do
  // pageBoxes que o analyzer já calculou. Antes relia o PDF inteiro no pdf-lib
  // a cada abertura da aba (travava com arquivos grandes). Mesmo formato
  // ({ page, w, h } do MediaBox, tolerância 0,5 mm) do checkPageUniformity.
  const pageBoxes = state?.pageBoxes;
  const pageInfo = useMemo(() => {
    const pb = pageBoxes ?? [];
    if (!pb.length) return null;
    const sizes = pb.map((p, i) => ({ page: i + 1, w: p.media.w, h: p.media.h }));
    const ref = sizes[0];
    const uniform = sizes.every(x => Math.abs(x.w - ref.w) < 0.5 && Math.abs(x.h - ref.h) < 0.5);
    return { uniform, sizes, maxW: Math.max(...sizes.map(x => x.w), 0), maxH: Math.max(...sizes.map(x => x.h), 0) };
  }, [pageBoxes]);

  const booklet = useMemo(
    () => binding === 'perfect' ? calcBookletSignatures(pages, sigPages, sigFill) : calcBookletSpreads(pages),
    [pages, binding, sigPages, sigFill],
  );

  const m = Number(margin) || 0;

  // Folha efetiva: automática (regra QI, pela maior página) ou manual
  const manualSheet = useMemo(() => {
    const s = allSheets.find(x => x.id === sheetId) ?? allSheets[0];
    return sheetSizeMm(s, landscape);
  }, [allSheets, sheetId, landscape]);

  const auto = useMemo(() => {
    if (pageInfo?.sizes?.length) return calcBookletAutoSheet(pageInfo.sizes, m);
    // fallback antes do scan: usa a arte do estado
    return { sheetW: 2 * artW + 2 * m, sheetH: artH + 2 * m, maxW: artW, maxH: artH };
  }, [pageInfo, m, artW, artH]);

  const sheetW = sheetMode === 'auto' ? auto.sheetW : manualSheet.sheetW;
  const sheetH = sheetMode === 'auto' ? auto.sheetH : manualSheet.sheetH;

  // Encaixe: par pela MAIOR página + margens (no auto cabe por construção)
  const pairW = 2 * auto.maxW, pairH = auto.maxH;
  const fits = sheetMode === 'auto'
    ? true
    : pairW + 2 * m <= sheetW + 0.01 && pairH + 2 * m <= sheetH + 0.01;

  const canGenerate = pages > 0 && fits && !!state?.pdfBytes && !generating;

  const handleGenerate = async () => {
    if (!canGenerate) return;
    setGenerating(true);
    setError(null);
    try {
      let srcBytes = state.pdfBytes, srcState = state;
      let finalW = sheetW, finalH = sheetH;

      if (autoBleed && state.pdfjsDoc) {
        const prep = await prepareArtWithBleed(state.pdfBytes, state.pdfjsDoc, Number(bleedMM) || 3, state);
        srcBytes = prep.bytes;
        srcState = prep.wsState;
        if (sheetMode === 'auto') {
          const { artW: nW, artH: nH } = artSizeMm(srcState);
          const na = calcBookletAutoSheet([{ w: nW, h: nH }], m);
          finalW = na.sheetW; finalH = na.sheetH;
        }
      }

      const bytes = await genAsync('generateBookletPDF', srcBytes, srcState, booklet, {
        sheetW: finalW, sheetH: finalH, margin: m, creep: Number(creep) || 0, cropMarks,
        markOpts: { offsetMm: markOffset, lengthMm: markLength },
      });
      const base = (state.fileName ?? 'documento').replace(/\.pdf$/i, '');
      // Ordem das páginas em cada folha: o Folhear usa para "desmontar" o
      // livreto e mostrar na ordem de leitura (capa, 2–3, 4–5…).
      onNewDoc(bytes, `${base} — Booklet.pdf`, { bookletSpreads: booklet.spreads.map(s => [s.left, s.right]) });
    } catch (err) {
      console.error('[PDFall Booklet]', err);
      setError('Erro ao gerar o booklet: ' + (err?.message ?? err));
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
          <div className="row"><span>Maior página</span><span className="mono">{fmt(auto.maxW)} × {fmt(auto.maxH)} mm</span></div>
          {booklet.blanks > 0 && (
            <div className="row"><span>Brancas a adicionar</span><span className="mono">{booklet.blanks}</span></div>
          )}
          {booklet.signatures && (
            <div className="row"><span>Cadernos</span><span className="mono">{booklet.signatures.length} × {sigPages} págs</span></div>
          )}
          <div className="row"><span>Folhas físicas</span><span className="mono">{booklet.sheetCount}</span></div>
          <div className="row"><span>Páginas de saída</span><span className="mono">{booklet.spreads.length} (frente + verso)</span></div>
        </div>
        {booklet.blanks > 0 && (
          <p style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6 }}>
            {booklet.signatures
              ? `Último caderno completado com ${booklet.blanks} página(s) em branco no final.`
              : `Completado até múltiplo de 4 com ${booklet.blanks} página(s) em branco no final.`}
          </p>
        )}
        {pageInfo && !pageInfo.uniform && (
          <p style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6 }}>
            Páginas de tamanhos variados: cada uma será encostada na lombada e centralizada na vertical pelo próprio tamanho.
          </p>
        )}
      </div>

      <div className="panel-divider" />

      {/* Encadernação */}
      <div>
        <div className="panel-section-title">Encadernação</div>
        <div className="imp-rot-group">
          <button className={`imp-rot-btn${binding === 'saddle' ? ' active' : ''}`} onClick={() => setBinding('saddle')}>Grampo (dobra no meio)</button>
          <button className={`imp-rot-btn${binding === 'perfect' ? ' active' : ''}`} onClick={() => setBinding('perfect')}>Lombada quadrada (cadernos)</button>
        </div>
        {binding === 'perfect' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
            <div className="crop-field"><label htmlFor="bk-sig">Páginas por caderno</label>
            <select id="bk-sig" className="box-select" value={sigPages} onChange={e => setSigPages(Number(e.target.value))}>
              {[4, 8, 12, 16, 20, 24, 28, 32].map(n => <option key={n} value={n}>{n} páginas ({n / 4} folha{n > 4 ? 's' : ''})</option>)}
            </select></div>
            <div className="crop-field"><label htmlFor="bk-fill">Último caderno incompleto</label>
            <select id="bk-fill" className="box-select" value={sigFill} onChange={e => setSigFill(e.target.value)}>
              <option value="full">Completar até o tamanho do caderno</option>
              <option value="mult4">Completar só até múltiplo de 4</option>
            </select></div>
            <p style={{ fontSize: 11, color: 'var(--muted)', margin: 0 }}>
              Cada caderno é dobrado como um livreto próprio e os cadernos são empilhados na ordem. O creep recomeça a cada caderno.
            </p>
          </div>
        )}
      </div>

      <div className="panel-divider" />

      {/* Folha */}
      <div>
        <div className="panel-section-title">Folha de impressão</div>
        {!simple && <div className="imp-rot-group" style={{ marginBottom: 8 }}>
          <button className={`imp-rot-btn${sheetMode === 'auto' ? ' active' : ''}`} onClick={() => setSheetMode('auto')}>Automática (2 páginas lado a lado)</button>
          <button className={`imp-rot-btn${sheetMode === 'manual' ? ' active' : ''}`} onClick={() => setSheetMode('manual')}>Escolher formato</button>
        </div>}

        {sheetMode === 'manual' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <select className="box-select" value={sheetId} onChange={e => setSheetId(e.target.value)}>
              {allSheets.map(s => <option key={s.id} value={s.id}>{s.name} — {s.w} × {s.h} mm</option>)}
            </select>
            <label className="lock-row" style={{ cursor: 'pointer' }}>
              <input type="checkbox" checked={landscape} onChange={e => setLandscape(e.target.checked)} />
              <span style={{ fontSize: 12 }}>Paisagem</span>
            </label>
          </div>
        )}

        <div className="info-list" style={{ marginTop: 8 }}>
          <div className="row"><span>Folha resultante</span><span className="mono">{fmt(sheetW)} × {fmt(sheetH)} mm</span></div>
          <div className="row"><span>Par 2-up (maior pág.)</span><span className="mono">{fmt(pairW)} × {fmt(pairH)} mm</span></div>
        </div>
        {!fits && (
          <p style={{ fontSize: 11, color: 'var(--warn, #e8a13c)', marginTop: 6 }}>
            ⚠ O par ({fmt(pairW)} × {fmt(pairH)} mm) + margens não cabe nesta folha. O booklet é sempre 100% — escolha uma folha maior, reduza a margem ou use a folha automática.
          </p>
        )}
      </div>

      <div className="panel-divider" />

      {/* Ajustes */}
      <div>
        <div className="panel-section-title">Ajustes</div>
        <div className="crop-margin-grid">
          <div className="crop-field">
            <label>Margem da folha</label>
            <div className="unit-row">
              <input type="number" min="0" step="0.5" value={margin}
                     onChange={e => { const v = parseFloat(e.target.value); setMargin(isNaN(v) || v < 0 ? 0 : v); }} />
              <span>mm</span>
            </div>
          </div>
          {!simple && <div className="crop-field">
            <label>Creep (lombada)</label>
            <div className="unit-row">
              <input type="number" min="0" step="0.1" value={creep}
                     onChange={e => { const v = parseFloat(e.target.value); setCreep(isNaN(v) || v < 0 ? 0 : v); }} />
              <span>mm</span>
            </div>
          </div>}
        </div>
        {!simple && <p style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6 }}>
          Creep desloca o conteúdo das folhas internas em direção à lombada para compensar a espessura do papel. Padrão 0.
        </p>}
        <label className="lock-row" style={{ cursor: 'pointer', marginTop: 8 }}>
          <input type="checkbox" checked={cropMarks} onChange={e => setCropMarks(e.target.checked)} />
          <span style={{ fontSize: 12 }}>Marcas de corte e dobra</span>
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
      </div>

      <div className="panel-divider" />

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
            Espelha as bordas da arte para criar a sangria antes de montar o booklet. Requer renderização da página.
          </p>
        )}
      </div>

      <div className="panel-divider" />

      {error && <p style={{ fontSize: 11.5, color: 'var(--warn, #e8a13c)' }}>⚠ {error}</p>}

      <button className="btn-primary" style={{ width: '100%', justifyContent: 'center' }} disabled={!canGenerate} onClick={handleGenerate}>
        {generating ? 'Gerando…' : 'Gerar booklet'}
      </button>

      {!state?.pdfBytes && (
        <p style={{ fontSize: 11, color: 'var(--muted)', textAlign: 'center' }}>Disponível apenas para PDFs</p>
      )}

    </div>
  );
}
