// Entende uma frase de gasto ou entrada escrita no WhatsApp, sem IA: "gastei 24,90 no uber", "mercado 45 no vale",
// "recebi 300 de freela", "farmácia 32,50 ontem no crédito", "tênis 300 em 3x". Também diz se a frase é uma pergunta.
// A categoria vem, nesta ordem: do que a casa já lançou com o mesmo nome, das palavras-chave das categorias, ou fica "Outros".
import { CATS_DESP, CATS_REC } from "./categorias.js";

export const sa = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const pad = (n) => String(n).padStart(2, "0");
const addDia = (iso, n) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const VALOR = /(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)(?!\s*(?:\/|x\b|vezes|h\b|:))/i;
const MEIO = [["va", /\b(vale|va|vr|alelo|pluxee|sodexo|caju|ticket|flash)\b/], ["credito", /\b(credito|cartao|nubank|parcelad\w*|\d+ ?x)\b/], ["debito", /\bdebito\b/],
  ["dinheiro", /\b(dinheiro|especie)\b/], ["pix", /\bpix\b/], ["boleto", /\bboleto\b/]];
const PALHA = /\b(gastei|paguei|comprei|pagamento|pago|paga|recebi|ganhei|caiu|entrou|lancar|lanca|anota|anote|registra|registrar|reais|real|conto|contos|de|do|da|dos|das|no|na|nos|nas|em|com|um|uma|o|a|os|as|pra|para|por|hoje|ontem|anteontem|agora|meu|minha|reembolso|vezes|parcelado|parcelada|sem|juros|dia)\b/g;

// "é pergunta?": sem valor, ou começa como pergunta (quanto/qual/como…), ou termina com "?"
export function ehPergunta(txt) {
  const t = sa(txt);
  return /\?\s*$/.test(t) || /^(quanto|quantos|qual|quais|como|onde|quando|posso|da pra|tenho|meu saldo|saldo|resumo|ajuda|oi|ola|bom dia|boa tarde|boa noite|menu|o que)\b/.test(t) || !VALOR.test(t.replace(/\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b/g, ""));
}

