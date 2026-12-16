/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Painel admin de relatos de bug — VISÍVEL SÓ PARA O 'dev'. Lista os relatos,
// mostra o print (via URL assinada do bucket privado) e permite mudar o status.
// A leitura é protegida no banco por RLS (só o papel 'dev' recebe linhas); este
// componente também só é montado quando isDev.
import { useState, useEffect, useCallback } from 'react';
import Icon from './Icon.jsx';
import { fetchBugReports, signAttachment, updateBugStatus, deleteBugReport } from '../lib/bugReports.js';
import { fetchErrorLogs, deleteErrorLog } from '../lib/errorLog.js';

const SOURCE_LABEL = {
  errorboundary: 'crash de tela',
  window: 'erro global',
  unhandledrejection: 'promessa não tratada',
  caught: 'capturado',
};

const FILTERS = [
  { id: 'todos',     label: 'Todos' },
  { id: 'novo',      label: 'Novos' },
  { id: 'lido',      label: 'Lidos' },
  { id: 'resolvido', label: 'Resolvidos' },
];
const STATUS_NEXT = { novo: 'lido', lido: 'resolvido', resolvido: 'novo' };
const STATUS_LABEL = { novo: 'Novo', lido: 'Lido', resolvido: 'Resolvido' };

function fmtDate(iso) {
  try { return new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); }
  catch { return iso; }
}

