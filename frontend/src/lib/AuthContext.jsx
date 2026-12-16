/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Sessão de autenticação (Supabase Auth). NÃO bloqueia o app: se o Supabase não
// estiver configurado, `enabled` = false e tudo segue anônimo/local.
import { createContext, useContext, useEffect, useState } from 'react';
import { supabase } from './supabase.js';

const AuthCtx = createContext({ user: null, loading: true, enabled: false });

export function AuthProvider({ children }) {
  const [user, setUser]       = useState(null);
  const [role, setRole]       = useState(null);   // 'dev' | 'equipe' | 'user' | null
  const [loading, setLoading] = useState(!!supabase);
  const [recovery, setRecovery] = useState(false); // veio de um link de "nova senha"

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setUser(data.session?.user ?? null);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      setUser(session?.user ?? null);
      // Link de recuperação processado → abre a tela de definir nova senha.
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
    });
    return () => { active = false; sub.subscription.unsubscribe(); };
  }, []);

  // Papel do usuário (para liberar edição da biblioteca global ao 'dev').
  useEffect(() => {
    if (!supabase || !user) { setRole(null); return; }
    let active = true;
    supabase.from('profiles').select('role').eq('id', user.id).maybeSingle()
      .then(({ data }) => { if (active) setRole(data?.role ?? 'user'); })
      .catch(() => { if (active) setRole('user'); });
    return () => { active = false; };
  }, [user]);

  const value = {
    user,
    role,
    isDev: role === 'dev',
    loading,
    enabled: !!supabase,
    signIn:  (email, password) => supabase.auth.signInWithPassword({ email, password }),
    // meta: { name, purpose: 'personal'|'company', company } → vai p/ user_metadata.
    // SEM emailRedirectTo: o Supabase usa a Site URL (sempre válida) e anexa
    // #...&type=signup ao voltar; o app detecta esse type e mostra a tela de
    // confirmação. Assim o cadastro não depende da allowlist de Redirect URLs.
    signUp:  (email, password, meta = {}) => supabase.auth.signUp({
      email, password, options: { data: meta },
    }),
    signOut: () => supabase.auth.signOut(),
    // Recuperação de senha: envia e-mail com link que volta pela Site URL com
    // #...&type=recovery; o app abre a tela de "nova senha" (updatePassword).
    resetPassword: (email) => supabase.auth.resetPasswordForEmail(email),
    updatePassword: (password) => supabase.auth.updateUser({ password }),
    recovery,
    clearRecovery: () => setRecovery(false),
  };

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => useContext(AuthCtx);
