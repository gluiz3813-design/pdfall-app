/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Helpers HTTP compartilhados pelas Edge Functions de geometria.

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

// Envolve uma função pura `compute(body) -> resultado` num handler HTTP:
// trata CORS/OPTIONS, exige POST, faz parse do JSON e captura erros.
// A geometria recebe só NÚMEROS — o arquivo do usuário nunca sobe.
export function handlePost(compute) {
  return async (req) => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    if (req.method !== "POST") return json({ error: "Use POST" }, 405);
    try {
      const body = await req.json();
      if (body == null || typeof body !== "object") return json({ error: "Corpo JSON inválido" }, 400);
      return json(compute(body));
    } catch (e) {
      return json({ error: String(e?.message ?? e) }, 400);
    }
  };
}
