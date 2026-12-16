/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
import { useState, useEffect } from 'react';
import { genAsync } from '../../utils/genAsync.js';
import { fmt, boxSizeMm, syncLegacyFromBoxes, computeBleedFromSangria } from '../../utils/geometry.js';

const DEFAULT_SANGRIA = 3; // mm

export default function PanelCaixas({ state, onStateChange, onDrawToggle, drawActive, onNewDoc }) {
  const [pageMode,      setPageMode]      = useState('all');
  const [pgFrom,        setPgFrom]        = useState(1);
  const [pgTo,          setPgTo]          = useState(state?.pages ?? 1);
  const [sangriaLocked, setSangriaLocked] = useState(true);
  const [sangriaAll,    setSangriaAll]    = useState(() => {
    const v = state?.sangria?.top ?? DEFAULT_SANGRIA;
    return String(Math.round(v * 100) / 100);
  });
  const [sangriaSides, setSangriaSides] = useState(() => {
    const s = state?.sangria ?? { top: DEFAULT_SANGRIA, bot: DEFAULT_SANGRIA, left: DEFAULT_SANGRIA, right: DEFAULT_SANGRIA };
    const r = v => String(Math.round(v * 100) / 100);
    return { top: r(s.top), bot: r(s.bot), left: r(s.left), right: r(s.right) };
  });
  const [lockTrim, setLockTrim] = useState(false);
  const [cropping, setCropping] = useState(false);
  const [cropError, setCropError] = useState('');

  useEffect(() => {
    if (state?.pages) setPgTo(state.pages);
  }, [state?.pages]);

  if (!state?.boxes) return null;

  const { boxes, media, mediaRect } = state;
  const sangria = state.sangria ?? { top: DEFAULT_SANGRIA, bot: DEFAULT_SANGRIA, left: DEFAULT_SANGRIA, right: DEFAULT_SANGRIA };
  const f = v => Math.round(v * 10) / 10;

  // ── TrimBox update (valores lidos diretamente do wsState) ─────────────────
  const updateTrim = (field, rawVal) => {
    const v = Math.max(0, parseFloat(rawVal) || 0);
    const newTrim = lockTrim
      ? { top: v, bot: v, left: v, right: v }
      : { ...boxes.trim, [field]: v };
    const newBleed = computeBleedFromSangria(newTrim, sangria);
    const nb = { trim: newTrim, bleed: newBleed };
    onStateChange({ boxes: nb, boxesEdited: true, ...syncLegacyFromBoxes(nb, media, mediaRect) });
  };

  const handleLockTrimToggle = checked => {
    if (checked) {
      const v = Math.max(boxes.trim.top, boxes.trim.bot, boxes.trim.left, boxes.trim.right);
      const newTrim  = { top: v, bot: v, left: v, right: v };
      const newBleed = computeBleedFromSangria(newTrim, sangria);
      const nb = { trim: newTrim, bleed: newBleed };
      onStateChange({ boxes: nb, boxesEdited: true, ...syncLegacyFromBoxes(nb, media, mediaRect) });
    }
    setLockTrim(checked);
  };

  // ── Sangria update ────────────────────────────────────────────────────────
  const applySangria = newSangria => {
    const newBleed = computeBleedFromSangria(boxes.trim, newSangria);
    const nb = { trim: boxes.trim, bleed: newBleed };
    onStateChange({ boxes: nb, sangria: newSangria, boxesEdited: true, ...syncLegacyFromBoxes(nb, media, mediaRect) });
  };

  const updateSangriaAll = rawVal => {
    setSangriaAll(rawVal);
    setSangriaSides({ top: rawVal, bot: rawVal, left: rawVal, right: rawVal });
    const v = Math.max(0, parseFloat(rawVal) || 0);
    applySangria({ top: v, bot: v, left: v, right: v });
  };

  const updateSangriaSide = (side, rawVal) => {
    setSangriaSides(prev => ({ ...prev, [side]: rawVal }));
    const v = Math.max(0, parseFloat(rawVal) || 0);
    applySangria({ ...sangria, [side]: v });
  };

  const handleLockToggle = checked => {
    if (checked) {
      // Travando: usa valor atual de sangriaAll
      const v = Math.max(0, parseFloat(sangriaAll) || 0);
      const ns = { top: v, bot: v, left: v, right: v };
      setSangriaSides({ top: sangriaAll, bot: sangriaAll, left: sangriaAll, right: sangriaAll });
      applySangria(ns);
    } else {
      // Destravando: inicializa os 4 lados com o valor uniform atual
      const r = v => String(Math.round(v * 100) / 100);
      setSangriaSides({ top: r(sangria.top), bot: r(sangria.bot), left: r(sangria.left), right: r(sangria.right) });
    }
    setSangriaLocked(checked);
  };

  // ── Page range ─────────────────────────────────────────────────────────────
  const totalPages = state.pages;
  const selectedPages = (() => {
    const sel = [];
    if (pageMode === 'all') for (let i = 1; i <= totalPages; i++) sel.push(i);
    else if (pageMode === 'odd')  for (let i = 1; i <= totalPages; i += 2) sel.push(i);
    else if (pageMode === 'even') for (let i = 2; i <= totalPages; i += 2) sel.push(i);
    else if (pageMode === 'custom') {
      const from = Math.max(1, pgFrom), to = Math.min(totalPages, pgTo);
      for (let i = from; i <= to; i++) sel.push(i);
    }
    return sel;
  })();

  // ── Dimensões derivadas ────────────────────────────────────────────────────
  const tSize  = boxSizeMm(boxes, media, 'trim');
  const blSize = boxSizeMm(boxes, media, 'bleed');
  const bld = {
    top:   Math.max(0, boxes.trim.top   - boxes.bleed.top),
    bot:   Math.max(0, boxes.trim.bot   - boxes.bleed.bot),
    left:  Math.max(0, boxes.trim.left  - boxes.bleed.left),
    right: Math.max(0, boxes.trim.right - boxes.bleed.right),
  };

  // Aviso: sangria pedida excede o espaço disponível?
  const sangriaWarnSide = ['top', 'bot', 'left', 'right'].find(s => sangria[s] > boxes.trim[s] + 0.05);

  // ── Aplicar corte ──────────────────────────────────────────────────────────
  const canCrop = !!state.pdfBytes && tSize.w > 0.5 && tSize.h > 0.5 && !cropping;

  const handleCrop = async () => {
    if (!canCrop) return;
    setCropError('');
    setCropping(true);
    try {
      const indices = selectedPages.map(p => p - 1); // 0-based
      const bytes   = await genAsync('generateCroppedPDF', state.pdfBytes, state, indices);
      const base    = (state.fileName ?? 'documento').replace(/\.pdf$/i, '');
      onNewDoc(bytes, `${base} — cortado.pdf`);
    } catch (e) {
      console.error('[PDFall Crop] Erro:', e);
      setCropError('Erro ao aplicar corte: ' + (e?.message ?? String(e)));
    } finally {
      setCropping(false);
    }
  };

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="panel-content" id="panel-crop">

      {/* ── TrimBox ──────────────────────────────────────────────────────── */}
      <div>
        <div className="panel-section-title">TrimBox — margens a partir da mídia</div>
        <div className="crop-margin-grid">
          <div className="crop-field full">
            <label>Superior</label>
            <div className="unit-row">
              <input type="number" step="0.1" value={f(boxes.trim.top)}
                onChange={e => updateTrim('top', e.target.value)} />
              <span>mm</span>
            </div>
          </div>
          <div className="crop-field full">
            <label>Inferior</label>
            <div className="unit-row">
              <input type="number" step="0.1" value={f(boxes.trim.bot)}
                onChange={e => updateTrim('bot', e.target.value)} />
              <span>mm</span>
            </div>
          </div>
          <div className="crop-field">
            <label>Esquerda</label>
            <div className="unit-row">
              <input type="number" step="0.1" value={f(boxes.trim.left)}
                onChange={e => updateTrim('left', e.target.value)} />
              <span>mm</span>
            </div>
          </div>
          <div className="crop-field">
            <label>Direita</label>
            <div className="unit-row">
              <input type="number" step="0.1" value={f(boxes.trim.right)}
                onChange={e => updateTrim('right', e.target.value)} />
              <span>mm</span>
            </div>
          </div>
        </div>
        <div className="lock-row" style={{ marginTop: 10 }}>
          <input type="checkbox" id="lock-trim" checked={lockTrim}
            onChange={e => handleLockTrimToggle(e.target.checked)} />
          <label htmlFor="lock-trim">Limitar proporções (margens iguais)</label>
        </div>
        <button
          className={`btn crop-draw-btn${drawActive ? ' primary' : ''}`}
          onClick={onDrawToggle}
        >
          {drawActive ? '✓ Desenhando — arraste no preview' : '✛ Desenhar TrimBox no preview'}
        </button>
      </div>

      <div className="crop-divider" />

      {/* ── Sangria ──────────────────────────────────────────────────────── */}
      <div>
        <div className="panel-section-title">Sangria (extensão além do TrimBox)</div>

        {sangriaLocked ? (
          <div className="crop-field full" style={{ marginTop: 6 }}>
            <label>Todos os lados</label>
            <div className="unit-row">
              <input type="number" step="0.5" min="0" value={sangriaAll}
                onChange={e => updateSangriaAll(e.target.value)} />
              <span>mm</span>
            </div>
          </div>
        ) : (
          <div className="crop-margin-grid" style={{ marginTop: 6 }}>
            <div className="crop-field full">
              <label>Superior</label>
              <div className="unit-row">
                <input type="number" step="0.5" min="0" value={sangriaSides.top}
                  onChange={e => updateSangriaSide('top', e.target.value)} />
                <span>mm</span>
              </div>
            </div>
            <div className="crop-field full">
              <label>Inferior</label>
              <div className="unit-row">
                <input type="number" step="0.5" min="0" value={sangriaSides.bot}
                  onChange={e => updateSangriaSide('bot', e.target.value)} />
                <span>mm</span>
              </div>
            </div>
            <div className="crop-field">
              <label>Esquerda</label>
              <div className="unit-row">
                <input type="number" step="0.5" min="0" value={sangriaSides.left}
                  onChange={e => updateSangriaSide('left', e.target.value)} />
                <span>mm</span>
              </div>
            </div>
            <div className="crop-field">
              <label>Direita</label>
              <div className="unit-row">
                <input type="number" step="0.5" min="0" value={sangriaSides.right}
                  onChange={e => updateSangriaSide('right', e.target.value)} />
                <span>mm</span>
              </div>
            </div>
          </div>
        )}

        <div className="lock-row" style={{ marginTop: 8 }}>
          <input type="checkbox" id="sangria-lock" checked={sangriaLocked}
            onChange={e => handleLockToggle(e.target.checked)} />
          <label htmlFor="sangria-lock">Uniforme (todos os lados iguais)</label>
        </div>

        {sangriaWarnSide && (
          <p className="nup-warn-msg" style={{ marginTop: 6 }}>
            Sangria excede o espaço disponível — limitada ao MediaBox.
          </p>
        )}
      </div>

      <div className="crop-divider" />

      {/* ── Resumo das caixas ─────────────────────────────────────────────── */}
      <div className="box-legend">
        <div className="row l-trim">
          <i /><span>TrimBox</span>
          <span className="val">{fmt(tSize.w)} × {fmt(tSize.h)} mm</span>
        </div>
        <div className="row l-bleed">
          <i /><span>Sangria → BleedBox</span>
          <span className="val">{fmt(blSize.w)} × {fmt(blSize.h)} mm</span>
        </div>
        {(bld.top + bld.bot + bld.left + bld.right) > 0.05 && (
          <div className="row" style={{ paddingLeft: 22, color: 'var(--muted)', fontSize: 11 }}>
            <span>↑{fmt(bld.top)} ↓{fmt(bld.bot)} ←{fmt(bld.left)} →{fmt(bld.right)} mm</span>
          </div>
        )}
        <div className="row l-media">
          <i /><span>Mídia original</span>
          <span className="val">{fmt(media.w)} × {fmt(media.h)} mm</span>
        </div>
      </div>

      <div className="crop-divider" />

      {/* ── Intervalo de páginas ──────────────────────────────────────────── */}
      {totalPages > 1 && (
        <>
          <div>
            <div className="panel-section-title">Intervalo de páginas</div>
            <div className="pages-quick">
              {[['all','Todas'],['odd','Ímpares'],['even','Pares'],['custom','Personalizado']].map(([mode, label]) => (
                <button key={mode} className={pageMode === mode ? 'active' : ''} onClick={() => setPageMode(mode)}>
                  {label}
                </button>
              ))}
            </div>
            {pageMode === 'custom' && (
              <div className="pages-range">
                <span>De</span>
                <input type="number" min="1" max={totalPages} value={pgFrom}
                  onChange={e => setPgFrom(parseInt(e.target.value) || 1)} />
                <span>até</span>
                <input type="number" min="1" max={totalPages} value={pgTo}
                  onChange={e => setPgTo(parseInt(e.target.value) || totalPages)} />
              </div>
            )}
            <div className="pages-sel-info">
              {selectedPages.length === totalPages
                ? `Todas as ${totalPages} páginas`
                : `${selectedPages.length} de ${totalPages} página${totalPages > 1 ? 's' : ''}`}
            </div>
          </div>
          <div className="crop-divider" />
        </>
      )}

      {/* ── Botão Aplicar corte ───────────────────────────────────────────── */}
      <div>
        {!state.pdfBytes && (
          <p className="nup-warn-msg" style={{ marginBottom: 8 }}>
            Arquivo de imagem — o corte gera PDF apenas para arquivos PDF.
          </p>
        )}
        {cropError && (
          <p style={{ fontSize: 11.5, color: 'var(--warn, #e8a13c)', marginBottom: 6 }}>⚠ {cropError}</p>
        )}
        <button
          className="btn-primary"
          style={{ width: '100%', justifyContent: 'center' }}
          disabled={!canCrop}
          onClick={handleCrop}
        >
          {cropping ? 'Aplicando…' : 'OK — Aplicar corte (nova aba)'}
        </button>
        {canCrop && (
          <p style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6, lineHeight: 1.5 }}>
            TrimBox {fmt(tSize.w)} × {fmt(tSize.h)} mm · BleedBox {fmt(blSize.w)} × {fmt(blSize.h)} mm
          </p>
        )}
      </div>

    </div>
  );
}
