// Supabase Edge Function — Corte e empilha (PROVA DE CONCEITO da Fase 1).
//
// Recebe só NÚMEROS (grade + total de páginas) e devolve o MAPA de páginas por
// célula. O arquivo do usuário NUNCA sobe — o navegador monta o PDF localmente
// com pdf-lib usando este mapa. A matemática é a MESMA validada contra o Quite
// Imposing (../_shared/cutStack.mjs, coberta por teste de paridade).
//
// Deploy (feito por você, com a conta Supabase):
//   supabase functions deploy cut-stack
// Teste:
//   POST { "cols": 2, "rows": 2, "pageCount": 8, "duplex": true, "flipEdge": "long" }
//
// NOTA: `Deno.serve` é o runtime atual das Edge Functions do Supabase. Confirme a
// sintaxe na doc da versão que você tiver no deploy (o time do Supabase muda o
// boilerplate de tempos em tempos) — não presuma sem verificar.
import { computeCutStackPlan } from "../_shared/cutStack.mjs";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  try {
    const params = await req.json();
    if (params == null || typeof params !== "object") return json({ error: "Corpo JSON inválido" }, 400);
    const plan = computeCutStackPlan(params);
    return json(plan);
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 400);
  }
});
