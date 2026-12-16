/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Modal de login / cadastro (Supabase Auth). Opcional — o app funciona sem login;
// entrar serve para salvar automações na nuvem (e, no futuro, planos).
import { useMemo, useState } from 'react';
import Icon from './Icon.jsx';
import { useAuth } from '../lib/AuthContext.jsx';

// Requisitos da senha (cadastro). Pelo menos 1 caractere especial é obrigatório.
const PW_RULES = [
  { id: 'len',     label: 'Mínimo 8 caracteres', test: v => v.length >= 8 },
  { id: 'letter',  label: 'Uma letra',           test: v => /[A-Za-z]/.test(v) },
  { id: 'number',  label: 'Um número',           test: v => /[0-9]/.test(v) },
  { id: 'special', label: 'Um caractere especial (!@#$…)', test: v => /[^A-Za-z0-9]/.test(v) },
];

// Extrai uma mensagem legível de QUALQUER formato de erro (Supabase, rede, etc.).
// Evita o "⚠ {}" — se nada útil vier, mostra um texto padrão.
function errMsg(e, fallback = 'Não foi possível concluir. Verifique sua conexão e tente novamente.') {
  if (!e) return fallback;
  if (typeof e === 'string') return e.trim() || fallback;
  const m = e.message || e.error_description || e.msg || e.error || e.hint;
  if (typeof m === 'string' && m.trim()) return m;
  try { const s = JSON.stringify(e); if (s && s !== '{}' && s !== '[]') return s; } catch { /* */ }
  return fallback;
}

