// Compartilhar do celular quando o service worker ainda não está ativo (primeira vez): o arquivo não fica guardado,
// mas o texto (comprovante copiado, notificação) vai para o Lançar. Com o service worker ativo, ele mesmo responde (sw.js).
export async function onRequestPost({ request }) {
  const q = new URLSearchParams({ compartilhar: "1" });
  try { const fd = await request.formData(); for (const k of ["title", "text", "url"]) { const v = fd.get(k); if (v && typeof v === "string") q.set(k, v.slice(0, 1000)); }
    const f = fd.get("arquivo"); if (f && typeof f !== "string" && f.size) q.set("compartilhar", "semarquivo");
  } catch (_) {}
  return new Response(null, { status: 303, headers: { location: "/?" + q.toString() } });
}
export const onRequestGet = () => new Response(null, { status: 303, headers: { location: "/" } });
