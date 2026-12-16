/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Gerenciador de automações em modal — permite criar, editar, organizar em
// pastas e PUBLICAR (dev) sem precisar abrir um PDF. "Executar" fica desabilitado
// aqui (não há documento); para rodar, abra um arquivo no fluxo normal.
import PanelModelos from './PanelModelos.jsx';

export default function AutomationsManager({ onClose }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="automations-modal" onClick={e => e.stopPropagation()}>
        <div className="automations-modal-head">
          <span className="automations-modal-title">Automações</span>
          <button className="preset-icon-btn" onClick={onClose} title="Fechar">×</button>
        </div>
        <div className="automations-modal-body">
          {/* state sem pdfBytes → só edição/organização/publicação (Executar off) */}
          <PanelModelos state={{}} onNewDoc={() => {}} simple={false} />
        </div>
      </div>
    </div>
  );
}