export function lerFrase(txt, HOJE) {
  const orig = String(txt || "").trim(), t = sa(orig);
  const semData = t.replace(/\b(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?\b/g, " ");
  const vm = semData.match(VALOR); if (!vm) return null;
  const valor = +(vm[1].includes(",") ? vm[1].replace(/\./g, "").replace(",", ".") : vm[1].replace(/\.(?=\d{3}\b)/g, ""));
  if (!(valor > 0) || valor > 1e6) return null;
  const receita = /\b(recebi|ganhei|caiu|entrou|reembolso|me pagou|me pagaram|devolveu|devolucao|estorno|salario)\b/.test(t);
  const meio = (MEIO.find(([, re]) => re.test(t)) || ["pix"])[0];
  const pm = t.match(/\b(\d{1,2}) ?(?:x|vezes)\b/), nparc = !receita && pm && +pm[1] > 1 && +pm[1] <= 48 ? +pm[1] : 1;
  let data = HOJE; const dm = t.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (/\banteontem\b/.test(t)) data = addDia(HOJE, -2); else if (/\bontem\b/.test(t)) data = addDia(HOJE, -1);
  else if (dm && +dm[1] >= 1 && +dm[1] <= 31 && +dm[2] >= 1 && +dm[2] <= 12) {
    let y = dm[3] ? (dm[3].length === 2 ? 2000 + +dm[3] : +dm[3]) : +HOJE.slice(0, 4);
    if (!dm[3] && Math.abs(new Date(`${y}-${pad(dm[2])}-01`) - new Date(HOJE.slice(0, 7) + "-01")) > 180 * 864e5) y += new Date(`${y}-${pad(dm[2])}-01`) > new Date(HOJE) ? -1 : 1;
    data = `${y}-${pad(dm[2])}-${pad(dm[1])}`;
  }
  let desc = semData.replace(VALOR, " ").replace(/r\$/g, " ").replace(/\b\d{1,2} ?(x|vezes)\b/g, " ");
  for (const [, re] of MEIO) desc = desc.replace(new RegExp(re.source, "g"), " ");
  desc = desc.replace(PALHA, " ").replace(/[^\w\sçãõáéíóúâêôà&-]/g, " ").replace(/\s+/g, " ").trim();
  // a palavra original (com acento) para a descrição
  const pal = orig.split(/\s+/).filter((w) => desc.split(" ").includes(sa(w).replace(/[^\w&-]/g, "")));
  desc = (pal.join(" ") || desc).replace(/[.,!?;:]+$/, "").slice(0, 60);
  if (desc && desc === desc.toLowerCase()) desc = desc.charAt(0).toUpperCase() + desc.slice(1);   // "iFood" fica como foi escrito
  return { tipo: receita ? "receita" : "despesa", valor, desc, meio: receita && ["credito", "debito", "va"].includes(meio) ? (meio === "va" ? "va" : "pix") : meio, data, nparc };
}

// Categoria do jeito da casa: o mesmo nome já lançado antes, depois as palavras-chave (as da casa ou as padrão)
export function categoria(item, dados) {
  const cfg = (dados && dados.config) || {}, rec = item.tipo === "receita", d = sa(item.desc);
  if (d) {
    const ant = ((dados && dados.lanc) || []).filter((l) => (l.tipo === "receita") === rec && sa(l.desc) === d && l.cat && !l.objId).sort((a, b) => String(b.data || "").localeCompare(String(a.data || "")))[0];
    if (ant) return ant.cat;
  }
  const cats = rec ? (Array.isArray(cfg.rcats) && cfg.rcats.length ? cfg.rcats : CATS_REC) : (Array.isArray(cfg.cats) && cfg.cats.length ? cfg.cats : CATS_DESP);
  const hay = ` ${sa(item.desc).replace(/[^\w&\s]/g, " ")} `;
  let best = null, n = 0;
  for (const c of cats) for (const kw of String(c.k || "").split(",").map(sa).filter(Boolean)) if (hay.includes(` ${kw}`) && kw.length > n) { best = c.n; n = kw.length; }
  if (!best && item.meio === "va" && !rec) best = "Restaurantes e lanches";
  return best || (rec ? "Outras receitas" : "Outros");
}

// Cartão do gasto no crédito: o principal da casa (o escolhido em Ajustes ou o mais usado) e o mês da fatura (mesma conta do app)
const addM = (ym, n) => { const [y, m] = ym.split("-").map(Number), x = y * 12 + m - 1 + n; return `${Math.floor(x / 12)}-${pad(x % 12 + 1)}`; };
export function mesFatura(data, c) { const [y, m, d] = data.split("-").map(Number), ym = `${y}-${pad(m)}`, F = +(c && c.fecha) || 1, V = +(c && c.vence) || 10, fech = d >= F ? addM(ym, 1) : ym; return V > F ? fech : addM(fech, 1); }
export function cartaoPrincipal(dados) {
  const cs = (dados && dados.cartoes) || []; if (!cs.length) return null;
  const esc = dados.config && dados.config.cartaoPrincipal && cs.find((c) => c.id === dados.config.cartaoPrincipal); if (esc) return esc;
  const n = {}; for (const l of dados.lanc || []) if (l.cartaoId && l.tipo !== "receita") n[l.cartaoId] = (n[l.cartaoId] || 0) + 1;
  return cs.reduce((a, c) => ((n[c.id] || 0) > (n[a.id] || 0) ? c : a), cs[0]);
}

// Fatura de um mês = compras lançadas + contas fixas no crédito ainda não lançadas (a mesma regra do app e do lembrete).
const ajM = (f, m) => (f.ajustes && f.ajustes[m]) || null;
const ativoM = (f, m) => f.ativo !== false && !f.repasse && (!f.inicio || f.inicio <= m) && (!f.fim || f.fim >= m) && !(ajM(f, m) && ajM(f, m).pular);
export function totalFatura(dados, c, M) {
  const lanc = dados.lanc || []; let t = lanc.filter((l) => l.cartaoId === c.id && l.mes === M && l.tipo !== "receita").reduce((s, l) => s + (+l.valor || 0), 0);
  for (const mm of [addM(M, -2), addM(M, -1), M]) for (const f of dados.fixos || []) {
    if (f.cartaoId !== c.id || f.tipo === "receita" || !ativoM(f, mm) || lanc.some((l) => l.fixoId === f.id && (l.refMes || l.mes) === mm)) continue;
    const [y, m] = mm.split("-").map(Number), a = ajM(f, mm), dd = Math.min(+((a && a.dia) || f.dia || 1), new Date(Date.UTC(y, m, 0)).getUTCDate());
    if (mesFatura(`${mm}-${pad(dd)}`, c) === M) t += +((a && a.v != null) ? a.v : f.valor) || 0;
  }
  return Math.round(t * 100) / 100;
}
export const vencFatura = (c, M) => { const [y, m] = M.split("-").map(Number); return `${M}-${pad(Math.min(Math.max(1, +c.vence || 10), new Date(Date.UTC(y, m, 0)).getUTCDate()))}`; };

// Respostas aos lembretes, sem valor escrito: "paguei a fatura (do nubank)" e "caiu o salário".
// Fatura: a que vence primeiro, ainda não marcada paga, de 10 dias atrás até 10 dias à frente. Entrada: a conta fixa de
// entrada do mês que ainda não foi recebida e tem a palavra escrita (ou a única de hoje para trás).
export function lerAcao(txt, dados, HOJE) {
  const t = sa(txt), M = HOJE.slice(0, 7), cfg = dados.config || {}, cs = dados.cartoes || [];
  if (VALOR.test(t.replace(/\b\d{1,2}\/\d{1,2}\b/g, " "))) return null;
  const fm = t.match(/^(?:ja )?(?:paguei|pago|quitei)\s+(?:a\s+)?fatura\b\s*(?:d[oa]s?\s+|no\s+|na\s+)?(.*)$/);
  if (fm) {
    const alvo = fm[1].replace(/\b(cartao|de|do|da|hoje)\b/g, " ").trim();
    const lista = alvo ? cs.filter((c) => sa(c.nome).split(/[^a-z0-9]+/).some((w) => w.length > 2 && alvo.includes(w))) : (cartaoPrincipal(dados) ? [cartaoPrincipal(dados)] : []);
    const ops = [];
    for (const c of lista) for (const m of [addM(M, -1), M, addM(M, 1)]) {
      const v = totalFatura(dados, c, m), d = vencFatura(c, m);
      if (v > 0.5 && !(cfg.faturasPagas && cfg.faturasPagas[`${c.id}_${m}`]) && d >= addDia(HOJE, -10) && d <= addDia(HOJE, 10)) ops.push({ acao: "fatura", cid: c.id, nome: c.nome, m, v, venc: d });
    }
    ops.sort((a, b) => (a.venc < b.venc ? -1 : 1));
    return ops[0] || { acao: "nada", msg: alvo ? `Não achei fatura aberta do cartão "${fm[1]}" vencendo perto de hoje.` : "Não achei fatura aberta vencendo perto de hoje." };
  }
  const em = t.match(/^(?:ja )?(?:caiu|recebi|entrou)\s+(?:o\s+|a\s+|meu\s+|minha\s+)?(.+)$/);
  if (em) {
    const alvo = em[1].trim(), pago = (f) => (dados.lanc || []).some((l) => l.fixoId === f.id && (l.refMes || l.mes) === M);
    const dia = (f) => Math.min(+((ajM(f, M) && ajM(f, M).dia) || f.dia || 1), 31);
    const abertos = (dados.fixos || []).filter((f) => f.tipo === "receita" && ativoM(f, M) && !pago(f));
    const ws = alvo.split(/[^a-z0-9]+/).filter((w) => w.length > 2);
    const f = abertos.find((x) => ws.some((w) => sa(x.desc).split(/[^a-z0-9]+/).some((y) => y.startsWith(w) || w.startsWith(y) && y.length > 3)))
      || (/^(salario|pagamento|dinheiro)$/.test(alvo) ? abertos.filter((x) => dia(x) <= +HOJE.slice(8)).sort((a, b) => dia(b) - dia(a))[0] : null);
    if (!f) return null;
    const a = ajM(f, M), v = +((a && a.v != null) ? a.v : f.valor) || 0;
    return { acao: "lanc", tipo: "receita", valor: v, desc: f.desc, cat: f.cat || "Salário", data: HOJE, meio: "pix", nparc: 1, fixoId: f.id, refMes: M, fixoDesc: f.desc };
  }
  return null;
}
