/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Modal "Reportar um problema": o usuário logado descreve o bug e pode anexar um
// print (escolher arquivo, arrastar ou colar com Ctrl+V). Envia para o Supabase.
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import Icon from './Icon.jsx';
import { useAuth } from '../lib/AuthContext.jsx';
import { submitBugReport, ACCEPTED_IMAGE, MAX_IMAGE_BYTES } from '../lib/bugReports.js';

export default function BugReportModal({ onClose, context }) {
  const { user } = useAuth();
  const [message, setMessage] = useState('');
  const [file, setFile]       = useState(null);
  const [busy, setBusy]       = useState(false);
  const [error, setError]     = useState('');
  const [done, setDone]       = useState(false);
  const [doneWarn, setDoneWarn] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef(null);

  // Preview via object URL — derivado do arquivo (sem state) e liberado no cleanup.
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => {
    if (!preview) return;
    return () => URL.revokeObjectURL(preview);
  }, [preview]);

  const pickFile = useCallback((f) => {
    if (!f) return;
    if (!ACCEPTED_IMAGE.test(f.type)) { setError('A imagem deve ser PNG, JPG, WEBP ou GIF.'); return; }
    if (f.size > MAX_IMAGE_BYTES)     { setError('A imagem é muito grande (máx. 6 MB).'); return; }
    setError('');
    setFile(f);
  }, []);

  // Colar print (Ctrl+V) enquanto o modal está aberto.
  useEffect(() => {
    const onPaste = (e) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const it of items) {
        if (it.type?.startsWith('image/')) {
          const f = it.getAsFile();
          if (f) { pickFile(f); e.preventDefault(); break; }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [pickFile]);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    if (!message.trim()) { setError('Descreva o problema antes de enviar.'); return; }
    setBusy(true);
    try {
      const { error, warning } = await submitBugReport({ user, message, imageFile: file, context });
      if (error) { setError(error.message); return; }
      setDoneWarn(warning ?? '');
      setDone(true);
    } finally {
      setBusy(false);
    }
  };

  const onDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer?.files?.[0];
    if (f) pickFile(f);
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="bug-modal" onClick={e => e.stopPropagation()}>
        <button className="auth-close" onClick={onClose} title="Fechar" aria-label="Fechar">×</button>

        {done ? (
          <div className="bug-done">
            <div className="bug-done-ico" aria-hidden="true">✓</div>
            <h3>Relato enviado!</h3>
            <p>Obrigado por ajudar a melhorar o PDFall. Vamos analisar o quanto antes.</p>
            {doneWarn && <p className="auth-error">⚠ {doneWarn}</p>}
            <button className="btn-primary" onClick={onClose}>Fechar</button>
          </div>
        ) : (
          <>
            <div className="bug-head">
              <span className="bug-head-ico"><Icon name="bug" size={24} /></span>
              <div>
                <h3>Reportar um problema</h3>
                <p>Encontrou um bug ou algo estranho? Conte o que aconteceu — se puder, anexe um print.</p>
              </div>
            </div>

            <form onSubmit={submit} className="bug-form">
              <label className="auth-field">
                <span>O que aconteceu?</span>
                <textarea
                  className="bug-textarea"
                  value={message}
                  onChange={e => setMessage(e.target.value)}
                  placeholder="Ex.: ao redimensionar o arquivo X para A4, apareceu uma borda branca no lado direito…"
                  rows={5}
                  maxLength={5000}
                  autoFocus
                />
              </label>

              <div className="auth-field">
                <span>Print (opcional)</span>
                {preview ? (
                  <div className="bug-preview">
                    <img src={preview} alt="Pré-visualização do anexo" />
                    <div className="bug-preview-info">
                      <span className="bug-preview-name">{file?.name || 'imagem colada'}</span>
                      <button type="button" className="bug-preview-remove" onClick={() => setFile(null)}>
                        Remover
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    className={`bug-drop${dragOver ? ' is-over' : ''}`}
                    onClick={() => inputRef.current?.click()}
                    onDragOver={e => { e.preventDefault(); setDragOver(true); }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={onDrop}
                    role="button"
                    tabIndex={0}
                    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click(); }}
                  >
                    <span className="bug-drop-ico"><Icon name="image" size={22} /></span>
                    <span>Clique para escolher, arraste aqui ou cole com <kbd>Ctrl</kbd>+<kbd>V</kbd></span>
                    <span className="bug-drop-hint">PNG, JPG, WEBP ou GIF · até 6 MB</span>
                  </div>
                )}
                <input
                  ref={inputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  style={{ display: 'none' }}
                  onChange={e => { pickFile(e.target.files?.[0]); e.target.value = ''; }}
                />
              </div>

              {error && <p className="auth-error">⚠ {error}</p>}

              <button type="submit" className="btn-primary bug-submit" disabled={busy}>
                {busy ? 'Enviando…' : 'Enviar relato'}
              </button>
              <p className="bug-note">
                Enviado como <strong>{user?.email}</strong>. Só a equipe do PDFall vê seu relato.
              </p>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
