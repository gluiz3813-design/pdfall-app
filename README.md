# PDFall

Ferramenta de pré-impressão que roda **100% no navegador**: imposição, sangria,
booklet, corte-e-empilha e redimensionamento de PDFs — com a geometria de
imposição validada numericamente contra o **Quite Imposing**.

Produto da **Dayall** (© 2026). Publicado em https://dayall.com.br.

## Estrutura do projeto

```
PDFall/
├── frontend/          App React (Vite) — todo o produto atual roda aqui
├── backend/           Edge Functions (Supabase) — a implementar (ver docs/)
├── docs/              Documentação e planos (ex.: plano-backend.md)
└── README.md          Este arquivo
```

A separação frontend/backend prepara a migração de arquitetura descrita em
[`docs/plano-backend.md`](docs/plano-backend.md): as calculadoras de geometria
migrarão para Edge Functions (para proteger a lógica), e haverá contas de
usuário + automações globais no Supabase. **Ainda não implementado** — o produto
inteiro roda no `frontend/` por enquanto.

## Frontend — como rodar

Requer Node 18+.

```bash
cd frontend
npm install        # instala dependências
npm run dev        # servidor de desenvolvimento (Vite) → http://localhost:5173
npm run build      # build de produção → frontend/dist
npm test           # suíte de fidelidade ao Quite Imposing (OBRIGATÓRIO passar)
```

> **Regra inegociável:** a geometria de imposição está validada e não pode
> regredir. Rode `npm test` antes e depois de qualquer mudança. Se a suíte
> quebrar, a fidelidade ao Quite Imposing quebrou — pare e investigue.

### Stack do frontend
- React 19 + Vite
- `pdf-lib` (geração/leitura de PDF) e `pdf.js` (render/preview) via CDN
- Ghostscript via WebAssembly (conversão CMYK / normalização) — em Web Worker
- Sem Tailwind: CSS puro em `src/App.css` (tema escuro, vermelho `#E5322D`)

## Backend — status

`backend/` está **vazio de propósito** nesta fase. Receberá as Edge Functions do
Supabase (calculadoras de geometria) e o esquema de banco (usuários/papéis,
automações globais/privadas, planos). O plano completo está em
[`docs/plano-backend.md`](docs/plano-backend.md). **Nada será publicado sem
validação passo a passo.**

## Deploy

Frontend na **Vercel** (projeto `dayall/pdfall`), a partir de `frontend/`.
Domínio público: **dayall.com.br**. Não publicar sem combinar.
