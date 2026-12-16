/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Mini-tour de boas-vindas às "Ferramentas". Auto-contido: sem biblioteca externa.
// Cada passo pode ancorar num elemento (via seletor). Se o elemento existir, abre um
// holofote (spotlight) sobre ele e posiciona o balão ao lado; se não existir, mostra o
// balão centralizado. Recalcula em resize/scroll. Fecha ao terminar ou pular.
import { useState, useRef, useLayoutEffect, useEffect, useCallback } from 'react';

const PAD = 8;         // respiro do holofote ao redor do alvo
const TIP_W = 320;     // largura máxima do balão (encolhe em telas estreitas)
const GAP = 14;        // distância entre alvo e balão
const MARGIN = 12;     // margem mínima da viewport

function measure(selector) {
  if (!selector) return null;
  try {
    const el = document.querySelector(selector);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return null;
    return { top: r.top, left: r.left, width: r.width, height: r.height };
  } catch { return null; }
}

export default function TourOverlay({ steps, onDone, onStep }) {
  const [i, setI] = useState(0);
  const [rect, setRect] = useState(null);
  const [tipSize, setTipSize] = useState({ w: TIP_W, h: 200 });
  const [tick, setTick] = useState(0);   // força recálculo em resize
  const tipRef = useRef(null);
  const step = steps[i];
  const last = i === steps.length - 1;

  // Efeito colateral por passo (ex.: trocar de aba para mostrar a ferramenta).
  // Roda ANTES de medir, e a medição é reagendada logo em seguida.
  useEffect(() => {
    onStep?.(steps[i], i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i]);

  const recalc = useCallback(() => {
    setRect(measure(step?.selector));
  }, [step]);

  useLayoutEffect(() => {
    recalc();
    // Remede no próximo frame — cobre trocas de aba/layout que assentam depois.
    const raf = requestAnimationFrame(recalc);
    const onChange = () => { recalc(); setTick(t => t + 1); };
    window.addEventListener('resize', onChange);
    window.addEventListener('scroll', onChange, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onChange);
      window.removeEventListener('scroll', onChange, true);
    };
  }, [recalc]);

  // Mede o tamanho REAL do balão (varia com o texto e a largura da tela) para
  // prendê-lo dentro da viewport. Sem isto, telas baixas (notebook) cortavam.
  useLayoutEffect(() => {
    const el = tipRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setTipSize(prev =>
      Math.abs(prev.w - r.width) > 1 || Math.abs(prev.h - r.height) > 1
        ? { w: r.width, h: r.height }
        : prev);
  }, [i, rect, tick, tipSize.w]);

  if (!step) return null;

  const next = () => (last ? onDone() : setI(n => n + 1));
  const prev = () => setI(n => Math.max(0, n - 1));

  // Posição do holofote (com respiro) e do balão.
  const vw = window.innerWidth, vh = window.innerHeight;
  const tw = Math.min(TIP_W, vw - MARGIN * 2);          // largura responsiva
  const th = Math.min(tipSize.h, vh - MARGIN * 2);       // altura medida, limitada
  let holo = null, tip;

  const clampY = y => Math.max(MARGIN, Math.min(y, vh - th - MARGIN));
  const clampX = x => Math.max(MARGIN, Math.min(x, vw - tw - MARGIN));

  if (rect) {
    holo = {
      top: rect.top - PAD,
      left: rect.left - PAD,
      width: rect.width + PAD * 2,
      height: rect.height + PAD * 2,
    };
    // Prefere abaixo do alvo; se não couber, acima; sempre preso à viewport.
    const belowY = holo.top + holo.height + GAP;
    const aboveY = holo.top - GAP - th;
    const fitsBelow = belowY + th <= vh - MARGIN;
    const top = fitsBelow ? belowY : (aboveY >= MARGIN ? aboveY : belowY);
    tip = { top: clampY(top), left: clampX(rect.left + rect.width / 2 - tw / 2) };
  } else {
    // Sem alvo → balão centralizado (também preso à viewport).
    tip = { top: clampY(vh / 2 - th / 2), left: clampX(vw / 2 - tw / 2) };
  }

  return (
    <div className="tour-root" role="dialog" aria-modal="true" aria-label="Tour das ferramentas">
      {/* Captura cliques: durante o tour a navegação é só pelos botões. */}
      <div className="tour-catch" onClick={e => e.stopPropagation()} />
      {/* Fundo escuro. Com alvo, o holofote é um buraco via box-shadow gigante. */}
      {holo ? (
        <div
          className="tour-spot"
          style={{ top: holo.top, left: holo.left, width: holo.width, height: holo.height }}
        />
      ) : (
        <div className="tour-scrim" />
      )}

      <div className="tour-tip" ref={tipRef} style={{ ...tip, width: tw }}>
        <div className="tour-tip-step">Passo {i + 1} de {steps.length}</div>
        <h3 className="tour-tip-title">{step.title}</h3>
        <p className="tour-tip-body">{step.body}</p>

        <div className="tour-dots" aria-hidden="true">
          {steps.map((_, k) => (
            <span key={k} className={`tour-dot${k === i ? ' is-active' : ''}`} />
          ))}
        </div>

        <div className="tour-actions">
          <button className="tour-skip" onClick={onDone}>Pular</button>
          <div className="tour-nav">
            {i > 0 && <button className="tour-btn" onClick={prev}>Voltar</button>}
            <button className="tour-btn tour-btn-primary" onClick={next}>
              {last ? 'Começar' : 'Próximo'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