export default function BugReportsAdmin({ onClose }) {
  const [tab, setTab] = useState('relatos');   // 'relatos' | 'erros'
  const [filter, setFilter] = useState('todos');
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState('');
  const [urls, setUrls]       = useState({});   // image_path → signed URL
  const [zoom, setZoom]       = useState(null);  // URL ampliada

  const [logs, setLogs]         = useState([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError]     = useState('');

  const loadLogs = useCallback(async () => {
    setLogsLoading(true);
    setLogsError('');
    const { data, error } = await fetchErrorLogs(150);
    if (error) { setLogsError(error.message); setLogs([]); }
    else setLogs(data);
    setLogsLoading(false);
  }, []);

  useEffect(() => { if (tab === 'erros') loadLogs(); }, [tab, loadLogs]);

  const removeLog = async (l) => {
    setLogs(prev => prev.filter(x => x.id !== l.id));
    const { error } = await deleteErrorLog(l.id);
    if (error) { setLogsError(error.message); loadLogs(); }
  };

  const load = useCallback(async (f) => {
    setLoading(true);
    setError('');
    const { data, error } = await fetchBugReports({ status: f });
    if (error) { setError(error.message); setReports([]); setLoading(false); return; }
    setReports(data);
    setLoading(false);
    // Assina os prints (URLs temporárias do bucket privado) em paralelo.
    const withImg = data.filter(r => r.image_path);
    const signed = await Promise.all(withImg.map(async r => [r.image_path, await signAttachment(r.image_path)]));
    setUrls(prev => {
      const next = { ...prev };
      for (const [path, url] of signed) if (url) next[path] = url;
      return next;
    });
  }, []);

  useEffect(() => { load(filter); }, [filter, load]);

  const changeStatus = async (r) => {
    const next = STATUS_NEXT[r.status] ?? 'lido';
    setReports(prev => prev.map(x => x.id === r.id ? { ...x, status: next } : x));
    const { error } = await updateBugStatus(r.id, next);
    if (error) { setError(error.message); load(filter); }
  };

  // Responder: abre o cliente de e-mail do dev já preenchido, citando o relato.
  const reply = (r) => {
    if (!r.email) return;
    const subject = 'Re: seu relato no PDFall';
    const quoted = (r.message ?? '').split('\n').map(l => `> ${l}`).join('\n');
    const body =
      `Olá,\n\nObrigado pelo seu relato no PDFall. \n\n` +
      `Sobre o que você enviou:\n${quoted}\n\n` +
      `— Equipe PDFall / Dayall`;
    const href = `mailto:${encodeURIComponent(r.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    try { window.location.href = href; } catch { /* */ }
  };

  const remove = async (r) => {
    if (!window.confirm('Apagar este relato definitivamente? O print anexo também será removido.')) return;
    setReports(prev => prev.filter(x => x.id !== r.id));
    const { error } = await deleteBugReport(r.id, r.image_path);
    if (error) { setError(error.message); load(filter); }
  };

  const counts = reports.length;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="bugadmin" onClick={e => e.stopPropagation()}>
        <button className="auth-close" onClick={onClose} title="Fechar" aria-label="Fechar">×</button>

        <div className="bugadmin-head">
          <h2>Painel do dev</h2>
          <div className="bugadmin-tabs">
            <button
              className={`bugadmin-tab${tab === 'relatos' ? ' is-active' : ''}`}
              onClick={() => setTab('relatos')}
            >Relatos de bug</button>
            <button
              className={`bugadmin-tab${tab === 'erros' ? ' is-active' : ''}`}
              onClick={() => setTab('erros')}
            >Erros capturados</button>
          </div>
        </div>

        {tab === 'erros' ? (
          <>
            <div className="bugadmin-filters">
              <span className="bugadmin-logcount">
                {logsLoading ? 'Carregando…' : `${logs.length} erro(s) recentes`}
              </span>
              <button className="bugadmin-refresh" onClick={loadLogs} title="Atualizar">↻</button>
            </div>
            {logsError && <p className="auth-error" style={{ padding: '0 4px' }}>⚠ {logsError}</p>}
            <div className="bugadmin-list">
              {!logsLoading && logs.length === 0 && !logsError && (
                <div className="bugadmin-empty">Nenhum erro capturado.</div>
              )}
              {logs.map(l => (
                <div key={l.id} className="bugadmin-card status-novo">
                  <div className="bugadmin-card-top">
                    <div className="bugadmin-meta">
                      <span className="bugadmin-email">{SOURCE_LABEL[l.source] ?? l.source}</span>
                      <span className="bugadmin-date">{fmtDate(l.created_at)}</span>
                    </div>
                    <button className="bugadmin-act delete" onClick={() => removeLog(l)} title="Apagar" aria-label="Apagar"><Icon name="trash" size={14} /></button>
                  </div>
                  <p className="bugadmin-msg">{l.message}</p>
                  {(l.stack || l.url || l.context) && (
                    <details className="bugadmin-ctx">
                      <summary>Detalhes técnicos</summary>
                      <pre>{l.url ? `URL: ${l.url}\n` : ''}{l.user_agent ? `UA: ${l.user_agent}\n` : ''}{l.context ? `Contexto: ${JSON.stringify(l.context)}\n` : ''}{l.stack ? `\n${l.stack}` : ''}</pre>
                    </details>
                  )}
                </div>
              ))}
            </div>
          </>
        ) : (
        <>
        <div className="bugadmin-subhead">{loading ? 'Carregando…' : `${counts} relato(s)`}</div>
        <div className="bugadmin-filters" role="tablist">
          {FILTERS.map(f => (
            <button
              key={f.id}
              className={`bugadmin-filter${filter === f.id ? ' is-active' : ''}`}
              onClick={() => setFilter(f.id)}
            >{f.label}</button>
          ))}
          <button className="bugadmin-refresh" onClick={() => load(filter)} title="Atualizar">↻</button>
        </div>

        {error && <p className="auth-error" style={{ padding: '0 4px' }}>⚠ {error}</p>}

        <div className="bugadmin-list">
          {!loading && reports.length === 0 && !error && (
            <div className="bugadmin-empty">Nenhum relato {filter !== 'todos' ? 'nesse status' : 'ainda'}.</div>
          )}

          {reports.map(r => (
            <div key={r.id} className={`bugadmin-card status-${r.status}`}>
              <div className="bugadmin-card-top">
                <div className="bugadmin-meta">
                  <span className="bugadmin-email">{r.email ?? 'sem e-mail'}</span>
                  <span className="bugadmin-date">{fmtDate(r.created_at)}</span>
                </div>
                <button
                  className={`bugadmin-status status-${r.status}`}
                  onClick={() => changeStatus(r)}
                  title="Clique para mudar o status"
                >{STATUS_LABEL[r.status] ?? r.status}</button>
              </div>

              <p className="bugadmin-msg">{r.message}</p>

              {r.image_path && (
                urls[r.image_path]
                  ? <img
                      className="bugadmin-img"
                      src={urls[r.image_path]}
                      alt="Print anexado"
                      onClick={() => setZoom(urls[r.image_path])}
                    />
                  : <div className="bugadmin-img-loading">carregando print…</div>
              )}

              {r.context && (
                <details className="bugadmin-ctx">
                  <summary>Contexto técnico</summary>
                  <pre>{JSON.stringify(r.context, null, 2)}
{r.user_agent ? `\nUA: ${r.user_agent}` : ''}</pre>
                </details>
              )}

              <div className="bugadmin-actions">
                <button
                  className="bugadmin-act reply"
                  onClick={() => reply(r)}
                  disabled={!r.email}
                  title={r.email ? `Responder ${r.email}` : 'Relato sem e-mail'}
                ><Icon name="mail" size={14} /> Responder</button>
                <button
                  className="bugadmin-act delete"
                  onClick={() => remove(r)}
                  title="Apagar relato"
                ><Icon name="trash" size={14} /> Apagar</button>
              </div>
            </div>
          ))}
        </div>
        </>
        )}
      </div>

      {zoom && (
        <div className="bugadmin-zoom" onClick={() => setZoom(null)}>
          <img src={zoom} alt="Print ampliado" />
        </div>
      )}
    </div>
  );
}
