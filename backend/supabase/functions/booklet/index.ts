// Supabase Edge Function — Booklet (caderno saddle-stitch).
// Recebe { pageCount, pageSizes?, margin? } e devolve:
//   spreads   = ordem das páginas (calcBookletSpreads) — front/back, brancas, lombada
//   autoSheet = folha automática (calcBookletAutoSheet) quando pageSizes informado
// Matemática validada contra o Quite Imposing (teste de paridade).
import { handlePost } from "../_shared/http.mjs";
import { calcBookletSpreads, calcBookletAutoSheet } from "../_shared/layoutCore.mjs";

Deno.serve(handlePost((body) => {
  const pageCount = Number(body.pageCount) || 0;
  const spreads = calcBookletSpreads(pageCount);
  const autoSheet = Array.isArray(body.pageSizes) && body.pageSizes.length
    ? calcBookletAutoSheet(body.pageSizes, body.margin != null ? Number(body.margin) : undefined)
    : null;
  return { spreads, autoSheet };
}));
