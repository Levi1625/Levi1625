// WhatsApp de verdade (API oficial da Meta, "WhatsApp Cloud API"): a pessoa escreve para o número do app.
//   "gastei 24,90 no uber" → o app responde com o que entendeu e os botões Confirmar / Cancelar. Nada é salvo sem o Confirmar.
//   "quanto posso gastar?", "resumo", "saldo" → responde com o resumo do dia (o mesmo do lembrete das 8h).
//   "quanto gastei com mercado?" → soma do mês naquela categoria.
// Cada controle cadastra o número de quem escreve em Ajustes › Lembretes no WhatsApp (o mesmo campo do CallMeBot).
// Segredos (só no Cloudflare): WA_TOKEN (token da Meta), WA_PHONE_ID (id do número do app), WA_VERIFY (frase para a Meta
// confirmar o endereço) e WA_APP_SECRET (confere que o pedido veio mesmo da Meta). Passo a passo em SETUP.md.
// GET: a Meta confirma o endereço (hub.challenge). POST: mensagens chegando. Responde 200 na hora e trabalha depois.
import { json, banco } from "../../lib/server.js";
import { lerFrase, lerAcao, ehPergunta, categoria, cartaoPrincipal, mesFatura, sa } from "../../lib/frase.js";
import { montar, dadosDaCasa } from "./lembretes.js";

const hojeSP = () => new Date().toLocaleString("en-CA", { timeZone: "America/Sao_Paulo" }).slice(0, 10);
const brl = (v) => "R$ " + (+v || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const r2 = (v) => Math.round(v * 100) / 100;
const pad = (n) => String(n).padStart(2, "0");
const addM = (ym, n) => { const [y, m] = ym.split("-").map(Number), x = y * 12 + m - 1 + n; return `${Math.floor(x / 12)}-${pad(x % 12 + 1)}`; };
const MEIOS = { pix: "Pix", debito: "débito", va: "vale", vr: "vale refeição", dinheiro: "dinheiro", boleto: "boleto", transferencia: "transferência", credito: "crédito" };
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

// O número de quem escreve é o cadastrado no controle? No Brasil o WhatsApp às vezes manda sem o 9 da frente: compara DDD + 8 últimos.
export const mesmoNumero = (a, b) => { a = String(a || "").replace(/\D/g, ""); b = String(b || "").replace(/\D/g, ""); if (!a || !b) return false; if (a === b) return true;
  return a.startsWith("55") && b.startsWith("55") && a.slice(2, 4) === b.slice(2, 4) && a.slice(-8) === b.slice(-8); };

async function assinaturaOk(request, corpo, env) {
  if (!env.WA_APP_SECRET) return false;
  const h = String(request.headers.get("x-hub-signature-256") || "").replace(/^sha256=/, "");
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.WA_APP_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const esp = hex(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(corpo)));
  if (h.length !== esp.length) return false; let r = 0; for (let i = 0; i < h.length; i++) r |= h.charCodeAt(i) ^ esp.charCodeAt(i); return r === 0;
}

