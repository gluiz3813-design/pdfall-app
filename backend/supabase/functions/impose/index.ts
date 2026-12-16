// Supabase Edge Function — Imposição (aproveitamento máximo).
// Recebe { wsState: {media, boxes}, opts: {sheet, orientation, cols, rows, gap, margin, trimSheet} }
// e devolve o plano (positions com sangria compartilhada, cutX/cutY, etc.).
// Matemática = calcImpositionPlan, validada contra o Quite Imposing (teste de paridade).
import { handlePost } from "../_shared/http.mjs";
import { calcImpositionPlan } from "../_shared/layoutCore.mjs";

Deno.serve(handlePost((body) => calcImpositionPlan(body.wsState ?? {}, body.opts ?? {})));
