// Supabase Edge Function — Step & Repeat.
// Recebe { wsState: {media, boxes}, opts: {mode, sheet, landscape, rotationMode, cols, rows, gap, gapH, gapV, margin} }
// e devolve o plano (positions com sangria compartilhada, cutX/cutY, rotação, etc.).
// Matemática = calcStepRepeatPlan, validada contra o Quite Imposing (teste de paridade).
import { handlePost } from "../_shared/http.mjs";
import { calcStepRepeatPlan } from "../_shared/layoutCore.mjs";

Deno.serve(handlePost((body) => calcStepRepeatPlan(body.wsState ?? {}, body.opts ?? {})));
