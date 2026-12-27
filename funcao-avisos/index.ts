// Envia os avisos que venceram. Só aceita chamada do próprio banco (cabeçalho x-segredo).
import webpush from "npm:web-push@3.6.7";
const U = Deno.env.get("SUPABASE_URL")!, K = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const rpc = async (f: string, b: unknown = {}) => {
  const r = await fetch(`${U}/rest/v1/rpc/${f}`, { method: "POST", headers: { apikey: K, Authorization: `Bearer ${K}`, "Content-Type": "application/json" }, body: JSON.stringify(b) });
  if (!r.ok) throw new Error(`${f} ${r.status}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
};
const igual = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};
Deno.serve(async (req) => {
  try {
    let c = await rpc("push_chaves");
    if (!igual(req.headers.get("x-segredo") ?? "", c.segredo)) return new Response("nao", { status: 401 });
    if (!c.publica) {
      const v = webpush.generateVAPIDKeys();
      await rpc("push_criar_chaves", { p_publica: v.publicKey, p_privada: v.privateKey });
      c = await rpc("push_chaves");
    }
    webpush.setVapidDetails(U, c.publica, c.privada);
    const fila = await rpc("push_fila");
    let ok = 0;
    for (let i = 0; i < fila.length; i += 20) {
      await Promise.all(fila.slice(i, i + 20).map(async (x: Record<string, string>) => {
        try {
          await webpush.sendNotification({ endpoint: x.endpoint, keys: { p256dh: x.p256dh, auth: x.auth } },
            JSON.stringify({ t: x.titulo, b: x.texto, u: x.destino, g: x.id }), { TTL: 7200, urgency: "high" });
          ok++;
        } catch (e) {
          const s = (e as { statusCode?: number }).statusCode;
          if (s === 404 || s === 410) await rpc("push_remover", { p_endpoint: x.endpoint });
          else console.error("envio", s);
        }
      }));
    }
    return Response.json({ ok, total: fila.length });
  } catch (e) {
    console.error(String(e));
    return new Response("erro", { status: 500 });
  }
});