async function enviar(env, para, msg) {
  const base = env.WA_API || "https://graph.facebook.com/v21.0";
  const r = await fetch(`${base}/${env.WA_PHONE_ID}/messages`, { method: "POST", headers: { authorization: `Bearer ${env.WA_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: para, ...msg }) }).catch(() => null);
  return !!(r && r.ok);
}
const texto = (env, para, t) => enviar(env, para, { type: "text", text: { body: String(t).slice(0, 4000), preview_url: false } });
const botoes = (env, para, t, bs) => enviar(env, para, { type: "interactive", interactive: { type: "button", body: { text: String(t).slice(0, 1000) }, action: { buttons: bs.map(([id, title]) => ({ type: "reply", reply: { id, title } })) } } });

export async function onRequestGet({ request, env }) {
  const u = new URL(request.url);
  if (u.searchParams.get("hub.mode") === "subscribe" && env.WA_VERIFY && u.searchParams.get("hub.verify_token") === env.WA_VERIFY)
    return new Response(u.searchParams.get("hub.challenge") || "", { status: 200, headers: { "content-type": "text/plain" } });
  return new Response("Proibido", { status: 403 });
}

export async function onRequestPost(ctx) {
  const { request, env } = ctx, corpo = await request.text();
  if (!(await assinaturaOk(request, corpo, env))) return new Response("Assinatura inválida", { status: 401 });
  let b; try { b = JSON.parse(corpo); } catch (_) { return json({ ok: true }); }
  const msgs = [];
  for (const e of b.entry || []) for (const c of e.changes || []) for (const m of (c.value && c.value.messages) || []) msgs.push(m);
  const trabalho = (async () => { for (const m of msgs) { try { await tratar(env, m); } catch (err) { console.log("whatsapp", err && err.message); } } })();
  if (ctx.waitUntil) ctx.waitUntil(trabalho); else await trabalho;
  return json({ ok: true });
}

const AJUDA = "Oi! Eu sou o Bolso em Dia 💙\n\n✍️ *Para lançar*, escreva do seu jeito:\n• gastei 24,90 no uber\n• mercado 45 no vale\n• farmácia 32,50 no crédito\n• tênis 300 em 3x\n• recebi 300 de freela\nEu mostro o que entendi e só lanço depois do *Confirmar*.\n\n❓ *Para perguntar*:\n• quanto posso gastar?\n• resumo\n• quanto gastei com mercado?\n\n🔔 *Respostas aos lembretes*:\n• paguei a fatura nubank\n• caiu o salário";

async function tratar(env, m) {
  const db = await banco(env), de = String(m.from || "");
  for (const sql of ["CREATE TABLE IF NOT EXISTS wa_pend (id TEXT PRIMARY KEY, casa TEXT, de TEXT, data TEXT, criado INTEGER)", "CREATE TABLE IF NOT EXISTS wa_vistos (id TEXT PRIMARY KEY, quando INTEGER)"])
    await db.prepare(sql).run();
  // a Meta pode mandar a mesma mensagem de novo: cada uma é tratada uma vez só
  const v = await db.prepare("INSERT INTO wa_vistos (id, quando) VALUES (?, ?) ON CONFLICT(id) DO NOTHING").bind(String(m.id || de + Date.now()), Date.now()).run();
  if (!(v.meta && v.meta.changes)) return;
  await db.prepare("DELETE FROM wa_vistos WHERE quando < ?").bind(Date.now() - 7 * 864e5).run();
  const casas = ((await db.prepare("SELECT id, whatsapp, pausado FROM casas WHERE whatsapp IS NOT NULL AND whatsapp != ''").all()).results || []).filter((c) => mesmoNumero(c.whatsapp, de));
  if (!casas.length) return texto(env, de, "Este número ainda não está ligado a um controle do Bolso em Dia. No app: Ajustes › Lembretes no WhatsApp, coloque este número.");
  const casa = casas[0]; if (casa.pausado) return texto(env, de, "O acesso a este controle está pausado.");
  const HOJE = hojeSP();
  await db.prepare("DELETE FROM wa_pend WHERE criado < ?").bind(Date.now() - 864e5).run();

  // botão Confirmar / Cancelar (ou "sim" / "não" escrito)
  let resp = m.type === "interactive" && m.interactive && m.interactive.button_reply ? m.interactive.button_reply.id : m.type === "button" && m.button ? m.button.payload : "";
  const txt = m.type === "text" && m.text ? String(m.text.body || "").trim() : "";
  if (!resp && /^(sim|s|ok|confirmo|confirmar|pode|isso|certo|👍)$/i.test(sa(txt))) { const p = await db.prepare("SELECT id FROM wa_pend WHERE casa = ? AND de = ? ORDER BY criado DESC LIMIT 1").bind(casa.id, de).first(); if (p) resp = "ok:" + p.id; }
  if (!resp && /^(nao|n|cancela|cancelar|errado)$/i.test(sa(txt))) { const p = await db.prepare("SELECT id FROM wa_pend WHERE casa = ? AND de = ? ORDER BY criado DESC LIMIT 1").bind(casa.id, de).first(); if (p) resp = "no:" + p.id; }
  if (resp) {
    const [acao, id] = resp.split(":"), p = await db.prepare("SELECT data FROM wa_pend WHERE id = ? AND casa = ?").bind(id || "", casa.id).first();
    if (!p) return texto(env, de, "Esse pedido já foi resolvido ou passou de 24 horas. Mande de novo, se quiser.");
    await db.prepare("DELETE FROM wa_pend WHERE id = ?").bind(id).run();
    if (acao !== "ok") return texto(env, de, "❌ Cancelado. Nada foi lançado.");
    const it = JSON.parse(p.data), agora = Date.now();
    if (it.acao === "fatura") {   // marca a fatura como paga em config/geral (só este campo; não mexe no resto)
      const k = `${it.cid}_${it.m}`, v = JSON.stringify({ v: it.v, em: new Date().toISOString(), origem: "whatsapp" });
      await db.prepare(`INSERT INTO docs (casa, path, col, data, upd, del) VALUES (?1, 'config/geral', 'config', json_object('faturasPagas', json_object(?2, json(?3))), ?4, 0)
        ON CONFLICT(casa, path) DO UPDATE SET data = json_set(CASE WHEN docs.del = 0 AND docs.data IS NOT NULL THEN docs.data ELSE '{}' END, '$.faturasPagas', json_patch(COALESCE(json_extract(CASE WHEN docs.del = 0 THEN docs.data END, '$.faturasPagas'), '{}'), json_object(?2, json(?3)))), upd = MAX(excluded.upd, docs.upd + 1), del = 0`)
        .bind(casa.id, k, v, agora).run();
      return texto(env, de, `✅ Fatura ${it.nome} marcada como paga (${brl(it.v)}).`);
    }
    const docs = docsDoItem(it, id);
    for (const [k, d] of docs.entries()) await db.prepare("INSERT INTO docs (casa, path, col, data, upd, del) VALUES (?, ?, 'lanc', ?, ?, 0) ON CONFLICT(casa, path) DO NOTHING").bind(casa.id, `lanc/${d.id}`, JSON.stringify(d.doc), agora + k).run();
    return texto(env, de, `✅ Lançado: ${brl(it.valor)} · ${it.desc} · ${it.cat}${it.nparc > 1 ? ` · ${it.nparc}x de ${brl(it.valor / it.nparc)}` : ""}.\nAbra o app para ver o efeito no que ainda pode gastar.`);
  }
  if (m.type === "audio" || m.type === "voice") return texto(env, de, "Ainda não consigo ouvir áudio por aqui 🙏 Escreva, por exemplo: gastei 24,90 no uber.");
  if (!txt) return texto(env, de, AJUDA);

  const dados = await dadosDaCasa(db, casa.id);
  const ac = lerAcao(txt, dados, HOJE);   // "paguei a fatura", "caiu o salário": respostas aos lembretes
  if (ac && ac.acao === "nada") return texto(env, de, ac.msg);
  if (ac) {
    const pid = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
    await db.prepare("INSERT INTO wa_pend (id, casa, de, data, criado) VALUES (?, ?, ?, ?, ?)").bind(pid, casa.id, de, JSON.stringify(ac), Date.now()).run();
    return botoes(env, de, ac.acao === "fatura" ? `Fatura *${ac.nome}* de ${brl(ac.v)}, vence ${ac.venc.slice(8)}/${ac.venc.slice(5, 7)}.\n\nMarco como paga?` : `Entrada de *${brl(ac.valor)}*\n${ac.desc} · hoje\nConta do mês: ${ac.fixoDesc} (marca como recebida)\n\nLanço? (veio outro valor? escreva: recebi ${ac.desc.split(/[ (]/)[0].toLowerCase()} 3500)`, [["ok:" + pid, "Confirmar"], ["no:" + pid, "Cancelar"]]);
  }
  if (ehPergunta(txt)) return texto(env, de, responder(txt, dados, HOJE));
  const r = lerFrase(txt, HOJE);
  if (!r) return texto(env, de, AJUDA);
  const it = completar(r, dados);
  const id = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  await db.prepare("INSERT INTO wa_pend (id, casa, de, data, criado) VALUES (?, ?, ?, ?, ?)").bind(id, casa.id, de, JSON.stringify(it), Date.now()).run();
  const onde = it.meio === "credito" ? `no crédito${it.cartaoNome ? " " + it.cartaoNome : ""}${it.mes ? ` (fatura de ${["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"][+it.mes.slice(5) - 1]})` : ""}` : `no ${MEIOS[it.meio] || it.meio}`;
  const dia = it.data === HOJE ? "hoje" : `${it.data.slice(8)}/${it.data.slice(5, 7)}`;
  return botoes(env, de, `${it.tipo === "receita" ? "Entrada" : "Gasto"} de *${brl(it.valor)}*${it.nparc > 1 ? ` em ${it.nparc}x` : ""}\n${it.desc} · ${it.cat}\n${onde} · ${dia}${it.fixoDesc ? `\nConta do mês: ${it.fixoDesc} (marca como paga)` : ""}\n\nLanço?`, [["ok:" + id, "Confirmar"], ["no:" + id, "Cancelar"]]);
}

// categoria, cartão, fatura e conta fixa do mês (para a conta paga não contar duas vezes)
export function completar(r, dados) {
  const it = { ...r }; it.desc = it.desc || (it.tipo === "receita" ? "Entrada" : "Gasto"); it.cat = categoria(it, dados);
  if (it.meio === "credito") { const c = cartaoPrincipal(dados); if (c) { it.cartaoId = c.id; it.cartaoNome = c.nome; it.mes = mesFatura(it.data, c); } else it.meio = "debito"; }
  const M = it.data.slice(0, 7), ws = sa(it.desc).split(/[^a-z0-9]+/).filter((w) => w.length > 3);
  const pago = (f) => (dados.lanc || []).some((l) => l.fixoId === f.id && (l.refMes || l.mes) === M);
  const f = (dados.fixos || []).find((x) => x.ativo !== false && !x.repasse && (x.tipo || "despesa") === it.tipo && (!x.inicio || x.inicio <= M) && (!x.fim || x.fim >= M) && !pago(x)
    && ws.some((w) => sa(x.desc).split(/[^a-z0-9]+/).includes(w)) && Math.abs((+((x.ajustes && x.ajustes[M] && x.ajustes[M].v) ?? x.valor) || 0) - it.valor) <= Math.max(5, it.valor * 0.3));
  if (f) { it.fixoId = f.id; it.refMes = M; it.fixoDesc = f.desc; if (f.cat) it.cat = f.cat; }
  return it;
}

export function docsDoItem(it, id) {
  const criado = new Date().toISOString();
  const base = { tipo: it.tipo, desc: it.desc, cat: it.cat, data: it.data, meio: it.meio, origem: "whatsapp", criado, ...(it.cartaoId ? { cartaoId: it.cartaoId } : {}), ...(it.fixoId ? { fixoId: it.fixoId, refMes: it.refMes } : {}) };
  const mes0 = it.mes || it.data.slice(0, 7), n = it.tipo === "despesa" ? Math.min(48, Math.max(1, +it.nparc || 1)) : 1;
  if (n === 1) return [{ id: "wa-" + id, doc: { ...base, valor: r2(it.valor), mes: mes0, nparc: 1 } }];
  const vp = r2(it.valor / n);
  return Array.from({ length: n }, (_, i) => ({ id: `wa-${id}-${i + 1}`, doc: { ...base, valor: i === n - 1 ? r2(it.valor - vp * (n - 1)) : vp, mes: addM(mes0, i), grupo: "wa" + id, parc: i + 1, nparc: n, total: r2(it.valor) } }));
}

// Perguntas: resumo do dia (o do lembrete), quanto gastou numa categoria no mês, ou a ajuda
export function responder(txt, dados, HOJE) {
  const t = sa(txt), M = HOJE.slice(0, 7);
  const g = t.match(/quanto (?:eu )?(?:ja )?gastei (?:com|de|no|na|em)\s+(.+?)\??$/);
  if (g) {
    const alvo = sa(g[1]).replace(/\b(esse|este|neste|nesse|mes|o|a|os|as)\b/g, " ").trim(), cats = [...new Set((dados.lanc || []).map((l) => l.cat).filter(Boolean))];
    const cat = cats.find((c) => sa(c) === alvo) || cats.find((c) => sa(c).includes(alvo) || alvo.includes(sa(c)));
    const L = (dados.lanc || []).filter((l) => l.tipo !== "receita" && (l.data || "").slice(0, 7) === M && (cat ? l.cat === cat : sa(l.desc).includes(alvo)));
    const tot = L.reduce((s, l) => s + (+l.valor || 0), 0);
    return L.length ? `Em ${["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"][+M.slice(5) - 1]}, com *${cat || g[1]}*: ${brl(tot)} em ${L.length} lançamento${L.length > 1 ? "s" : ""}.` : `Não achei gastos com "${g[1]}" neste mês.`;
  }
  if (/^(ajuda|menu|oi|ola|o que)/.test(t)) return AJUDA;
  const r = montar(dados, HOJE);
  return r ? r + "\n\n(Para lançar, é só escrever: gastei 24,90 no uber)" : "Ainda não tenho o resumo de hoje: abra o app uma vez para ele calcular. " + "\n\n" + AJUDA;
}
