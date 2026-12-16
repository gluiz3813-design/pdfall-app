/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Visualizador "revista": folheia o documento aberto como um livro (capa
// sozinha, depois páginas lado a lado) com virada de página animada, zoom e
// tela cheia. Em tela estreita mostra uma página por vez.
// Memória: só desenha a abertura à vista e as vizinhas (fila de 2, página
// solta do pdf.js logo depois) e guarda no máximo CACHE_MAX imagens em JPEG —
// um livro de 500 páginas folheia sem acumular RAM.
// Compartilhar (onShare): sobe o PDF e devolve um link /f/<id> que abre só
// este visualizador. Sem onClose = modo link público (sem botão de fechar).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './flipbook.css';
import Icon from './Icon.jsx';
import { createRenderQueue, releasePage } from '../lib/pdfPages.js';

const CACHE_MAX = 12;
const FLIP_MS   = 750;
const queue = createRenderQueue(2);

// Aberturas: capa sozinha à direita, depois pares; se o total for par, a
// contracapa fica sozinha à esquerda. Uma página por vez em tela estreita.
function buildSpreads(total, single) {
  if (single) return Array.from({ length: total }, (_, i) => [null, i + 1]);
  const spreads = [[null, 1]];
  for (let p = 2; p <= total; p += 2) spreads.push([p, p + 1 <= total ? p + 1 : null]);
  return spreads;
}

// clip (opcional, pontos PDF): desenha só esse pedaço da página — usado no
// modo livreto, em que cada página de leitura é metade de uma folha.
async function renderPageUrl(pdfjsDoc, pdfPage, rotation, heightPx, clip = null) {
  const page = await pdfjsDoc.getPage(pdfPage);
  try {
    const base = page.getViewport({ scale: 1, rotation });
    const scale = heightPx / (clip ? clip.h : base.height);
    const vp   = page.getViewport({ scale, rotation });
    const c = document.createElement('canvas');
    c.width  = Math.max(1, Math.round(clip ? clip.w * scale : vp.width));
    c.height = Math.max(1, Math.round(clip ? clip.h * scale : vp.height));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    // recorte: desloca a folha para o canto do pedaço (y do PDF cresce para cima)
    const view = page.view;
    const transform = clip ? [1, 0, 0, 1, -(clip.x - view[0]) * scale, -(view[3] - (clip.y + clip.h)) * scale] : undefined;
    await page.render({ canvasContext: ctx, viewport: vp, transform }).promise;
    const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.9));
    c.width = c.height = 0;
    return URL.createObjectURL(blob);
  } finally {
    releasePage(page);
  }
}

const Chevron = ({ dir }) => (
  <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={dir < 0 ? 'M10 3 5 8l5 5' : 'M6 3l5 5-5 5'} />
  </svg>
);
const IconZoom = ({ out }) => (
  <svg width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7"
    strokeLinecap="round" aria-hidden="true">
    <circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5 14 14M5 7h4" />{!out && <path d="M7 5v4" />}
  </svg>
);
const IconFull = ({ exit }) => (
  <svg width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={exit ? 'M6 2v4H2M10 2v4h4M6 14v-4H2M10 14v-4h4' : 'M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4'} />
  </svg>
);

const fmtDate = d => d?.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });

