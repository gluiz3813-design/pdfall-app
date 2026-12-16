# backend — Supabase (Fase 1: prova de conceito)

Prepara o backend descrito em [`../docs/plano-backend.md`](../docs/plano-backend.md).
**Nada foi publicado nem aplicado a nenhum banco.** São artefatos prontos para,
juntos, criarmos o projeto Supabase e fazer o deploy.

## O que já está pronto aqui (código, sem conta)

```
backend/
├── supabase/
│   ├── functions/
│   │   ├── _shared/cutStack.mjs     matemática PURA (portada VERBATIM do frontend)
│   │   └── cut-stack/index.ts       Edge Function PoC (Deno) — Corte-e-empilha
│   └── migrations/
│       └── 0001_schema.sql          profiles/roles, plans, subscriptions, automations + RLS
├── tests/
│   └── test-cutstack-parity.mjs     prova: matemática do backend == frontend (fidelidade QI)
└── README.md
```

- **Edge Function `cut-stack`** — recebe só números (`{cols, rows, pageCount, duplex?, flipEdge?}`)
  e devolve o mapa de páginas por célula. O arquivo do usuário **nunca sobe**.
- **Paridade validada:** `node backend/tests/test-cutstack-parity.mjs` → **8521 casos idênticos**
  ao frontend. Se divergir, a fidelidade quebrou.
- **Schema + RLS:** globais só editáveis por `dev`; privadas só pelo dono; papel
  `equipe` vê/usa globais mas não edita; todos entram no plano `free` (Stripe preparado).

## O que precisa de VOCÊ (conta Supabase) — faremos juntos

> Requer o [Supabase CLI](https://supabase.com/docs/guides/cli). **Confirme os
> comandos na doc atual antes de rodar — o Supabase muda a CLI de tempos em tempos.**

1. Criar o projeto no painel do Supabase (guarde a URL e as chaves `anon`/`service_role`).
2. Na pasta `backend/`:
   ```bash
   supabase init                 # se ainda não houver supabase/config.toml
   supabase link --project-ref <REF_DO_PROJETO>
   supabase db push              # aplica migrations/0001_schema.sql
   supabase functions deploy cut-stack
   ```
3. Promover você a `dev` (uma vez), via SQL no painel:
   ```sql
   update public.profiles set role = 'dev' where email = 'SEU_EMAIL';
   ```
4. Testar a função (curl/Insomnia) com um POST de exemplo e conferir o mapa.

## Próximas fases (depois desta PoC)

- **Fase 2** — migrar as outras 3 calculadoras (imposição, step&repeat, booklet)
  para Edge Functions, cada uma com seu teste de paridade.
- **Fase 3** — ligar o frontend às APIs (loading/erro/retry), migrar as automações
  locais para a tabela `automations` e publicar.

**Regras:** não publicar sem combinar · `npm test` do frontend não pode regredir ·
não inventar API (verificar Supabase/CLI na doc da versão).
