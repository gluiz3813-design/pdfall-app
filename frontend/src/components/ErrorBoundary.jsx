/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Rede de segurança: se QUALQUER componente quebrar em render, mostra uma tela de
// recuperação amigável (em vez da tela branca) com opção de recarregar e de
// copiar o erro para colar no relato de bug. Sem isso, um único erro derruba o
// app inteiro e o usuário fica sem saída.
import { Component } from 'react';
import Icon from './Icon.jsx';
import { logError } from '../lib/errorLog.js';

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null, copied: false };
  }

  static getDerivedStateFromError(error) {
    return { error, copied: false };
  }

  componentDidCatch(error, info) {
    console.error('[PDFall] Erro capturado pelo ErrorBoundary:', error, info?.componentStack);
    logError(error, 'errorboundary', { componentStack: (info?.componentStack ?? '').slice(0, 2000) });
  }

  handleReload = () => { try { location.reload(); } catch { /* */ } };

  handleCopy = async () => {
    const { error } = this.state;
    const txt = `PDFall — erro\n${error?.message ?? error}\n\n${error?.stack ?? ''}\n\nUA: ${navigator.userAgent}`;
    try { await navigator.clipboard.writeText(txt); this.setState({ copied: true }); }
    catch { /* clipboard indisponível */ }
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash-screen">
        <div className="crash-card">
          <div className="crash-ico"><Icon name="alert" size={36} /></div>
          <h1>Algo deu errado</h1>
          <p>
            O PDFall encontrou um erro inesperado. Seus arquivos não saem do seu computador —
            nada foi enviado. Recarregue a página para continuar.
          </p>
          <p className="crash-detail">{String(this.state.error?.message ?? this.state.error)}</p>
          <div className="crash-actions">
            <button className="crash-btn crash-btn-primary" onClick={this.handleReload}>
              Recarregar página
            </button>
            <button className="crash-btn" onClick={this.handleCopy}>
              {this.state.copied ? 'Copiado ✓' : 'Copiar detalhes do erro'}
            </button>
          </div>
          <p className="crash-note">
            Se acontecer de novo, use o botão “Reportar bug” e cole os detalhes copiados.
          </p>
        </div>
      </div>
    );
  }
}