export default function FlipbookViewer({ pdfjsDoc, pageOrder, pageRotations, total, startPage = 1, fileName, onClose, onShare, booklet = null }) {
  const rootRef  = useRef(null);
  const stageRef = useRef(null);
  const [stage, setStage]   = useState({ w: 0, h: 0 });
  const [aspect, setAspect] = useState(0.707);
  const [zoomed, setZoomed] = useState(false);
  const [full, setFull]     = useState(false);
  const [flip, setFlip]     = useState(null);   // { dir, from, to }
  const [share, setShare]   = useState(null);   // { step: ask|sending|done|error, url, expiresAt, error, copied }
  const cacheRef = useRef(new Map());             // chave → { url, used }
  const [urls, setUrls]     = useState(() => new Map());   // cópia do cache para desenhar (chave → url)
  const tickRef  = useRef(0);                     // relógio do LRU (ordem de uso)
  const pendingRef = useRef(new Set());
  const aliveRef = useRef(true);
  const reduceMotion = useMemo(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false, []);

  // Modo livreto: o PDF é um livreto montado (folhas com 2 páginas fora de
  // ordem); cada página de leitura é metade de uma folha. Liga sozinho quando o
  // arquivo veio da aba Booklet; nos outros casos é o botão "Livreto".
  const [bookletOn, setBookletOn] = useState(!!booklet?.auto);
  const bk = bookletOn && booklet ? booklet.pages : null;
  const count = bk ? bk.length : total;
  const mode  = bk ? 'b' : 'n';

  const pdfPageOf = pos => pageOrder?.[pos - 1] ?? pos;
  const rotOf     = pos => pageRotations?.[pdfPageOf(pos)] ?? 0;
  /** O que desenhar na posição de leitura: folha do PDF, giro e recorte (ou página em branco). */
  const descOf = pos => {
    if (bk) { const v = bk[pos - 1]; return v ? { pdfPage: v.pdfPage, rot: 0, clip: v.clip } : { blank: true }; }
    return { pdfPage: pdfPageOf(pos), rot: rotOf(pos), clip: null };
  };

  // Proporção da página 1 (com o giro aplicado) define o formato do livro.
  useEffect(() => {
    let off = false;
    if (bk) {
      const first = bk.find(Boolean);
      if (first) setAspect(first.clip.w / first.clip.h);   // eslint-disable-line react-hooks/set-state-in-effect
      return;
    }
    pdfjsDoc.getPage(pdfPageOf(1)).then(p => {
      const vp = p.getViewport({ scale: 1, rotation: rotOf(1) });
      if (!off) setAspect(vp.width / vp.height);
    }).catch(() => {});
    return () => { off = true; };
  }, [pdfjsDoc, bookletOn]); // eslint-disable-line react-hooks/exhaustive-deps


  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setStage({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const single  = stage.w > 0 && (stage.w < 720 || stage.w / stage.h < 2 * aspect * 0.8);
  const spreads = useMemo(() => buildSpreads(count, single), [count, single]);
  const [idx, setIdx] = useState(0);

  // Abre na abertura que contém a página atual do documento; ao trocar entre
  // uma e duas páginas por vez, mantém a página que estava à vista.
  const anchorRef = useRef(startPage);
  // trocar livreto ⇄ folhas: as numerações não se correspondem; volta à capa
  const toggleBooklet = () => { anchorRef.current = 1; setBookletOn(v => !v); };
  useEffect(() => {
    const i = spreads.findIndex(s => s.includes(anchorRef.current));
    setIdx(i < 0 ? 0 : i);
  }, [spreads]);
  useEffect(() => { const s = spreads[idx]; if (s) anchorRef.current = s[1] ?? s[0]; }, [idx, spreads]);

  // Tamanho da página na tela; o zoom dobra e a área passa a rolar.
  const z = zoomed ? 2 : 1;
  const fitH  = Math.max(120, stage.h - 24);
  const fitW  = Math.max(120, stage.w - 32);
  const pageH = Math.round(Math.min(fitH, fitW / ((single ? 1 : 2) * aspect)) * z);
  const pageW = Math.round(pageH * aspect);
  const dpr   = Math.min(window.devicePixelRatio || 1, 2);
  const tier  = Math.ceil((pageH * dpr) / 256) * 256;   // degraus: redimensionar pouco não redesenha

  const keyOf = pos => `${mode}|${pos}|${tier}`;
  const urlOf = pos => {
    if (!pos) return null;
    const hit = urls.get(keyOf(pos));
    if (hit) return hit;
    // enquanto a versão nítida não chega, usa qualquer outra já pronta
    for (const [k, v] of urls) if (k.startsWith(`${mode}|${pos}|`)) return v;
    return null;
  };

  // Desenha o que está à vista + as aberturas vizinhas; descarta o resto.
  useEffect(() => {
    if (!stage.w || !spreads.length) return;
    const near = new Set();
    const add = i => spreads[i]?.forEach(p => p && near.add(p));
    for (const i of [idx, idx + 1, idx - 1, flip?.to]) if (i != null) add(i);
    const publish = () => setUrls(new Map([...cacheRef.current].map(([k, v]) => [k, v.url])));
    const now = ++tickRef.current;
    for (const p of near) {
      const k = keyOf(p);
      const hit = cacheRef.current.get(k);
      if (hit) { hit.used = now; continue; }
      if (pendingRef.current.has(k)) continue;
      const d = descOf(p);
      if (d.blank) continue;
      pendingRef.current.add(k);
      queue(() => renderPageUrl(pdfjsDoc, d.pdfPage, d.rot, tier, d.clip))
        .then(url => {
          if (!aliveRef.current) { URL.revokeObjectURL(url); return; }
          cacheRef.current.set(k, { url, used: ++tickRef.current });
          publish();
        })
        .catch(() => {})
        .finally(() => pendingRef.current.delete(k));
    }
    const entries = [...cacheRef.current.entries()].sort((a, b) => a[1].used - b[1].used);
    let evicted = false;
    for (const [k, v] of entries) {
      if (cacheRef.current.size <= CACHE_MAX) break;
      const [m, ps, t] = k.split('|');
      if (m === mode && near.has(+ps) && +t === tier) continue;
      URL.revokeObjectURL(v.url);
      cacheRef.current.delete(k);
      evicted = true;
    }
    if (evicted) publish();
  }, [idx, flip, tier, spreads, stage.w, pdfjsDoc, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    aliveRef.current = true;
    const cache = cacheRef.current, pending = pendingRef.current;
    return () => {
      aliveRef.current = false;
      for (const v of cache.values()) URL.revokeObjectURL(v.url);
      cache.clear();
      pending.clear();
    };
  }, []);

  const go = useCallback(dir => {
    if (flip) return;
    const to = idx + dir;
    if (to < 0 || to >= spreads.length) return;
    if (reduceMotion) { setIdx(to); return; }
    setFlip({ dir, from: idx, to });
  }, [flip, idx, spreads.length, reduceMotion]);

  const jump = useCallback(to => { if (!flip) setIdx(Math.max(0, Math.min(spreads.length - 1, to))); }, [flip, spreads.length]);

  useEffect(() => {
    if (!flip) return;
    const t = setTimeout(() => { setIdx(flip.to); setFlip(null); }, FLIP_MS);
    return () => clearTimeout(t);
  }, [flip]);

  useEffect(() => {
    // Fase de captura: as setas não chegam aos atalhos da tela de trás.
    const onKey = e => {
      const k = e.key;
      if (share) {   // com a janela de compartilhar aberta, só o Esc (fecha ela)
        if (k === 'Escape' && share.step !== 'sending') { setShare(null); e.stopPropagation(); }
        return;
      }
      if (k === 'Escape') { if (!document.fullscreenElement) onClose?.(); }
      else if (['ArrowRight', 'PageDown', ' '].includes(k)) go(1);
      else if (['ArrowLeft', 'PageUp'].includes(k)) go(-1);
      else if (k === 'Home') jump(0);
      else if (k === 'End') jump(spreads.length - 1);
      else return;
      if (k !== 'Escape') e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [go, jump, onClose, spreads.length, share]);

  const startShare = async () => {
    setShare({ step: 'sending' });
    try {
      const { url, expiresAt } = await onShare(text => setShare(s => s?.step === 'sending' ? { ...s, progress: text } : s), { bookletOn: !!bk });
      setShare({ step: 'done', url, expiresAt });
    } catch (err) {
      setShare({ step: 'error', error: err?.message || 'Não deu para criar o link. Tente de novo.' });
    }
  };
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(share.url); }
    catch { document.querySelector('.fb-share-url')?.select(); document.execCommand?.('copy'); }
    setShare(s => s && { ...s, copied: true });
  };
  const sendLink = () => navigator.share?.({ title: fileName || 'Documento', text: `Folheie "${fileName || 'o documento'}"`, url: share.url }).catch(() => {});

  useEffect(() => {
    const onFs = () => setFull(document.fullscreenElement === rootRef.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);
  const toggleFull = () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else rootRef.current?.requestFullscreen?.().catch(() => {});
  };

  // Com zoom, a área rola: centraliza ao ligar.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
    el.scrollTop  = (el.scrollHeight - el.clientHeight) / 2;
  }, [zoomed]);

  // Arrastar: sem zoom vira a página (deslize); com zoom move a área.
  const drag = useRef(null);
  const onPointerDown = e => {
    if (e.button !== 0 || e.target.closest('button')) return;
    const el = stageRef.current;
    drag.current = { x: e.clientX, y: e.clientY, sl: el.scrollLeft, st: el.scrollTop, moved: false };
  };
  const onPointerMove = e => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 6) d.moved = true;
    if (zoomed && d.moved) {
      stageRef.current.scrollLeft = d.sl - dx;
      stageRef.current.scrollTop  = d.st - dy;
    }
  };
  const onPointerUp = e => {
    const d = drag.current;
    drag.current = null;
    if (!d || zoomed) return;
    const dx = e.clientX - d.x;
    if (d.moved && Math.abs(dx) > 40) { go(dx < 0 ? 1 : -1); return; }
    if (d.moved) return;
    // clique: metade direita avança, esquerda volta
    const r = stageRef.current.getBoundingClientRect();
    go(e.clientX > r.left + r.width / 2 ? 1 : -1);
  };

  if (!spreads.length) return null;
  const cur   = spreads[flip ? flip.from : idx] ?? spreads[0];
  const next  = flip ? spreads[flip.to] : null;
  const leftPos  = flip ? (flip.dir < 0 ? next[0] : cur[0]) : cur[0];
  const rightPos = flip ? (flip.dir > 0 ? next[1] : cur[1]) : cur[1];
  // capa ou contracapa sozinha: o livro desliza para ficar no centro
  const target = next ?? cur;
  const shift = target[0] == null ? -pageW / 2 : target[1] == null ? pageW / 2 : 0;

  const shown = spreads[idx] ?? cur;
  const label = shown.filter(Boolean).join('–');
  const progress = Math.max(...shown.filter(Boolean)) / count;

  // Função comum (não componente): como componente declarado aqui dentro, o
  // React o via como "novo" a cada desenho e recriava as <img> — redecodificando
  // as páginas a cada página que ficava pronta.
  const page = (pos, side) => {
    if (pos && descOf(pos).blank) return <div className={`fb-page fb-${side}`} />;   // branca do livreto
    const url = urlOf(pos);
    return (
      <div className={`fb-page fb-${side}${pos ? '' : ' is-empty'}`}>
        {pos && (url
          ? <img src={url} alt={`Página ${pos}`} draggable="false" decoding="async" />
          : <span className="fb-wait">{pos}</span>)}
      </div>
    );
  };

  return (
    <div className="fb" ref={rootRef} role="dialog" aria-modal="true" aria-label={`Folhear ${fileName ?? 'documento'}`}>
      <header className="fb-top">
        <div className="fb-brand">
          <span className="fb-logo" translate="no">PDF<span>all</span></span>
          <span className="fb-logo-sep" aria-hidden="true" />
          <span className="fb-tag">Folhear</span>
          <span className="fb-title" title={fileName}>{fileName}</span>
        </div>
        <div className="fb-actions">
          {onShare && (
            <button type="button" className="fb-share-btn" onClick={() => setShare(s => s?.step === 'done' ? s : { step: 'ask' })}>
              <Icon name="share" size={15} /><span>Compartilhar</span>
            </button>
          )}
          {onClose ? (
            <button type="button" className="fb-icon" onClick={onClose} aria-label="Fechar" title="Fechar (Esc)">
              <Icon name="x" size={16} />
            </button>
          ) : (
            <a className="fb-cta" href="/" target="_blank" rel="noopener">
              <span className="fb-cta-long">Feito com o PDFall · </span>Criar o seu
            </a>
          )}
        </div>
      </header>

      <div
        className={`fb-stage${zoomed ? ' is-zoomed' : ''}`}
        ref={stageRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => { drag.current = null; }}
      >
        <div className="fb-canvas" style={{ minWidth: (single ? 1 : 2) * pageW + 32, minHeight: pageH + 24 }}>
          <div
            className="fb-book"
            style={{ width: 2 * pageW, height: pageH, transform: `translate(calc(-50% + ${shift}px), -50%)`, '--fb-ms': `${FLIP_MS}ms` }}
          >
            {page(leftPos, 'left')}
            {page(rightPos, 'right')}
            {flip && (
              <div className={`fb-leaf ${flip.dir > 0 ? 'is-next' : 'is-prev'}`} key={`${flip.from}-${flip.to}`}>
                <div className="fb-face fb-front">{page(flip.dir > 0 ? cur[1] : cur[0], flip.dir > 0 ? 'right' : 'left')}</div>
                <div className="fb-face fb-back">{page(flip.dir > 0 ? next[0] : next[1], flip.dir > 0 ? 'left' : 'right')}</div>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="fb-progress" aria-hidden="true"><i style={{ transform: `scaleX(${progress})` }} /></div>

      <footer className="fb-bar">
        <button type="button" className="fb-icon" onClick={() => go(-1)} disabled={idx === 0 || !!flip} aria-label="Página anterior">
          <Chevron dir={-1} />
        </button>
        <span className="fb-count" aria-live="polite">
          <span className="fb-num">{label}</span><span className="fb-of"> / {count}</span>
        </span>
        <button type="button" className="fb-icon" onClick={() => go(1)} disabled={idx >= spreads.length - 1 || !!flip} aria-label="Próxima página">
          <Chevron dir={1} />
        </button>
        <span className="fb-sep" />
        {booklet && (
          <button type="button" className={`fb-icon${bookletOn ? ' is-on' : ''}`} onClick={toggleBooklet} disabled={!!flip}
            aria-pressed={bookletOn} aria-label="Ler como livreto"
            title={bookletOn ? 'Livreto: páginas na ordem de leitura (clique para ver as folhas montadas)' : 'Ler como livreto (desmonta as folhas na ordem de leitura)'}>
            <Icon name="book" size={17} />
          </button>
        )}
        <button type="button" className={`fb-icon${zoomed ? ' is-on' : ''}`} onClick={() => setZoomed(v => !v)}
          aria-label={zoomed ? 'Tirar zoom' : 'Zoom'} title={zoomed ? 'Tirar zoom' : 'Zoom (arraste para mover)'}>
          <IconZoom out={zoomed} />
        </button>
        <button type="button" className="fb-icon" onClick={toggleFull} aria-label={full ? 'Sair da tela cheia' : 'Tela cheia'} title={full ? 'Sair da tela cheia' : 'Tela cheia'}>
          <IconFull exit={full} />
        </button>
      </footer>

      {share && (
        <div className="fb-share" onClick={e => { if (e.target === e.currentTarget && share.step !== 'sending') setShare(null); }}>
          <div className="fb-share-card" role="dialog" aria-modal="true" aria-labelledby="fb-share-title">
            <div className="fb-share-head">
              <span className="fb-share-ico"><Icon name="link" size={18} /></span>
              <h2 id="fb-share-title">Compartilhar o Folhear</h2>
              {share.step !== 'sending' && (
                <button type="button" className="fb-icon fb-share-x" onClick={() => setShare(null)} aria-label="Fechar">
                  <Icon name="x" size={14} />
                </button>
              )}
            </div>

            {share.step === 'ask' && (<>
              <p>Cria um link para qualquer pessoa folhear <b>{fileName || 'este PDF'}</b> no celular ou no computador, sem instalar nada.</p>
              <ul className="fb-share-facts">
                <li>O arquivo é enviado para a nuvem do PDFall.</li>
                <li>Quem tiver o link consegue ver e baixar o PDF.</li>
                <li>O link para de funcionar em 7 dias.</li>
              </ul>
              <div className="fb-share-row">
                <button type="button" className="fb-btn" onClick={() => setShare(null)}>Cancelar</button>
                <button type="button" className="fb-btn is-primary" onClick={startShare}>Criar link</button>
              </div>
            </>)}

            {share.step === 'sending' && (
              <div className="fb-share-wait"><span className="fb-spin" aria-hidden="true" /> {share.progress || 'Preparando…'}</div>
            )}

            {share.step === 'done' && (<>
              <p>Pronto! Mande este link para quem você quiser.</p>
              <div className="fb-share-link">
                <input className="fb-share-url" readOnly value={share.url} onFocus={e => e.target.select()} aria-label="Link do Folhear" />
                <button type="button" className="fb-btn is-primary" onClick={copyLink}>
                  <Icon name={share.copied ? 'check' : 'copy'} size={14} />{share.copied ? 'Copiado' : 'Copiar'}
                </button>
              </div>
              <div className="fb-share-row">
                {share.expiresAt && <span className="fb-share-exp">Vale até {fmtDate(share.expiresAt)}</span>}
                {typeof navigator.share === 'function' && (
                  <button type="button" className="fb-btn" onClick={sendLink}><Icon name="share" size={14} />Enviar…</button>
                )}
              </div>
            </>)}

            {share.step === 'error' && (<>
              <p className="fb-share-err"><Icon name="alert" size={15} /> {share.error}</p>
              <div className="fb-share-row">
                <button type="button" className="fb-btn" onClick={() => setShare(null)}>Fechar</button>
                <button type="button" className="fb-btn is-primary" onClick={startShare}>Tentar de novo</button>
              </div>
            </>)}
          </div>
        </div>
      )}
    </div>
  );
}
