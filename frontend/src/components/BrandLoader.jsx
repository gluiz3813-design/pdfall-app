/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Indicador de processamento com o gesto da marca Dayall: o traço que sublinha
// o logotipo se desenha e termina no ponto. Usado onde o app está trabalhando
// (abrir arquivo, gerar, carregar ferramentas). Com movimento reduzido, fica
// estático. Sempre acompanhado de um texto dizendo O QUE está acontecendo.
import './brandLoader.css';

export default function BrandLoader({ message, size = 'md', tone = 'auto' }) {
  return (
    <div className={`brand-loader bl-${size} bl-${tone}`} role="status" aria-live="polite">
      <svg viewBox="0 0 120 44" aria-hidden="true" focusable="false">
        <path className="bl-track" d="M6 34 H86 Q100 34 104 20" />
        <path className="bl-stroke" d="M6 34 H86 Q100 34 104 20" pathLength="100" />
        <circle className="bl-dot" cx="112" cy="14" r="4.2" />
      </svg>
      {message ? <p className="bl-msg">{message}</p> : <span className="bl-sr">Carregando</span>}
    </div>
  );
}
