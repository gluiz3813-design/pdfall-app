/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Gerenciador de modelos (import/export) — aberto pelo ícone de configurações
// no cabeçalho. Exporta tudo ou por ferramenta; importa mesclando com resolução
// de conflito. Toda a persistência fica em presetStore (localStorage).

import { useState, useRef } from 'react';
import { exportPresets, importPresets, validateImport, summarize } from '../utils/presetStore.js';

const TOOL_LABELS = {
  nup: 'Redimensionar',
  imposicao: 'Imposição',
  steprepeat: 'Step & Repeat',
  booklet: 'Booklet',
  corte: 'Corte e empilha',
};

// Dispara o download de um objeto como arquivo .json (mecanismo padrão de navegador).
function downloadJSON(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function PresetManager({ onClose }) {
  const [pending, setPending] = useState(null);   // { payload, summary } aguardando confirmação
  const [conflict, setConflict] = useState('rename');
  const [result, setResult] = useState(null);
  const fileRef = useRef(null);

  const all = summarize(exportPresets());
  const availableTools = all.perTool.map(t => t.kind);

  const handleExportAll = () => {
    downloadJSON(exportPresets(), 'pdfall-modelos.json');
  };
  const handleExportTool = kind => {
    downloadJSON(exportPresets(kind), `pdfall-modelos-${kind}.json`);
  };

  const handleFile = async e => {
    const file = e.target.files?.[0];
    if (fileRef.current) fileRef.current.value = '';
    if (!file) return;
    try {
      const payload = JSON.parse(await file.text());
      if (!validateImport(payload)) { setResult({ error: 'Arquivo inválido ou de outro formato.' }); return; }
      setPending({ payload, summary: summarize(payload) });
      setResult(null);
    } catch {
      setResult({ error: 'Não foi possível ler o arquivo (JSON inválido).' });
    }
  };

  const confirmImport = () => {
    const stat = importPresets(pending.payload, conflict);
    setResult({ stat });
    setPending(null);
  };

  return (
    <div className="preset-modal-backdrop" onClick={onClose}>
      <div className="preset-modal" onClick={e => e.stopPropagation()}>
        <h2>Meus modelos</h2>
        <p className="sub">Modelos ficam salvos apenas neste navegador. Use exportar/importar para levá-los a outro computador ou compartilhar com um colega.</p>

        {/* Exportar */}
        <div className="modal-section">
          <div className="modal-section-title">Exportar</div>
          {all.total === 0 ? (
            <p style={{ fontSize: 12, color: 'var(--muted)' }}>Nenhum modelo salvo ainda.</p>
          ) : (
            <>
              <button className="btn primary" style={{ width: '100%', marginBottom: 8 }} onClick={handleExportAll}>
                Exportar todos ({all.total})
              </button>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {availableTools.map(kind => (
                  <button key={kind} className="btn" onClick={() => handleExportTool(kind)}>
                    {TOOL_LABELS[kind] ?? kind}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Importar */}
        <div className="modal-section">
          <div className="modal-section-title">Importar</div>
          <input ref={fileRef} type="file" accept="application/json,.json" style={{ display: 'none' }} onChange={handleFile} />
          <button className="btn" style={{ width: '100%' }} onClick={() => fileRef.current?.click()}>
            Escolher arquivo de modelos…
          </button>

          {pending && (
            <div style={{ marginTop: 12, padding: 11, border: '1px solid var(--line)', borderRadius: 10 }}>
              <p style={{ fontSize: 12.5, margin: '0 0 8px' }}>
                O arquivo contém <strong>{pending.summary.total}</strong> modelo(s):
              </p>
              <ul style={{ fontSize: 12, color: 'var(--muted)', margin: '0 0 10px', paddingLeft: 18 }}>
                {pending.summary.perTool.map(t => (
                  <li key={t.kind}>{TOOL_LABELS[t.kind] ?? t.kind}: {t.count}</li>
                ))}
              </ul>
              <div className="modal-section-title">Se um nome já existir</div>
              <div className="imp-rot-group" style={{ marginBottom: 10 }}>
                <button className={`imp-rot-btn${conflict === 'rename' ? ' active' : ''}`} onClick={() => setConflict('rename')}>Manter os dois</button>
                <button className={`imp-rot-btn${conflict === 'overwrite' ? ' active' : ''}`} onClick={() => setConflict('overwrite')}>Sobrescrever</button>
                <button className={`imp-rot-btn${conflict === 'skip' ? ' active' : ''}`} onClick={() => setConflict('skip')}>Pular</button>
              </div>
              <div className="modal-actions">
                <button className="btn" onClick={() => setPending(null)}>Cancelar</button>
                <button className="btn primary" onClick={confirmImport}>Importar</button>
              </div>
            </div>
          )}

          {result?.error && <p style={{ fontSize: 12, color: 'var(--warn, #e8a13c)', marginTop: 8 }}>⚠ {result.error}</p>}
          {result?.stat && (
            <p style={{ fontSize: 12, color: 'var(--muted)', marginTop: 8 }}>
              Importado: {result.stat.added} novo(s)
              {result.stat.renamed ? `, ${result.stat.renamed} renomeado(s)` : ''}
              {result.stat.overwritten ? `, ${result.stat.overwritten} sobrescrito(s)` : ''}
              {result.stat.skipped ? `, ${result.stat.skipped} pulado(s)` : ''}.
            </p>
          )}
        </div>

        <div className="modal-actions">
          <button className="btn" onClick={onClose}>Fechar</button>
        </div>
      </div>
    </div>
  );
}
