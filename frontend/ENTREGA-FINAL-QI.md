# PDFall — Entrega final: fidelidade ao Quite Imposing validada

Data: 04/07/2026 · Referências: 11 prints dos wizards do QI + 3 PDFs modelo
(original 45 págs; Step & Repeat gap 5 mm; Booklet com brancas).

## Como foi validado

Fiz engenharia reversa dos PDFs modelo (content streams descomprimidos: posições
exatas das artes, matrizes de transformação e cada segmento de marca de corte)
e rodei a geração REAL do PDFall em Node (pdf-lib com shim de `window.PDFLib`),
comparando numericamente saída × modelo. Resultado dos testes automatizados:

- **Step & Repeat — FIEL AO MODELO (11/11 asserções)**
  45 folhas de 330×470 mm (uma por página, igual ao QI); cópias a 100% nas
  posições exatas do modelo (46.77, 63.78 / 673.23 pt — diferença 0);
  12 marcas de corte por folha idênticas (diferença máx. 0,005 pt);
  folha da página divergente (297×317,5) com 1 cópia topo-alinhada em
  368,55 pt e 8 marcas idênticas (diferença 0,004 pt) — igual ao QI.

- **Booklet — FIEL AO MODELO (10/10 asserções)**
  24 páginas de saída de 624×347,5 mm (folha automática = 2×maior página
  + 2×15 mm — regra do QI decifrada e implementada em calcBookletAutoSheet);
  ordem saddle-stitch com brancas nos slots corretos ([br|1], [2|br], [br|3],
  [4|45] — bate com o mapeamento real do modelo via XObjects);
  cada página encostada na lombada e centralizada na vertical pelo próprio
  tamanho; 12 marcas idênticas ao modelo (diferença máx. 0,003 pt).

- **Imposição e Corte-e-empilha — smoke test com o arquivo real**
  45 págs A4 em 66×96: grade 3×3 automática, 5 folhas; cut & stack idem.

- Matemática de layout (17 asserções), build de produção e lint dos arquivos
  novos/alterados: tudo passando.

## O que mudou nesta rodada

1. **Marcas de corte no padrão QI** em todas as ferramentas (medidas do modelo:
   offset 10 pt, comprimento 20 pt, espessura 0,3 pt, nas linhas de trim de cada
   arte, omitidas quando não cabem no gap — nunca invadem a arte vizinha).
   O booklet trocou as marcas antigas + dobra manual por esse padrão (a marca
   de dobra emerge das verticais da lombada, como no modelo).
2. **Bug real corrigido (ponto flutuante)**: página divergente do Step & Repeat
   saía VAZIA — medidas vindas do PDF (297.00000000000006) zeravam o floor do
   encaixe justo. Tolerância dimensional FIT_EPS = 0,05 mm no fitCount e no
   sub-plano.
3. **PanelStepRepeat**: seletor "Todas as páginas (1 folha por página)" (padrão,
   igual QI) / "Só a página atual"; nome do arquivo reflete o escopo.
4. **PanelBooklet reescrito**: folha AUTOMÁTICA (regra QI) como padrão com
   opção manual; margem padrão 15 mm (valor do modelo); aceita documentos NÃO
   uniformes (o bloqueio anterior rejeitaria o próprio arquivo de referência);
   scan de tamanhos por documento sem setState síncrono em effect.
5. Logs de diagnóstico da Imposição condicionados ao flag DEBUG.

## Rodada de simplificação + corte-e-empilha F/V (adição)

**Corte e empilha frente-e-verso** (documento com páginas alternadas 1F,1V,2F,2V…):
- Novo mapeamento `cutStackDuplexSource` (layout.js): o verso de cada prancha é
  montado ESPELHADO conforme a viragem da impressão — borda longa espelha
  colunas (padrão), borda curta espelha linhas — para frente e verso de cada
  peça casarem fisicamente após o corte.
- `generateCutStackPDF` ganhou `opts.duplex` e `opts.flipEdge`; saída alterna
  frente/verso de cada prancha (pronta para impressão duplex).
- Painel: toggle "Documento frente e verso" + escolha da viragem (só no modo
  avançado, como decidido).
- Validação real (tests/test-duplex.mjs, na suíte `npm test`): documento
  sintético com conteúdo identificável por página; confirmado frente
  p1/p3/p5/p7, verso espelhado p4/p2/p8/p6, e TODA posição física casando
  frente+verso do mesmo item; modo só-frente sem regressão.
- ATENÇÃO (não sei qual é a sua viradeira): o padrão "borda longa" cobre a
  maioria das impressoras, mas confirme com uma prancha de teste na sua — se
  o verso sair trocado, é só mudar para "borda curta" no painel.

**Modo rápido / modo avançado**:
- Toggle no cabeçalho (persistido). Modo rápido: menos abas, rótulos leigos
  ("Criar livreto", "Repetir na folha", "Montar folha de impressão", "Juntar
  arquivos", "Tamanho e sangria"), painéis enxutos (Step & Repeat sem modo
  manual/rotação/seleção de páginas — usa os padrões; Imposição sem grade
  manual; Booklet só com folha automática e sem creep). Corte e empilha
  aparece SÓ no avançado (decisão do produto).
- Implementado por ocultação de controles (props `simple`) sobre os mesmos
  motores validados — nenhum comportamento de geração mudou.