export default function AuthModal({ onClose }) {
  const { signIn, signUp, resetPassword } = useAuth();
  const [mode, setMode]         = useState('login');   // 'login' | 'signup'
  const [name, setName]         = useState('');
  const [email, setEmail]       = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw]     = useState(false);
  const [purpose, setPurpose]   = useState('personal'); // 'personal' | 'company'
  const [company, setCompany]   = useState('');
  const [busy, setBusy]         = useState(false);
  const [error, setError]       = useState('');
  const [info, setInfo]         = useState('');
  const [exists, setExists]     = useState(false); // e-mail já cadastrado

  const isSignup = mode === 'signup';
  const isReset  = mode === 'reset';
  const pwChecks = useMemo(() => PW_RULES.map(r => ({ ...r, ok: r.test(password) })), [password]);
  const pwValid  = pwChecks.every(c => c.ok);

  const switchMode = (m) => { setMode(m); setError(''); setInfo(''); setExists(false); };
  const onEmail    = (v) => { setEmail(v); if (exists) setExists(false); };

  const submit = async (e) => {
    e.preventDefault();
    setError(''); setInfo(''); setExists(false);

    if (!email.trim()) { setError('Informe seu e-mail.'); return; }
    if (isSignup) {
      if (!name.trim())                     { setError('Informe seu nome.'); return; }
      if (!pwValid)                         { setError('A senha não atende aos requisitos.'); return; }
      if (purpose === 'company' && !company.trim()) { setError('Informe o nome da empresa.'); return; }
    }

    setBusy(true);
    try {
      if (isReset) {
        const { error } = await resetPassword(email.trim());
        if (error) { console.error('[PDFall Auth] reset:', error); setError(errMsg(error)); return; }
        setInfo('Enviamos um link de recuperação para o seu e-mail. Confira sua caixa de entrada (e o spam).');
      } else if (isSignup) {
        const meta = {
          name: name.trim(),
          purpose,
          company: purpose === 'company' ? company.trim() : null,
        };
        const { data, error } = await signUp(email.trim(), password, meta);
        // Conta já existe: ou o Supabase devolve erro "already registered",
        // ou (com anti-enumeração) devolve user com identities vazio.
        const already = error
          ? (error.code === 'user_already_exists' || /already.*(registered|exist)/i.test(error.message || ''))
          : (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0);
        if (already) { setExists(true); return; }
        if (error) { console.error('[PDFall Auth] signup:', error); setError(errMsg(error)); return; }
        // Se a confirmação de e-mail estiver DESLIGADA, o Supabase já devolve a
        // sessão pronta → o usuário entra direto (sem "confira seu e-mail").
        if (data?.session) { onClose?.(); return; }
        setInfo('Conta criada! Confira seu e-mail para confirmar o endereço e liberar as ferramentas.');
      } else {
        const { error } = await signIn(email.trim(), password);
        if (error) { console.error('[PDFall Auth] signin:', error); setError(errMsg(error)); return; }
        onClose?.();
      }
    } catch (err) {
      console.error('[PDFall Auth] exceção:', err);
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="auth-modal" onClick={e => e.stopPropagation()}>
        <button className="auth-close" onClick={onClose} title="Fechar" aria-label="Fechar">×</button>

        <div className="auth-brand">
          <span className="auth-brand-mark">PDF<span className="auth-brand-accent">all</span></span>
          <span className="auth-brand-sub">
            {isReset ? 'Recuperar senha' : isSignup ? 'Crie sua conta' : 'Bem-vindo de volta'}
          </span>
        </div>

        {!isReset && (
          <div className="auth-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={!isSignup}
              className={`auth-tab ${!isSignup ? 'is-active' : ''}`} onClick={() => switchMode('login')}>Entrar</button>
            <button type="button" role="tab" aria-selected={isSignup}
              className={`auth-tab ${isSignup ? 'is-active' : ''}`} onClick={() => switchMode('signup')}>Criar conta</button>
            <span className={`auth-tab-slider ${isSignup ? 'right' : ''}`} aria-hidden="true" />
          </div>
        )}

        {isReset && (
          <p className="auth-reset-hint">
            Informe o e-mail da sua conta e enviaremos um link para você criar uma nova senha.
          </p>
        )}

        <form onSubmit={submit} className="auth-form">
          {isSignup && (
            <label className="auth-field">
              <span>Nome</span>
              <input type="text" required autoComplete="name" value={name}
                onChange={e => setName(e.target.value)} placeholder="Seu nome" />
            </label>
          )}

          <label className="auth-field">
            <span>E-mail</span>
            <input type="email" required autoComplete="email" value={email}
              onChange={e => onEmail(e.target.value)} placeholder="voce@exemplo.com" />
          </label>

          {!isReset && (
            <label className="auth-field">
              <span>Senha</span>
              <div className="auth-pw-wrap">
                <input type={showPw ? 'text' : 'password'} required
                  minLength={isSignup ? 8 : 6}
                  autoComplete={isSignup ? 'new-password' : 'current-password'}
                  value={password} onChange={e => setPassword(e.target.value)}
                  placeholder={isSignup ? 'Crie uma senha forte' : 'Sua senha'} />
                <button type="button" className="auth-pw-toggle" onClick={() => setShowPw(s => !s)}
                  title={showPw ? 'Ocultar' : 'Mostrar'} aria-label={showPw ? 'Ocultar senha' : 'Mostrar senha'}>
                  {showPw ? <Icon name="eyeOff" size={16} /> : <Icon name="eye" size={16} />}
                </button>
              </div>
              {mode === 'login' && (
                <button type="button" className="auth-forgot" onClick={() => switchMode('reset')}>
                  Esqueci minha senha
                </button>
              )}
            </label>
          )}

          {isSignup && (
            <ul className="auth-pw-rules">
              {pwChecks.map(c => (
                <li key={c.id} className={c.ok ? 'ok' : ''}>
                  <span className="auth-pw-dot">{c.ok ? '✓' : '•'}</span>{c.label}
                </li>
              ))}
            </ul>
          )}

          {isSignup && (
            <div className="auth-field">
              <span>Finalidade de uso</span>
              <div className="auth-purpose">
                <button type="button" className={`auth-purpose-card ${purpose === 'personal' ? 'is-active' : ''}`}
                  onClick={() => setPurpose('personal')}>
                  <span className="auth-purpose-ico"><Icon name="user" size={20} /></span>
                  <span className="auth-purpose-t">Pessoal</span>
                  <span className="auth-purpose-d">Uso individual</span>
                </button>
                <button type="button" className={`auth-purpose-card ${purpose === 'company' ? 'is-active' : ''}`}
                  onClick={() => setPurpose('company')}>
                  <span className="auth-purpose-ico"><Icon name="building" size={20} /></span>
                  <span className="auth-purpose-t">Empresa</span>
                  <span className="auth-purpose-d">Uso profissional</span>
                </button>
              </div>
            </div>
          )}

          {isSignup && purpose === 'company' && (
            <label className="auth-field auth-field-reveal">
              <span>Nome da empresa</span>
              <input type="text" required autoComplete="organization" value={company}
                onChange={e => setCompany(e.target.value)} placeholder="Nome da sua empresa" />
            </label>
          )}

          {exists && (
            <div className="auth-exists">
              <span className="auth-exists-txt">⚠ Já existe uma conta com esse e-mail.</span>
              <button type="button" className="auth-exists-btn" onClick={() => switchMode('login')}>
                Entrar nessa conta
              </button>
            </div>
          )}
          {error && <p className="auth-error">⚠ {error}</p>}
          {info  && <p className="auth-info">{info}</p>}

          <button type="submit" className="btn-primary auth-submit" disabled={busy}>
            {busy ? 'Aguarde…' : isReset ? 'Enviar link de recuperação' : isSignup ? 'Criar conta' : 'Entrar'}
          </button>

          {isSignup && (
            <p className="auth-note">
              Suas automações ficam salvas na sua conta e sincronizam entre seus dispositivos.
            </p>
          )}
        </form>

        <div className="auth-switch">
          {isReset ? (
            <><button className="auth-link" onClick={() => switchMode('login')}>← Voltar para entrar</button></>
          ) : isSignup ? (
            <>Já tem conta? <button className="auth-link" onClick={() => switchMode('login')}>Entrar</button></>
          ) : (
            <>Não tem conta? <button className="auth-link" onClick={() => switchMode('signup')}>Criar conta</button></>
          )}
        </div>
      </div>
    </div>
  );
}
