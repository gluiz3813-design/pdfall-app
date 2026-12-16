/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
import { useState, useEffect } from 'react';
import { fmt, sangriaFromBoxes } from '../../utils/geometry.js';
import { preflightAsync, composePdf, partsFromState, hasPendingPageOps } from '../../utils/docOps.js';
import { joinPagePairs, numberPages, pageLabel, applyMasks } from '../../utils/pageUtils.js';
import { ensurePdfLibs } from '../../lib/pdfLibs.js';
import { stripRegistrationMarks } from '../../utils/pdfStripMarks.js';

const METHOD_LABELS = {
  boxes:       'Boxes do PDF · alta confiança',
  marks:       'Marcas de corte · média confiança',
  imposed:     'Folha montada · mantida como está',
  marks_multi: 'Marcas de corte · múltiplas detectadas',
  custom:      'Personalizado · definido pelo usuário',
};

const POSITIONS = [
  ['bc', 'Embaixo, centro'], ['br', 'Embaixo, direita'], ['bl', 'Embaixo, esquerda'],
  ['tc', 'Em cima, centro'], ['tr', 'Em cima, direita'], ['tl', 'Em cima, esquerda'],
];

export default function PanelArquivo({
  state, onNewDoc, onStateChange, onInsertBlank,
  maskActive = false, onMaskToggle, maskRects = [], onMaskUndo, onMaskClear,
}) {
  const [preflight,  setPreflight]  = useState(null);
  const [scanning,   setScanning]   = useState(false);
  const [stripping,  setStripping]  = useState(false);
  const [blankCount, setBlankCount] = useState(1);
  const [blankWhere, setBlankWhere] = useState('end');
  const [coverAlone, setCoverAlone] = useState(true);
  const [numOpen,    setNumOpen]    = useState(false);
  const [num, setNum] = useState({
    prefix: '', start: '1', suffix: '', position: 'bc', mirror: false,
    offXmm: 0, offYmm: 8, sizePt: 9, which: 'all', color: 'black',
  });
  const [maskWhich,  setMaskWhich]  = useState('all');
  const [working,    setWorking]    = useState(null);   // 'join' | 'number' | 'mask'
  const [opError,    setOpError]    = useState(null);
  const setN = (k, v) => setNum(o => ({ ...o, [k]: v }));

  useEffect(() => {
    if (!state?.pdfBytes) { setPreflight(null); return; }
    setPreflight(null);
    setScanning(true);
    preflightAsync(state.pdfBytes)
      .then(result => { setPreflight(result); setScanning(false); })
      .catch(() => setScanning(false));
  }, [state?.pdfBytes]);

  const handleStripMarks = async () => {
    if (!state?.pdfBytes || stripping) return;
    setStripping(true);
    try {
      const cleanedBytes = await stripRegistrationMarks(state.pdfBytes);
      const base = (state.fileName ?? 'documento').replace(/\.pdf$/i, '');
      onNewDoc(cleanedBytes, `${base} — sem marcas.pdf`);
    } catch (err) {
      console.error('[PDFall strip marks]', err);
    } finally {
      setStripping(false);
    }
  };

  // Bytes como o usuário vê (ordem e giros pendentes aplicados).
  const visibleBytes = async () => {
    await ensurePdfLibs();
    return hasPendingPageOps(state)
      ? composePdf(partsFromState(state), { self: state.pdfBytes })
      : state.pdfBytes;
  };
  const baseName = () => (state.fileName ?? 'documento').replace(/\.pdf$/i, '');

  const handleReverse = () => {
    const n = state.pages ?? 0;
    const order = state.pageOrder?.length === n ? state.pageOrder : Array.from({ length: n }, (_, i) => i + 1);
    onStateChange?.({ pageOrder: [...order].reverse() });
  };

  const runUtil = async (kind, fn, suffix) => {
    if (working) return;
    setWorking(kind); setOpError(null);
    try {
      const out = await fn(await visibleBytes());
      onNewDoc(out, `${baseName()} — ${suffix}.pdf`);
    } catch (err) {
      console.error('[PDFall páginas]', err);
      setOpError('Não foi possível concluir: ' + (err?.message ?? err));
    } finally { setWorking(null); }
  };

  if (!state) return null;

  // Sangria por lado: com lados diferentes (ex.: sem lombada) a média enganava.
  const sides = state.boxes ? sangriaFromBoxes(state.boxes) : null;
  const uneven = sides && Math.max(sides.left, sides.right, sides.top, sides.bot) - Math.min(sides.left, sides.right, sides.top, sides.bot) > 0.05;
  const bleedLabel = uneven
    ? `esq ${fmt(sides.left)} · dir ${fmt(sides.right)} · sup ${fmt(sides.top)} · inf ${fmt(sides.bot)} mm`
    : `${fmt(state.bleed)} mm/lado`;

  const warnStyle = { color: 'var(--warn, #e8a13c)' };

  return (
    <div className="panel-content" id="panel-arquivo">
      <div>
        <div className="panel-section-title">Arquivo</div>
        <div className="info-list">
          <div className="row"><span>Nome</span><span title={state.fileName}>{state.fileName}</span></div>
          <div className="row"><span>Páginas</span><span>{state.pages}</span></div>
          {state.fileType === 'image' && (
            <div className="row">
              <span>Resolução</span>
              <span className="mono">{state.imageDpi} DPI · {state.imagePx?.w}×{state.imagePx?.h}px</span>
            </div>
          )}
          <div className="row"><span>Arquivo</span><span className="mono">{fmt(state.media.w)} × {fmt(state.media.h)} mm</span></div>
          <div className="row"><span>Formato fechado</span><span className="mono">{fmt(state.trim.w)} × {fmt(state.trim.h)} mm</span></div>
          <div className="row"><span>Sangria</span><span className="mono">{bleedLabel}</span></div>
          <div className="row"><span>Detecção</span><span>{METHOD_LABELS[state.method] || '—'}</span></div>
        </div>
      </div>

      {state.pdfBytes && (
        <>
          <div className="panel-divider" />
          <div className="page-utils">
            <div className="panel-section-title">Páginas</div>

            <button className="btn" style={{ width: '100%' }} onClick={handleReverse} disabled={!onStateChange || (state.pages ?? 0) < 2}>
              Inverter a ordem das páginas
            </button>

            <div className="page-util">
              <div className="crop-margin-grid">
                <div className="crop-field">
                  <label htmlFor="pu-blank-n">Páginas em branco</label>
                  <div className="unit-row">
                    <input id="pu-blank-n" type="number" min="1" max="500" value={blankCount}
                      disabled={blankWhere === 'mult4'} onChange={e => setBlankCount(e.target.value)} />
                    <span>págs</span>
                  </div>
                </div>
                <div className="crop-field">
                  <label htmlFor="pu-blank-w">Onde</label>
                  <select id="pu-blank-w" className="box-select" value={blankWhere} onChange={e => setBlankWhere(e.target.value)}>
                    <option value="end">No fim</option>
                    <option value="start">No início</option>
                    <option value="after">Depois da pág. {state.curPage ?? 1}</option>
                    <option value="mult4">Completar até múltiplo de 4</option>
                  </select>
                </div>
              </div>
              <button className="btn" style={{ width: '100%' }} disabled={!onInsertBlank}
                onClick={() => onInsertBlank?.({ count: Number(blankCount) || 1, where: blankWhere, afterPos: state.curPage ?? 1 })}>
                Inserir páginas em branco
              </button>
            </div>

            <div className="page-util">
              <label className="lock-row" style={{ cursor: 'pointer' }}>
                <input type="checkbox" checked={coverAlone} onChange={e => setCoverAlone(e.target.checked)} />
                <span style={{ fontSize: 12 }}>Capa sozinha (pares a partir da pág. 2)</span>
              </label>
              <button className="btn" style={{ width: '100%' }} disabled={!!working || (state.pages ?? 0) < 2}
                onClick={() => runUtil('join', b => joinPagePairs(b, { coverAlone }), 'páginas duplas')}>
                {working === 'join' ? 'Juntando…' : 'Juntar em páginas duplas'}
              </button>
              <p className="page-util-hint">Une as páginas lado a lado, sem mudar margens nem escala. Abre em uma aba nova.</p>
            </div>

            <div className="page-util">
              <button className="btn" style={{ width: '100%' }} aria-expanded={numOpen} onClick={() => setNumOpen(o => !o)}>
                Numerar páginas {numOpen ? '▴' : '▾'}
              </button>
              {numOpen && (
                <div className="page-util-form">
                  <div className="crop-margin-grid page-util-3">
                    <div className="crop-field"><label htmlFor="pu-pre">Texto antes</label>
                      <input id="pu-pre" type="text" value={num.prefix} placeholder="Pág. " onChange={e => setN('prefix', e.target.value)} /></div>
                    <div className="crop-field"><label htmlFor="pu-start">1º número</label>
                      <input id="pu-start" type="text" inputMode="numeric" value={num.start} onChange={e => setN('start', e.target.value.replace(/\D/g, ''))} /></div>
                    <div className="crop-field"><label htmlFor="pu-suf">Texto depois</label>
                      <input id="pu-suf" type="text" value={num.suffix} onChange={e => setN('suffix', e.target.value)} /></div>
                  </div>
                  <div className="crop-field"><label htmlFor="pu-pos">Posição</label>
                    <select id="pu-pos" className="box-select" value={num.position} onChange={e => setN('position', e.target.value)}>
                      {POSITIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select></div>
                  <div className="crop-margin-grid page-util-3">
                    <div className="crop-field"><label htmlFor="pu-ox">Da lateral</label>
                      <div className="unit-row"><input id="pu-ox" type="number" step="0.5" value={num.offXmm} onChange={e => setN('offXmm', e.target.value)} /><span>mm</span></div></div>
                    <div className="crop-field"><label htmlFor="pu-oy">Da borda</label>
                      <div className="unit-row"><input id="pu-oy" type="number" step="0.5" value={num.offYmm} onChange={e => setN('offYmm', e.target.value)} /><span>mm</span></div></div>
                    <div className="crop-field"><label htmlFor="pu-sz">Tamanho</label>
                      <div className="unit-row"><input id="pu-sz" type="number" min="4" max="72" value={num.sizePt} onChange={e => setN('sizePt', e.target.value)} /><span>pt</span></div></div>
                  </div>
                  <div className="crop-margin-grid">
                    <div className="crop-field"><label htmlFor="pu-which">Páginas</label>
                      <select id="pu-which" className="box-select" value={num.which} onChange={e => setN('which', e.target.value)}>
                        <option value="all">Todas</option><option value="odd">Só ímpares</option><option value="even">Só pares</option>
                      </select></div>
                    <div className="crop-field"><label htmlFor="pu-color">Cor</label>
                      <select id="pu-color" className="box-select" value={num.color} onChange={e => setN('color', e.target.value)}>
                        <option value="black">Preto (K 100)</option><option value="registration">Registro (todas as chapas)</option>
                      </select></div>
                  </div>
                  <label className="lock-row" style={{ cursor: 'pointer' }}>
                    <input type="checkbox" checked={num.mirror} onChange={e => setN('mirror', e.target.checked)} />
                    <span style={{ fontSize: 12 }}>Espelhar nas pares (número sempre no lado de fora)</span>
                  </label>
                  <p className="page-util-hint">
                    Exemplo: <span className="mono">{pageLabel(Number(num.start) || 0, num)}</span>, <span className="mono">{pageLabel((Number(num.start) || 0) + 1, num)}</span>…
                    {' '}Zeros à esquerda são mantidos (0098 → 0099 → 0100). Medido a partir do formato final; fonte embutida no arquivo.
                  </p>
                  <button className="btn primary" style={{ width: '100%' }} disabled={!!working}
                    onClick={() => runUtil('number', async b => {
                      // Fonte embutida (subconjunto): passa em preflight, ao contrário da Helvetica base.
                      const [{ default: fontkit }, fontBytes] = await Promise.all([
                        import('@pdf-lib/fontkit'),
                        fetch('/vendor/fonts/LiberationSans-Regular.ttf').then(r => r.arrayBuffer()),
                      ]);
                      return numberPages(b, {
                        ...num, offXmm: Number(num.offXmm) || 0, offYmm: Number(num.offYmm) || 0, sizePt: Number(num.sizePt) || 9,
                        fontkit, fontBytes,
                      });
                    }, 'numerado')}>
                    {working === 'number' ? 'Numerando…' : 'Numerar em uma aba nova'}
                  </button>
                </div>
              )}
            </div>
            {onMaskToggle && (
              <div className="page-util">
                <button className={`btn${maskActive ? ' primary' : ''}`} style={{ width: '100%' }} aria-pressed={maskActive} onClick={onMaskToggle}>
                  {maskActive ? '✓ Desenhando — arraste na prévia' : 'Cobrir área com máscara branca'}
                </button>
                {(maskActive || maskRects.length > 0) && (
                  <>
                    <div className="crop-margin-grid">
                      <div className="crop-field"><label htmlFor="pu-mask-w">Aplicar em</label>
                        <select id="pu-mask-w" className="box-select" value={maskWhich} onChange={e => setMaskWhich(e.target.value)}>
                          <option value="all">Todas as páginas</option>
                          <option value="current">Só na pág. {state.curPage ?? 1}</option>
                          <option value="odd">Só ímpares</option>
                          <option value="even">Só pares</option>
                        </select></div>
                      <div className="crop-field"><label>Áreas</label>
                        <div className="page-util-row">
                          <span className="mono">{maskRects.length}</span>
                          <button className="btn" disabled={!maskRects.length} onClick={onMaskUndo}>Desfazer</button>
                          <button className="btn" disabled={!maskRects.length} onClick={onMaskClear}>Limpar</button>
                        </div></div>
                    </div>
                    <button className="btn primary" style={{ width: '100%' }} disabled={!maskRects.length || !!working}
                      onClick={() => runUtil('mask', b => applyMasks(b, maskRects, { which: maskWhich, current: state.curPage ?? 1 }), 'com máscara')}>
                      {working === 'mask' ? 'Aplicando…' : 'Aplicar máscara em uma aba nova'}
                    </button>
                  </>
                )}
                <p className="page-util-hint">Cobre numeração antiga, carimbos ou textos com branco, no mesmo lugar das páginas escolhidas. O contorno vermelho só aparece na tela.</p>
              </div>
            )}
            {opError && <p className="page-util-hint" style={{ color: 'var(--red)' }} role="alert">{opError}</p>}
          </div>
        </>
      )}

      {state.fileType !== 'image' && (
        <>
          <div className="panel-divider" />
          <div>
            <div className="panel-section-title">Preflight</div>
            {scanning && (
              <p style={{ fontSize: 11.5, color: 'var(--muted)' }}>Verificando…</p>
            )}
            {preflight && (
              <div className="info-list">
                {preflight.colorLabel && (
                  <div className="row">
                    <span>Cores</span>
                    <span style={preflight.colorWarn ? warnStyle : {}}>
                      {preflight.colorLabel}
                    </span>
                  </div>
                )}
                <div className="row">
                  <span>Fontes</span>
                  <span style={preflight.fontWarn ? warnStyle : {}}>
                    {preflight.fontLabel}
                  </span>
                </div>
              </div>
            )}
            {preflight?.colorWarn && (
              <p style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6, lineHeight: 1.5 }}>
                Cores RGB podem sofrer desvio de tonalidade na impressão offset CMYK. Verifique com a gráfica.
              </p>
            )}
            {preflight?.fontWarn && (
              <p style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6, lineHeight: 1.5 }}>
                Fontes não embutidas podem ser substituídas pela gráfica. Exporte o PDF com "incorporar todas as fontes" ou converta para curvas na origem (Illustrator / InDesign).
              </p>
            )}
            {preflight?.hasRegistration && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginTop: 6 }}>
                  <span style={{ color: 'var(--muted)', fontSize: 11.5, flexShrink: 0 }}>Marcas spot</span>
                  <span style={{ color: 'var(--warn, #e8a13c)', textAlign: 'right' }}>Registration detectado</span>
                </div>
                <p style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4, lineHeight: 1.5 }}>
                  O arquivo contém marcas de corte na cor spot Registration. Ao impor, essas marcas podem aparecer sobrepostas à arte.
                </p>
                {onNewDoc && (
                  <button
                    className="btn"
                    style={{ marginTop: 8, width: '100%', fontSize: 12 }}
                    disabled={stripping}
                    onClick={handleStripMarks}
                  >
                    {stripping ? 'Removendo…' : 'Remover marcas Registration'}
                  </button>
                )}
                {onNewDoc && !stripping && (
                  <p style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 4 }}>
                    Gera um novo documento sem as marcas spot. Use esse novo arquivo para a imposição.
                  </p>
                )}
              </>
            )}
          </div>
        </>
      )}

    </div>
  );
}
