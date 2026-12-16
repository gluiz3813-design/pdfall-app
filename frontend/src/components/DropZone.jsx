/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Landing do PDFall (tela sem arquivo aberto) na identidade do site da Dayall:
// preto profundo, vermelho Dayall, título em Space Grotesk com uma palavra em
// Instrument Serif itálico, grade viva, faixas cruzadas correndo e revelação
// com desfoque ao rolar. Conteúdo: print real da ferramenta e resultados reais
// de cada função (gerados pelos próprios motores do PDFall a partir de artes de
// exemplo). Dá para soltar o arquivo em qualquer ponto da página.
// Interface com o App: onFiles(files, erro), loading, loadingMsg, error,
// theme ('light' | 'dark'), onFeedback e onLegal opcionais.
import { useEffect, useRef, useState } from 'react';
import './landing.css';
import BrandLoader from './BrandLoader.jsx';
import { ensurePdfLibs } from '../lib/pdfLibs.js';

const ACCEPT     = /^(application\/pdf|image\/(jpeg|png))$/;
const ACCEPT_EXT = /\.(pdf|jpe?g|png)$/i;
const MAX_SIZE   = 500 * 1024 * 1024;

function filterFiles(rawFiles) {
  const valid = [], errors = [];
  for (const f of rawFiles) {
    const ok = ACCEPT.test(f.type) || ACCEPT_EXT.test(f.name);
    if (!ok)               { errors.push(`"${f.name}" não é PDF, JPG nem PNG`); continue; }
    if (f.size > MAX_SIZE) { errors.push(`"${f.name}" passa de 500 MB`);       continue; }
    valid.push(f);
  }
  return { valid, errors };
}

const IMG = '/landing/';
const REVISTA = [1, 2, 3, 4, 5, 6, 7, 8];

// Ficha técnica do topo: só o que o próprio app garante.
const TICKET = [
  ['Entrada', 'PDF, JPG, PNG · até 500 MB'],
  ['Saída', 'TrimBox e BleedBox corretas'],
  ['Marcas', 'Cor de registro, C100 M100 Y100 K100'],
  ['Sangria', 'Espelhada, mantém o CMYK'],
  ['Envio', 'Nenhum. Processa no seu computador'],
];

// Faixas cruzadas (as do site da Dayall), com as funções do PDFall.
const FAIXA_A = ['Livreto', 'Step & Repeat', 'Corte e empilha', 'Sangria', 'Imposição', 'Cadernos', 'Numeração'];
const FAIXA_B = [['do PDF', 'à folha'], ['sem', 'instalar'], ['CMYK', 'preservado'], ['marcas', 'no lugar certo'], ['feito por', 'gráfica']];

const BOOKLET = {
  title: 'Livreto',
  text: 'Envie as páginas na ordem de leitura. O PDFall devolve as folhas na ordem de dobra, frente e verso, com marcas de corte. Grampo ou lombada quadrada em cadernos.',
  example: 'Revista A5, 8 páginas → 2 folhas, frente e verso',
};

const TRIO = [
  {
    id: 'repetir',
    title: 'Step & Repeat',
    text: 'Repete a arte quantas vezes couber na folha, com marcas nas linhas de corte. Para cartões, etiquetas e tags.',
    example: 'Cartão 90 × 50 mm → 24 por folha SRA3',
    figure: (
      <div className="lp-fig-from">
        <img className="lp-fig-src" src={`${IMG}cartao.webp`} width="500" height="292" loading="lazy" alt="Arte original: cartão de visita 90 por 50 milímetros" />
        <img className="lp-fig-out" src={`${IMG}cartoes-sra3.webp`} width="900" height="1266" loading="lazy" alt="Folha SRA3 com 24 cartões e marcas de corte" />
      </div>
    ),
  },
  {
    id: 'empilha',
    title: 'Corte e empilha',
    text: 'Distribui as páginas entre as folhas para que, depois do corte, cada pilha já saia em sequência. Também em frente e verso.',
    example: '16 postais 10 × 15 cm → 2 folhas SRA3',
    figure: (
      <div className="lp-fig-stack">
        <img className="lp-fig-sheet" src={`${IMG}corte-empilha.webp`} width="1200" height="854" loading="lazy" alt="Folha com oito postais numerados em ordem de corte e empilha" />
        <div className="lp-pile" aria-hidden="true">
          {[6, 5, 4, 3, 2, 1].map(n => (
            <img key={n} src={`${IMG}postal-${n}.webp`} width="420" height="618" loading="lazy" alt="" style={{ '--n': 6 - n }} />
          ))}
        </div>
      </div>
    ),
  },
  {
    id: 'sangria',
    title: 'Tamanho e sangria',
    text: 'Leva a arte para outro formato e cria a sangria espelhando a borda, sem refazer o arquivo e sem mudar a cor. Sangria que já existe é mantida.',
    example: 'Cartaz A5 sem sangria → A4 com 3 mm',
    figure: (
      <div className="lp-fig-from is-portrait">
        <img className="lp-fig-src" src={`${IMG}cartaz-a5.webp`} width="600" height="851" loading="lazy" alt="Cartaz original em A5, sem sangria" />
        <figure className="lp-fig-out lp-bleed">
          <img src={`${IMG}cartaz-a4-sangria.webp`} width="700" height="982" loading="lazy" alt="Cartaz em A4 com sangria de 3 milímetros" />
          <span className="lp-trimline" aria-hidden="true" />
        </figure>
      </div>
    ),
  },
];

