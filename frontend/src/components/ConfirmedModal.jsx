/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Tela de boas-vindas após o usuário confirmar o e-mail (volta com ?confirmed=1).
// Mostra que a conta está ativa e que as Ferramentas avançadas já estão liberadas.
export default function ConfirmedModal({ email, onStart }) {
  return (
    <div className="confirm-screen">
      <div className="confirm-card">
        <div className="confirm-brand">
          <span className="confirm-brand-mark">PDF<span>all</span></span>
          <span className="confirm-brand-sep" />
          <span className="confirm-brand-sub">Dayall</span>
        </div>

        <div className="confirm-check" aria-hidden="true">
          <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M20 6L9 17l-5-5" />
          </svg>
        </div>

        <h1>E-mail confirmado!</h1>
        <p className="confirm-lead">
          {email ? <>Sua conta <strong>{email}</strong> está ativa.</> : 'Sua conta está ativa.'}
          {' '}Agora você tem acesso completo às <strong>Ferramentas</strong> de pré-impressão.
        </p>

        <ul className="confirm-perks">
          <li>Imposição e repetição na folha</li>
          <li>Sangria automática e marcas de corte</li>
          <li>Booklet, redimensionar e conversão CMYK</li>
          <li>Automações salvas na sua conta</li>
        </ul>

        <button className="confirm-btn" onClick={onStart}>Começar a usar →</button>
      </div>
    </div>
  );
}
