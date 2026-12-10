// POST /api/captura: o celular manda a notificação do banco e o app lança sozinho (para conferir depois).
// Quem manda: o MacroDroid (Android) ou uma automação do Atalhos (iPhone), com a chave do controle
// (Ajustes › Lançar sozinho pelas notificações). A chave fica só no celular: aqui guardamos o hash dela.
//   corpo JSON {app, titulo, texto, quando?}, formulário, ou texto puro "app | título | texto" (o mais fácil no MacroDroid)  ·  chave no cabeçalho x-chave, no ?chave= ou no corpo
// Com a sessão do app e ?teste=1: só diz o que entendeu do texto, sem gravar (botão Testar em Ajustes).
// Nunca devolve dados do controle: só "lancei R$ X em Y" ou o motivo de ter ignorado.
import { json, banco, sessao, mesmaOrigem, sha } from "../../lib/server.js";
import { lerNotificacao } from "../../lib/notificacao.js";

const hojeSP = () => new Date().toLocaleString("en-CA", { timeZone: "America/Sao_Paulo" }).slice(0, 10);
const LIMITE_DIA = 150;

async function lerCorpo(request) {
  const tipo = request.headers.get("content-type") || "", txt = (await request.text().catch(() => "")).slice(0, 4000);
  if (/json/.test(tipo) || /^\s*\{/.test(txt)) { try { const b = JSON.parse(txt); return b && typeof b === "object" ? b : {}; } catch (_) { /* texto puro */ } }
  if (/x-www-form-urlencoded/.test(tipo)) return Object.fromEntries(new URLSearchParams(txt));
  // texto puro (o jeito mais fácil no MacroDroid, nada quebra com aspas): "app | título | texto"
  const partes = txt.split(/\s+\|\s+/);
  return partes.length >= 3 ? { app: partes[0], titulo: partes[1], texto: partes.slice(2).join(" ") } : { texto: txt };
}

export async function onRequestPost({ request, env }) {
  const url = new URL(request.url), b = await lerCorpo(request);
  const q = (k) => url.searchParams.get(k) || "";
  const n = { app: String(b.app || b.pacote || q("app")).slice(0, 80), titulo: String(b.titulo || b.title || q("titulo")).slice(0, 200), texto: String(b.texto || b.text || b.mensagem || q("texto")).slice(0, 600) };
  if (url.searchParams.get("teste")) {   // o botão Testar do app (com a sessão): só mostra o que entendeu
    if (!mesmaOrigem(request)) return json({ erro: "Origem inválida." }, 403);
    const s = await sessao(request, env); if (!s) return json({ erro: "Entre no app." }, 401);
    return json({ ok: true, entendi: lerNotificacao(n) });
  }
  const chave = String(request.headers.get("x-chave") || url.searchParams.get("chave") || b.chave || "").trim();
  if (!/^[a-f0-9]{32,64}$/.test(chave)) return json({ erro: "Falta a chave do Bolso em Dia." }, 401);
  const db = await banco(env), c = await db.prepare("SELECT id, pausado FROM casas WHERE captura = ?").bind(await sha(chave)).first();
  if (!c) return json({ erro: "Chave inválida. Gere outra em Ajustes › Lançar sozinho." }, 401);
  if (c.pausado) return json({ erro: "Acesso pausado." }, 403);
  const r = lerNotificacao(n);
  if (r.ignorar) return json({ ok: true, ignorado: r.ignorar });
  const dia = /^\d{4}-\d{2}-\d{2}/.test(String(b.quando || "")) && Math.abs(new Date(String(b.quando).slice(0, 10) + "T12:00:00Z") - new Date(hojeSP() + "T12:00:00Z")) <= 3 * 864e5 ? String(b.quando).slice(0, 10) : hojeSP();
  const agora = Date.now();
  const n24 = await db.prepare("SELECT COUNT(*) AS n FROM docs WHERE casa = ? AND path LIKE 'lanc/cap-%' AND upd > ?").bind(c.id, agora - 864e5).first();
  if ((+(n24 && n24.n) || 0) >= LIMITE_DIA) return json({ erro: "Muitas notificações hoje. Confira o app." }, 429);
  // a mesma notificação chegando de novo em 10 minutos (o banco atualiza, o MacroDroid repete) não vira dois lançamentos
  const id = "cap-" + (await sha(`${c.id}|${Math.floor(agora / 6e5)}|${n.app}|${n.titulo}|${n.texto}`)).slice(0, 20);   // 10 minutos
  const doc = { tipo: r.tipo, valor: r.valor, desc: r.desc, data: dia, mes: dia.slice(0, 7), meio: r.meio, nparc: 1, cat: r.tipo === "receita" ? "Outras receitas" : "Outros", revisar: true,
    cap: { app: n.app, titulo: n.titulo, texto: n.texto, banco: r.banco, final: r.final, em: new Date(agora).toISOString() }, criado: new Date(agora).toISOString() };
  const x = await db.prepare("INSERT INTO docs (casa, path, col, data, upd, del) VALUES (?, ?, 'lanc', ?, ?, 0) ON CONFLICT(casa, path) DO NOTHING").bind(c.id, "lanc/" + id, JSON.stringify(doc), agora).run();
  const brl = "R$ " + r.valor.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return json({ ok: true, lancado: x.meta && x.meta.changes ? `${r.tipo === "receita" ? "Entrada" : "Gasto"} de ${brl}: ${r.desc}` : "", repetido: !(x.meta && x.meta.changes) });
}
