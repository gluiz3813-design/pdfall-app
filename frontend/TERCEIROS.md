# Créditos e licenças de terceiros

O PDFall (© 2026 Dayall — Luiz Fernando, licença proprietária, ver `LICENSE`)
utiliza os componentes de terceiros abaixo. Cada um permanece sob sua própria
licença; nada aqui concede direitos sobre o código proprietário do PDFall.

Versões conforme uso em produção (bibliotecas de runtime são carregadas via CDN;
as versões de `package.json` valem para build/dev).

| Componente | Papel | Licença | Origem |
|---|---|---|---|
| Ghostscript (WASM) | Normalização de PDF, conversão CMYK e curvas | **AGPL-3.0** (ou comercial via Artifex) | `@jspawn/ghostscript-wasm` — CDN jsDelivr, carregado em runtime |
| pdf.js (`pdfjs-dist`) | Renderização e leitura de PDF | Apache-2.0 | Mozilla — 3.11.174 (CDN em runtime) / 6.0.227 (devDependency) |
| pdf-lib | Leitura de boxes e geração de PDF | MIT | Hopding — 1.17.1 (CDN em runtime) |
| React / React-DOM | Interface | MIT | Meta — 19.x |
| @dnd-kit (core/sortable/utilities) | Arrastar-e-soltar | MIT | clauderic |
| @pdf-lib/fontkit | Embutir fonte na numeração de páginas | MIT | Hopding (fork do fontkit de Devon Govett) |
| Liberation Sans | Fonte embutida (subconjunto) na numeração de páginas | SIL OFL 1.1 | Red Hat — `public/vendor/fonts/LiberationSans-Regular.ttf` + `LICENSE-Liberation.txt` |
| Vite | Bundler / dev server | MIT | Evan You / Vite team |
| ESLint + plugins | Lint (dev) | MIT | ESLint / equipe React |

As licenças MIT e Apache-2.0 exigem apenas a preservação do aviso de copyright e
do texto da licença — cumprido por este arquivo e pelos pacotes distribuídos.

---

## ⚠️ ALERTA — Ghostscript é AGPL-3.0 e há CONFLITO potencial com a licença proprietária

Isto **não é aconselhamento jurídico**. Antes de qualquer publicação comercial,
consultar um advogado ou a Artifex (titular do Ghostscript).

**O problema.** O Ghostscript é distribuído sob **AGPL-3.0** (licença livre "forte")
ou, alternativamente, sob **licença comercial paga da Artifex**. A AGPL tem duas
exigências que colidem diretamente com a licença proprietária do PDFall
(`LICENSE`, que reserva todos os direitos e proíbe distribuição/modificação):

1. **Copyleft (§5):** um trabalho que combine/derive de código AGPL deve, ao ser
   distribuído, ser licenciado *como um todo* sob a AGPL — o que obrigaria a
   abrir o código-fonte do próprio PDFall. Isso contradiz a licença proprietária.
2. **Cláusula de rede (§13):** se usuários interagem com o software através de uma
   rede, é preciso **oferecer a eles o código-fonte correspondente completo**.
   Como o PDFall é uma app web entregue ao navegador, essa cláusula é diretamente
   relevante.

**Atenuante (não elimina o risco).** O `gs.wasm` é o Ghostscript *original, não
modificado*, e é **baixado de um CDN de terceiros em runtime** — o PDFall não
inclui nem redistribui o binário/fonte do Ghostscript no seu próprio bundle. Isso
enfraquece o argumento de "distribuição do Ghostscript pela Dayall", mas **não
resolve** a questão do *trabalho combinado*: carregar e chamar código AGPL na
mesma aplicação pode caracterizar obra derivada, cuja distribuição recairia sob a
AGPL. É exatamente o ponto que exige avaliação jurídica.

**Caminhos para resolver (escolher um):**

- **(a) Licença comercial da Artifex** — remove as obrigações da AGPL; é o caminho
  usual para produtos proprietários que embarcam Ghostscript. **Recomendado** se a
  conversão CMYK/normalização for essencial ao produto pago.
- **(b) Conformidade com a AGPL** — abrir o código-fonte correspondente do PDFall e
  oferecê-lo aos usuários. **Incompatível** com a licença proprietária atual.
- **(c) Remover a dependência do Ghostscript** — substituir por alternativa de
  licença permissiva (MIT/Apache/BSD) ou por serviço próprio, eliminando o
  conflito. Perde-se a conversão CMYK/curvas via Ghostscript.

Enquanto não houver decisão, tratar a distribuição comercial do PDFall com
Ghostscript embutido como **pendência jurídica em aberto**.
