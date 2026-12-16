/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Definir NOVA SENHA — abre quando o usuário volta de um link de recuperação
// (evento PASSWORD_RECOVERY). A sessão de recuperação já está ativa; só falta
// gravar a nova senha via updateUser.
import { useState, useMemo } from 'react';
import Icon from './Icon.jsx';
import { useAuth } from '../lib/AuthContext.jsx';

const PW_RULES = [
  { id: 'len',     label: 'Mínimo 8 caracteres', test: v => v.length >= 8 },
  { id: 'letter',  label: 'Uma letra',           test: v => /[A-Za-z]/.test(v) },
  { id: 'number',  label: 'Um número',           test: v => /[0-9]/.test(v) },
  { id: 'special', label: 'Um caractere especial (!@#$…)', test: v => /[^A-Za-z0-9]/.test(v) },
];

export default function SetPasswordModal({ onDone }) {
  const { updatePassword } = useAuth();
  const [password, setPassword] = useState('');
  const [showPw, setShowPw]     = useState(false);
  const [busy, setBusy]         = useState(false);
  const [error, setError]       = useState('');
  const [done, setDone]         = useState(false);

  const checks = useMemo(() => PW_RULES.map(r => ({ ...r, ok: r.test(password) })), [password]);
  const valid  = checks.every(c => c.ok);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!valid) { setError('A senha não atende aos requisitos.'); return; }
    setBusy(true);
    try {
      const { error } = await updatePassword(password);
      if (error) { setError(error.message || 'Não foi possível alterar a senha.'); return; }
      setDone(true);
    } catch (err) {
      setError(err?.message ?? String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-overlay">
      <div className="auth-modal" onClick={e => e.stopPropagation()}>
        <div className="auth-brand">
          <span className="auth-brand-mark">PDF<span className="auth-brand-accent">all</span></span>
          <span className="auth-brand-sub">{done ? 'Senha alterada' : 'Criar nova senha'}</span>
        </div>

        {done ? (
          <div style={{ textAlign: 'center' }}>
            <p className="auth-info" style={{ marginBottom: 18 }}>
              ✓ Sua senha foi alterada com sucesso. Você já está conectado.
            </p>
            <button className="btn-primary auth-submit" onClick={onDone}>Ir para as ferramentas →</button>
          </div>
        ) : (
          <form onSubmit={submit} className="auth-form">
            <p className="auth-reset-hint">Escolha uma nova senha para a sua conta.</p>

            <label className="auth-field">
              <span>Nova senha</span>
              <div className="auth-pw-wrap">
                <input type={showPw ? 'text' : 'password'} required minLength={8}
                  autoComplete="new-password" autoFocus
                  value={password} onChange={e => setPassword(e.target.value)}
                  placeholder="Crie uma senha forte" />
                <button type="button" className="auth-pw-toggle" onClick={() => setShowPw(s => !s)}
                  title={showPw ? 'Ocultar' : 'Mostrar'} aria-label={showPw ? 'Ocultar senha' : 'Mostrar senha'}>
                  {showPw ? <Icon name="eyeOff" size={16} /> : <Icon name="eye" size={16} />}
                </button>
              </div>
            </label>

            <ul className="auth-pw-rules">
              {checks.map(c => (
                <li key={c.id} className={c.ok ? 'ok' : ''}>
                  <span className="auth-pw-dot">{c.ok ? '✓' : '•'}</span>{c.label}
                </li>
              ))}
            </ul>

            {error && <p className="auth-error">⚠ {error}</p>}

            <button type="submit" className="btn-primary auth-submit" disabled={busy}>
              {busy ? 'Aguarde…' : 'Salvar nova senha'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
