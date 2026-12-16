# Testes do PDFall

Rode com `npm test` (ou `node tests/run-all.mjs`). Três níveis:

1. **test-math.mjs** — matemática de layout pura (grades, sangria compartilhada,
   rotação, booklet, cut & stack). Sempre roda, sem dependências.
2. **test-generation.mjs** — geração REAL de PDF em Node (pdf-lib com shim de
   `window.PDFLib`) usando um documento sintético com as medidas do caso de
   referência. Verifica posições, escala e marcas com valores derivados da
   geometria validada contra o Quite Imposing. Sempre roda.
3. **test-fidelity.mjs** — comparação número a número com PDFs REAIS gerados
   pelo Quite Imposing. Requer em `tests/refs/`:
   - `original.pdf`   (documento fonte)
   - `steprepeat.pdf` (QI: Step and repeat, folha 330×470 mm, gap 5 mm)
   - `booklet.pdf`    (QI: Create booklet, folha automática, margem 15 mm)
   Sem os arquivos, é pulado com aviso (não falha).

Tolerância de comparação de marcas: 0,15 pt (≈ 0,05 mm). Os resultados da
última validação completa: diferenças máximas de 0,003–0,005 pt.

O que a suíte NÃO cobre: a interface (painéis React, previews) — teste no
navegador com `npm run dev`.
