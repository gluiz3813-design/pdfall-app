/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Painel discreto (canto inferior esquerdo) com os downloads em andamento.
import Icon from './Icon.jsx';

export default function DownloadDock({ jobs, onDismiss }) {
  if (!jobs.length) return null;
  return (
    <div className="dl-dock" role="status" aria-live="polite">
      {jobs.map(j => (
        <div key={j.id} className={`dl-job is-${j.state}`}>
          <div className="dl-job-top">
            <Icon name={j.state === 'error' ? 'alert' : j.state === 'done' ? 'check' : 'file'} size={15} />
            <span className="dl-job-name" title={j.fileName}>{j.fileName}</span>
            {j.state !== 'running' && (
              <button type="button" className="dl-job-x" onClick={() => onDismiss(j.id)} aria-label="Fechar">×</button>
            )}
          </div>
          <div className="dl-job-status">
            {j.state === 'done' ? 'Pronto — arquivo salvo' : j.state === 'error' ? j.error : (j.status || 'Preparando…')}
          </div>
          {j.state === 'running' && (
            <div className="dl-job-bar">
              {typeof j.pct === 'number' ? <i style={{ width: `${j.pct}%` }} /> : <i className="is-indet" />}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