**Pendência combinada**: sangria automática ("puxar sangria" ao impor) —
AGUARDANDO o HTML de referência do Luiz para definir a geometria. Os pontos
de encaixe são os embeds de `generateImpositionPDF`/`generateStepRepeatPDF`.

## O que NÃO foi validado aqui (teste seu no navegador)

- A INTERFACE dos painéis (cliques, estados visuais) — a geração por trás
  está validada, mas eu não tenho navegador para operar a UI. Nesta rodada a
  UI mudou mais que o normal (modo rápido/avançado): teste a troca de modo,
  as abas do rápido e o toggle F/V do corte-e-empilha.
- Rotação 90° do Step & Repeat com sangria assimétrica (a matemática do
  remapeamento passou em teste unitário; o modelo de referência não usa
  rotação, então não há comparação real desse caminho).
- Preview/render das novas abas no workspace.

## Pendências conhecidas (fora do escopo desta entrega)

- Fase 3 (frente e verso) — não iniciada.
- Alinhamentos alternativos do QI (top-left etc.): o PDFall centraliza
  (regra do projeto); o modelo principal também é centralizado.
- Perfect bound (grupos dobrados) do wizard de booklet do QI: só saddle-stitch.
- 12 avisos de lint comportamentais pré-existentes em componentes estáveis
  (SpecModal/PanelCaixas/PanelNUp/previews) — recomendo rodada dedicada.

## Suíte de testes embutida no projeto (novidade desta rodada)

`npm test` roda três níveis (pasta `tests/`, ver `tests/README.md`):
1. **test-math.mjs** — matemática de layout (sempre roda).
2. **test-generation.mjs** — geração REAL de PDF com documento sintético;
   valida posições/marcas com os valores da geometria validada (sempre roda,
   sem depender dos PDFs de referência).
3. **test-fidelity.mjs** — comparação número a número com os PDFs do Quite
   Imposing, quando presentes em `tests/refs/` (original.pdf, steprepeat.pdf,
   booklet.pdf — não incluídos no zip por tamanho; são os arquivos que você
   me enviou). Sem eles, é pulado com aviso.

Última execução completa (com os refs): MATEMÁTICA ✓, GERAÇÃO ✓,
FIDELIDADE AO QI CONFIRMADA ✓.

Também nesta rodada: 3 correções de lint no SpecModal (atribuições
redundantes). Restam 9 avisos comportamentais pré-existentes em componentes
estáveis (não alterados por segurança).

## Como reproduzir os testes

Os scripts usados estão em /tmp durante a sessão (test-real-sr.mjs,
test-real-bk.mjs, test-smoke-imp.mjs, test-new-math.mjs) e podem ser
recriados: carregam pdf-lib via createRequire, shim window.PDFLib, importam
src/imposition/*.js e comparam com os PDFs de referência.

## Rodada final: presets + import/export + sangria automática

**Bloco A — Meus modelos (presets locais):**
- `src/utils/presetStore.js` (localStorage versionado, chave `pdfall-presets:v1`)
  e `src/components/PresetBar.jsx` (barra reutilizável no topo de cada painel:
  carregar / salvar / excluir). Ligado nas 5 ferramentas com exatamente os
  campos combinados. Interface avisa "salvo apenas neste navegador".

**Bloco B — Exportar / importar:**
- Botão ⚙ no cabeçalho abre `PresetManager.jsx`. Exporta TODOS ou por
  ferramenta (JSON versionado baixável); importa mesclando, com resolução de
  conflito (manter os dois / sobrescrever / pular) e resumo antes de confirmar.

**Bloco C — Sangria automática (do HTML de referência do Luiz):**
- `src/imposition/autoBleed.js` porta a técnica do gerador-sangria da Dayall:
  sangria por ESPELHAMENTO de borda, vetor original preservado 100% por cima e
  anel de sangria como PNG 300 DPI por baixo (fallback raster para páginas sem
  vetor). `prepareArtWithBleed` gera a arte-com-sangria e reanalisa os boxes.
- Estratégia (decidida com o Luiz): PRÉ-PROCESSO. A Imposição e o Step & Repeat
  ganharam a opção "Puxar sangria por espelhamento antes de impor" — quando
  ligada, a arte recebe sangria real e o pipeline de imposição (validado) a
  usa sem qualquer alteração nas funções de geração.
- Validação (tests/test-bleed.mjs, na suíte): geometria dos boxes do PDF com
  sangria — MediaBox = arte+2×sangria, TrimBox = arte centrada, BleedBox =
  MediaBox; wsState reanalisado correto; nº de páginas preservado. A fidelidade
  visual do espelhamento é a do HTML original (já aprovada pelo Luiz).

**Modo rápido:** a sangria automática aparece nas duas ferramentas nos dois
modos (é justamente o tipo de ajuda que um leigo quer). Corte-e-empilha
duplex e controles técnicos seguem só no avançado.

**Suíte agora com 5 níveis** (`npm test`): math, generation, duplex, bleed,
fidelity. Última execução: todos OK, FIDELIDADE AO QI CONFIRMADA.

**O que continua sem validação automática (teste no navegador):** toda a
camada visual nova — barra de modelos, modal de import/export, e o resultado
VISUAL da sangria espelhada (o canvas não roda no Node; a lógica de boxes está
testada, mas confira o aspecto do anel num arquivo real).