const SPECS = [
  ['Cor na exportação', 'Conversão para CMYK, fontes em curvas e achatamento, quando o trabalho pedir.'],
  ['Páginas', 'Reordene, gire, exclua, insira em branco, junte em páginas duplas, numere e cubra áreas com máscara.'],
  ['Automação', 'Salve uma sequência de passos e aplique em outros arquivos com um clique.'],
  ['Acesso', 'Modo Um clique sem cadastro. Ferramentas completas com conta gratuita.'],
  ['Origem', 'Desenvolvido pela Dayall, dentro da rotina de uma gráfica, e testado com arquivos de produção.'],
];

const Arrow = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 8h10M9 4l4 4-4 4" />
  </svg>
);
const IconUpload = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 11V2.5M4.5 6 8 2.5 11.5 6M2.5 11v2.5h11V11" />
  </svg>
);

// Trilho das faixas: o conteúdo vai duas vezes para o loop não ter emenda.
const Trilho = ({ children }) => (
  <div className="lp-trilho">{children}{children}</div>
);

export default function DropZone({ onFiles, loading, loadingMsg, error, onFeedback, onLegal, theme = 'dark' }) {
  const [drag, setDrag] = useState(false);
  const depth = useRef(0);
  const inputRef = useRef(null);
  const rootRef = useRef(null);
  const glowRef = useRef(null);

  // Cada bloco marcado com data-reveal entra uma vez, quando chega na tela.
  // Sem JS (ou com movimento reduzido) tudo já aparece no lugar.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    root.classList.add('lp-motion');
    const io = new IntersectionObserver(entries => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add('is-in');
        io.unobserve(e.target);
      }
    }, { rootMargin: '0px 0px -10% 0px', threshold: 0.12 });
    root.querySelectorAll('[data-reveal]').forEach(el => io.observe(el));
    return () => io.disconnect();
  }, []);

  // Brilho vermelho que segue o cursor (só mouse; um rAF por quadro) e a luz
  // dos cartões, que acompanha o ponteiro dentro de cada um.
  useEffect(() => {
    const root = rootRef.current, glow = glowRef.current;
    if (!root || !glow) return;
    if (!window.matchMedia?.('(pointer: fine)').matches) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0, x = 0, y = 0;
    const paint = () => { raf = 0; glow.style.transform = `translate(${x - 300}px, ${y - 300}px)`; };
    const onMove = e => {
      x = e.clientX; y = e.clientY;
      if (!raf) raf = requestAnimationFrame(paint);
      const card = e.target.closest?.('.lp-card');
      if (card) {
        const r = card.getBoundingClientRect();
        card.style.setProperty('--mx', `${e.clientX - r.left}px`);
        card.style.setProperty('--my', `${e.clientY - r.top}px`);
      }
    };
    root.addEventListener('pointermove', onMove);
    glow.style.opacity = '1';
    return () => { root.removeEventListener('pointermove', onMove); cancelAnimationFrame(raf); };
  }, []);

  const handleFiles = rawFiles => {
    if (!rawFiles || rawFiles.length === 0) return;
    const { valid, errors } = filterFiles(rawFiles);
    if (errors.length > 0 && valid.length === 0) { onFiles([], errors[0]); return; }
    onFiles(valid, errors.length > 0 ? errors.join('; ') : null);
  };
  const pick = () => { if (!loading) inputRef.current?.click(); warm(); };
  // Intenção de abrir arquivo → já começa a baixar as bibliotecas de PDF.
  const warm = () => { ensurePdfLibs().catch(() => {}); };
  const toFeatures = () => document.getElementById('lp-feat-title')?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  // Soltar em QUALQUER ponto da página. O contador evita piscar ao passar por
  // cima dos elementos filhos (dragenter/leave disparam em cada um).
  const hasFiles = e => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  const dragProps = {
    onDragEnter: e => { if (!hasFiles(e)) return; e.preventDefault(); depth.current++; setDrag(true); warm(); },
    onDragOver:  e => { if (hasFiles(e)) e.preventDefault(); },
    onDragLeave: () => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setDrag(false); },
    onDrop: e => {
      e.preventDefault(); depth.current = 0; setDrag(false);
      if (!loading) handleFiles(Array.from(e.dataTransfer?.files ?? []));
    },
  };

  const feedback = () => {
    if (onFeedback) { onFeedback(); return; }
    window.location.href = 'mailto:contato@dayall.com.br?subject=' + encodeURIComponent('Sugestão para o PDFall');
  };

  const shot = theme === 'light' ? 'app-claro.webp' : 'app-escuro.webp';

  return (
    <section ref={rootRef} className={`lp${drag ? ' is-drag' : ''}`} {...dragProps}>
      <div className="lp-cursor" ref={glowRef} aria-hidden="true" />

      <div className="lp-hero">
        <div className="lp-hero-bg" aria-hidden="true">
          <div className="lp-grid" />
          <div className="lp-blob lp-blob-a" />
          <div className="lp-blob lp-blob-b" />
        </div>

        <div className="lp-hero-copy">
          <p className="lp-pill"><span className="lp-dot" />Pré-impressão · Dayall</p>
          <h1 className="lp-title">
            <span className="lp-line"><span>Do PDF do cliente</span></span>
            <span className="lp-line"><span>à folha <em className="lp-serif">de impressão.</em></span></span>
          </h1>
          <p className="lp-lede">
            Livreto, step &amp; repeat, corte e empilha, sangria e marcas de corte num só lugar.
            Roda no navegador, e o arquivo não sai do seu computador.
          </p>
          <div className="lp-hero-action" data-tour="drop" onPointerDown={warm} onPointerEnter={warm}>
            {loading ? (
              <BrandLoader message={loadingMsg || 'Lendo o arquivo…'} />
            ) : (
              <>
                <button type="button" className="lp-btn lp-btn-primary" onClick={pick} onPointerEnter={warm} onFocus={warm}>
                  {IconUpload}<span>Abrir PDF</span>
                </button>
                <button type="button" className="lp-btn lp-btn-ghost" onClick={toFeatures}>
                  <span>Ver o que faz</span>{Arrow}
                </button>
              </>
            )}
            {error && <div className="lp-error" role="alert">{error}</div>}
          </div>
          {!loading && <p className="lp-formats">ou arraste o arquivo para qualquer ponto da página</p>}
        </div>

        <dl className="lp-ticket lp-card" aria-label="Ficha técnica">
          {TICKET.map(([k, v], i) => (
            <div key={k} style={{ '--i': i }}><dt>{k}</dt><dd>{v}</dd></div>
          ))}
        </dl>
      </div>

      <figure className="lp-shot" data-reveal>
        <div className="lp-shot-frame">
          <img src={`${IMG}${shot}`} width="2000" height="1222" fetchPriority="high"
            alt="Tela do PDFall com uma revista A5 montada em livreto: folha com capa e contracapa, marcas de corte e miniaturas das folhas" />
        </div>
        <figcaption>Tela real: revista A5 de 8 páginas montada em livreto.</figcaption>
      </figure>

      <div className="lp-faixas" aria-hidden="true">
        <div className="lp-faixa lp-faixa-a">
          <Trilho>{FAIXA_A.map(t => <span key={t}>{t}</span>)}</Trilho>
        </div>
        <div className="lp-faixa lp-faixa-b">
          <Trilho>{FAIXA_B.map(([a, b]) => <span key={a}>{a} <em className="lp-serif">{b}</em></span>)}</Trilho>
        </div>
      </div>

      <section className="lp-section" aria-labelledby="lp-feat-title">
        <div className="lp-section-head" data-reveal>
          <h2 id="lp-feat-title">O que o PDFall <em className="lp-serif">faz.</em></h2>
          <p>Todas as folhas abaixo saíram do próprio PDFall, a partir de artes de teste.</p>
        </div>

        <article className="lp-lead lp-card" data-reveal>
          <div className="lp-lead-copy">
            <h3>{BOOKLET.title}</h3>
            <p>{BOOKLET.text}</p>
            <p className="lp-example"><span>Exemplo</span>{BOOKLET.example}</p>
          </div>
          <div className="lp-fig-pair">
            <figure>
              <img src={`${IMG}livreto-folha1.webp`} width="1200" height="873" loading="lazy" alt="Folha 1 frente do livreto: contracapa e capa lado a lado, com marcas de corte" />
              <figcaption>Folha 1 · frente</figcaption>
            </figure>
            <figure>
              <img src={`${IMG}livreto-folha2.webp`} width="1200" height="873" loading="lazy" alt="Folha 1 verso: páginas 2 e 7 lado a lado" />
              <figcaption>Folha 1 · verso</figcaption>
            </figure>
          </div>
        </article>

        <div className="lp-trio">
          {TRIO.map((f, i) => (
            <article key={f.id} className={`lp-feat lp-card lp-feat-${f.id}`} data-reveal style={{ '--i': i }}>
              <div className="lp-feat-fig">{f.figure}</div>
              <h3>{f.title}</h3>
              <p>{f.text}</p>
              <p className="lp-example"><span>Exemplo</span>{f.example}</p>
            </article>
          ))}
        </div>

        <article className="lp-organize lp-card" data-reveal>
          <div className="lp-organize-copy">
            <h3>Organizar páginas</h3>
            <p>Combine arquivos e arrume as páginas pelas miniaturas: reordene, gire, exclua, extraia ou arraste para outra aba.</p>
          </div>
          <ol className="lp-strip" aria-label="Miniaturas das 8 páginas da revista de exemplo">
            {REVISTA.map(n => (
              <li key={n} style={{ '--i': n - 1 }}>
                <img src={`${IMG}revista-p${n}.webp`} width="360" height="505" loading="lazy" alt="" />
                <span>{n}</span>
              </li>
            ))}
          </ol>
        </article>
      </section>

      <section className="lp-section" aria-labelledby="lp-spec-title">
        <div className="lp-section-head" data-reveal>
          <h2 id="lp-spec-title">Os <em className="lp-serif">detalhes.</em></h2>
        </div>
        <dl className="lp-specs" data-reveal>
          {SPECS.map(([k, v], i) => (
            <div key={k} style={{ '--i': i }}><dt>{k}</dt><dd>{v}</dd></div>
          ))}
        </dl>
      </section>

      <section className="lp-close" aria-labelledby="lp-close-title" data-reveal>
        <div className="lp-close-glow" aria-hidden="true" />
        <h2 id="lp-close-title">Teste com um arquivo <em className="lp-serif">seu.</em></h2>
        <p>O arquivo é processado no seu computador e não é enviado para nenhum servidor.</p>
        <button type="button" className="lp-btn lp-btn-primary" onClick={pick} onPointerEnter={warm} disabled={loading}>
          {IconUpload}<span>Abrir PDF</span>
        </button>
      </section>

      <footer className="lp-foot">
        <p>
          © 2026 <a href="https://dayall.com.br" target="_blank" rel="noopener noreferrer" translate="no">Dayall</a>
          {onLegal && (<>
            {' · '}<button type="button" className="lp-link" onClick={() => onLegal('privacidade')}>Privacidade</button>
            {' · '}<button type="button" className="lp-link" onClick={() => onLegal('termos')}>Termos</button>
          </>)}
        </p>
        <p>
          Encontrou um erro ou sentiu falta de algo?{' '}
          <button type="button" className="lp-link" onClick={feedback}>Envie uma sugestão</button>
        </p>
        <p className="lp-credits">
          Fotos nas artes de teste: <a href="https://unsplash.com" target="_blank" rel="noopener noreferrer">Unsplash</a>
        </p>
      </footer>

      {drag && !loading && (
        <div className="lp-drop" aria-hidden="true">
          <div><span>Solte o arquivo <em className="lp-serif">para abrir</em></span></div>
        </div>
      )}

      <input
        type="file"
        accept="application/pdf,image/jpeg,image/png"
        multiple
        ref={inputRef}
        hidden
        onChange={e => { handleFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }}
      />
    </section>
  );
}

