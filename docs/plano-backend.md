# Plano de backend — PDFall

> Documento de referência. **Ainda não implementado.** A implementação será feita
> em fases, juntos, com validação passo a passo. Nada sobe sem combinar.

## Por que vamos ter backend

Dois motivos independentes:

1. **Proteger a lógica de geometria.** Hoje todo o cálculo de imposição roda no
   navegador, então é copiável por qualquer um. As funções matemáticas migram
   para o servidor (Edge Functions).
2. **Automações globais e contas de usuário.** Automações publicadas para todos
   exigem um lugar central com permissão — isso pede banco de dados.

## Arquitetura decidida

**Provedor: Supabase** (Postgres + Auth + Edge Functions num só lugar). Escolhido
porque as funções de geometria são **JavaScript puro, sem dependências de Node**,
então rodam em Edge Functions quase sem alteração.

### Migra para o servidor (Edge Functions) — só matemática pura

Recebem medidas (largura, altura, sangria, gap, margem) e devolvem posições
calculadas. **O arquivo do usuário NUNCA sobe — só os números.** O navegador
recebe as posições e monta o PDF localmente com `pdf-lib`, como já faz hoje.

| Função (em `frontend/src/imposition/layout.js`) | Ferramenta |
|---|---|
| `calcImpositionPlan` | Imposição |
| `calcStepRepeatPlan` | Step & Repeat |
| `calcBookletSpreads` + `calcBookletAutoSheet` | Booklet |
| `cutStackPage` / `cutStackDuplexSource` | Corte e empilha |

### CONTINUA local (não migrar)

- **Sangria automática** (`autoBleed.js`) — processa pixels da arte; mover exigiria
  enviar o arquivo, o que contraria a premissa de privacidade.
- **Ghostscript** (roda no navegador via WASM).
- Toda a **UI, preview, miniaturas, análise de PDF e geração final** via `pdf-lib`.

## Autenticação e planos

- **Supabase Auth** para login/cadastro.
- **Papéis (role):**
  - `dev` — só eu; edita as automações globais.
  - `equipe` — sócios/colaboradores: veem e usam as globais, **não editam**.
  - `user` — usuário comum.
- **Planos/assinatura:** estrutura completa criada agora, mas **todos entram como
  gratuito**. Cobrança (Stripe) fica **preparada** para ser ligada no futuro, sem
  reescrever nada.

## Automações no banco

Tabela `automations`:

- `id`, `nome`, `descricao`, `pasta/categoria`
- `owner_id` (quem criou)
- `is_global` (booleano)
- `steps` (JSON com a sequência — ex.:
  `[{tool: "resize", params: {…}}, {tool: "booklet", params: {…}}]`)

**Permissões via Row Level Security (RLS) do Postgres:**

- **Globais:** visíveis a todos; só o papel `dev` cria/edita/apaga.
- **Privadas:** cada usuário cria as suas; só ele vê e edita as próprias.
- **Papel `equipe`:** vê e usa as globais, mas não pode editá-las.

A **execução** da automação ("um clique") continua no frontend — ela apenas
chama, em sequência, as ferramentas que já existem. Não roda no servidor.

## Fases de implementação (depois desta rodada)

- **Fase 1** — Projeto Supabase + Auth + tabelas (users/roles, automations, planos)
  + uma Edge Function como prova de conceito (começar pela mais simples:
  **Corte-e-empilha**).
- **Fase 2** — Migrar as outras 3 calculadoras para Edge Functions.
- **Fase 3** — Ligar o frontend às APIs (com loading/erro/retry), migrar as
  automações locais para o banco e publicar.

## Regras de trabalho

- **Não publicar nada** sem combinar, passo a passo.
- **Confirmar antes de destruir** qualquer arquivo/pasta.
- **`npm test` obrigatório** antes e depois de cada mudança — a fidelidade ao
  Quite Imposing não pode quebrar.
- **Não inventar API:** verificar a sintaxe atual de Supabase, Vite, pdf.js,
  pdf-lib na versão em uso. Na dúvida, perguntar.
- **Sinalizar** claramente o que não pôde ser testado e precisa de validação no
  navegador.
