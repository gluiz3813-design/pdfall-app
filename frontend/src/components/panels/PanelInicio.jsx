/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Modo "Um clique" — tela Início: o arquivo resumido numa linha e "o que você
// quer fazer?" em cartões de tarefa. Cada cartão leva à ferramenta já testada.
// As ferramentas completas seguem a regra de acesso do app: sem login, o
// cartão mostra cadeado e abre o login (não muda quem pode usar o quê).
import Icon from '../Icon.jsx';
import { artSizeMm, bleedOffsetsMm } from '../../imposition/layout.js';

const fmt = n => (Math.round(n * 10) / 10).toFixed(1).replace('.', ',');

const TASKS = [
  { id: 'nup',        tools: true,  title: 'Mudar tamanho',      desc: 'A4, A5, 10×15 ou o formato que precisar, com sangria.', glyph: 'resize' },
  { id: 'steprepeat', tools: true,  title: 'Várias por folha',   desc: 'Cartões, etiquetas e tags repetidos com marcas de corte.', glyph: 'grid' },
  { id: 'booklet',    tools: true,  title: 'Montar livreto',     desc: 'Páginas na ordem de dobra, frente e verso.', glyph: 'book' },
  { id: 'combinar',   tools: false, title: 'Juntar arquivos',    desc: 'Vários PDFs e imagens num arquivo só.', glyph: 'merge' },
  { id: 'crop',       tools: false, title: 'Corte e sangria',    desc: 'Conferir e ajustar o formato final e a sangria.', glyph: 'crop' },
  { id: 'modelos',    tools: false, title: 'Automações prontas', desc: 'Fluxos de um clique da Dayall e os seus.', glyph: 'bolt' },
];

const GLYPH = {
  resize: 'M4 9V4h5M20 15v5h-5M4 4l7 7M20 20l-7-7',
  grid:   'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  book:   'M12 6v14M12 6c-2-1.5-5-2-8-2v14c3 0 6 .5 8 2M12 6c2-1.5 5-2 8-2v14c-3 0-6 .5-8 2',
  merge:  'M4 4h6v8H4zM14 4h6v8h-6zM7 12v3h10v-3M12 15v5',
  crop:   'M6 2v16h16M2 6h16v16',
  bolt:   'M13 2L4 14h7l-1 8 9-12h-7z',
};

export default function PanelInicio({ state, toolsLocked, onPick }) {
  const pages = state?.pages ?? 1;
  const { artW, artH } = state?.boxes ? artSizeMm(state) : { artW: 0, artH: 0 };
  const bld = state?.boxes ? bleedOffsetsMm(state) : { left: 0, right: 0, top: 0, bot: 0 };
  const minBleed = Math.min(bld.left, bld.right, bld.top, bld.bot);
  const hasBleed = minBleed > 0.05;

  return (
    <div className="panel-content inicio">
      <div className="inicio-file">
        <Icon name="file" size={18} stroke={1.6} />
        <div className="inicio-file-txt">
          <strong title={state?.fileName}>{state?.fileName ?? 'Documento'}</strong>
          <span>{pages} {pages === 1 ? 'página' : 'páginas'}{artW > 0 && <> · <span className="mono">{fmt(artW)} × {fmt(artH)} mm</span></>}</span>
        </div>
      </div>
      <div className="inicio-chips">
        <span className={`inicio-chip ${hasBleed ? 'ok' : 'warn'}`}>
          {hasBleed ? `Sangria ${fmt(minBleed)} mm` : 'Sem sangria'}
        </span>
      </div>

      <div className="panel-section-title">O que você quer fazer?</div>
      <div className="inicio-cards">
        {TASKS.map(t => {
          const locked = t.tools && toolsLocked;
          return (
            <button key={t.id} type="button" className={`inicio-card${locked ? ' is-locked' : ''}`} onClick={() => onPick(t)}>
              <svg className="inicio-card-ico" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={GLYPH[t.glyph]} /></svg>
              <span className="inicio-card-title">{t.title}{locked && <Icon name="lock" size={12} stroke={2} />}</span>
              <span className="inicio-card-desc">{t.desc}</span>
            </button>
          );
        })}
      </div>
      {toolsLocked && (
        <p className="inicio-note">Os cartões com cadeado usam as ferramentas completas: crie uma conta gratuita para liberar.</p>
      )}
    </div>
  );
}
