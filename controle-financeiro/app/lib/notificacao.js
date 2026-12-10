// Lê o texto de uma notificação do banco (compra, Pix, débito, vale) e devolve o lançamento.
// Usado por /api/captura (o celular manda a notificação) e pelo teste em Ajustes. Nada aqui grava: só entende o texto.
// Devolve {tipo, valor, desc, meio, final, banco} ou {ignorar: "motivo"}.

const sa = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const VALE = /\b(alelo|pluxee|sodexo|ticket|vr\b|vr beneficios|caju|flash|swile|ben visa|ifood beneficios|ifood benef|vale alimentacao|vale refeicao|va\b)/;
const BANCOS = [["nubank", /\b(nubank|nu pagamentos|\bnu\b)/], ["itau", /\bita[uú]/], ["inter", /\binter\b/], ["c6", /\bc6\b/], ["bradesco", /bradesco/], ["santander", /santander/],
  ["bb", /banco do brasil|\bbb\b|ourocard/], ["caixa", /\bcaixa\b/], ["mercadopago", /mercado ?pago/], ["picpay", /picpay/], ["neon", /\bneon\b/], ["next", /\bnext\b/], ["sicredi", /sicredi/], ["sicoob", /sicoob/],
  ["pagbank", /pagbank|pagseguro/], ["wallet", /google wallet|carteira|samsung wallet|apple pay|wallet/]];
// O que não é compra nem Pix feito (avisos, códigos, recusas, fatura, saldo, agendamento)
const NAO = [/recusad|negad|nao aprovad|nao foi aprovad|bloquead|nao autorizad/, /codigo|token|senha|verifica[cç]ao|acesso (novo|em)|novo (acesso|dispositivo)|login/,
  /fatura (fechou|esta|vence|fecha|disponivel|ja esta)|vencimento|lembrete|pague sua fatura|limite (disponivel|aumentou|ajustado)|aumento de limite/,
  /agendad|programad|sera (enviado|feito|debitado)|aguardando|em processamento|pendente de/, /oferta|promo[cç]ao|cashback disponivel|convite|indique|ganhe|parabens|emprestimo pre/,
  /pagamento (da|de sua|da sua) fatura|fatura paga|recebemos (o )?pagamento/, /rendeu|rendimento|cdb|investimento|resgate automatico/];

// transferência para você mesmo (outra conta sua, mesma titularidade): o dinheiro continua seu
const TRANSF = /para (voce|vc) mesm|para (a )?sua (propria|outra) conta|mesma titularidade|entre (as )?suas contas|transferencia entre contas|para sua caixinha|(guardou|guardado|aplicou|aplicado) (na|em) (sua )?caixinha|resgat\w* da (sua )?caixinha/;

// valores "R$ 1.234,56" no texto, sem os de saldo/limite (ex.: "Saldo disponível: R$ 500,00")
function valores(t) {
  const limpo = t.replace(/(saldo|limite|disponivel|dispon[ií]vel)[^.;\n]{0,25}r\$\s*[\d.]+,\d{2}/gi, " ");
  return [...limpo.matchAll(/r\$\s*([\d.]{1,12},\d{2}|\d+(?:\.\d{2})?)/gi)].map((m) => +(m[1].includes(",") ? m[1].replace(/\./g, "").replace(",", ".") : m[1])).filter((v) => v > 0 && v < 1e6);
}
const titulo = (s) => s.replace(/\s+/g, " ").trim().toLowerCase().replace(/(^|[\s*/-])([a-zà-ú])/g, (_, a, b) => a + b.toUpperCase()).replace(/\b(De|Da|Do|Das|Dos|E|Em|Para)\b/g, (x) => x.toLowerCase()).slice(0, 60);
function loja(orig, s) {
  const pega = (re) => { const m = orig.match(re); return m && m[1] ? m[1].replace(/\s+/g, " ").trim() : ""; };
  const fim = "(?=\\s+(?:para o cart|no cart|com o cart|no cr[eé]dito|no d[eé]bito|via|pelo|pela|em \\d{2}\\/|às|as \\d|hoje|foi|está|esta|com sucesso|aprovad)|[.,;!\\n]|$)";
  let x = "";
  if (/recebeu|recebido|recebida|caiu na sua conta|credito em conta/.test(s)) x = pega(new RegExp("\\bde\\s+(?!R\\$)([^\\d.,;!\\n][^.,;!\\n]{1,60}?)" + fim, "i"));
  if (!x && /pix|transfer|enviou|enviad|pagamento|pagou|boleto/.test(s)) x = pega(new RegExp("\\bpara\\s+(?!o cart|a conta)([^.,;!\\n]{2,60}?)" + fim, "i"));
  if (!x) x = pega(new RegExp("\\bem\\s+(?!\\d{2}\\/)([^.,;!\\n]{2,60}?)" + fim, "i"));
  if (!x) x = pega(/(?:às|as)\s+\d{1,2}[:h]\d{2},?\s+([^.,;!\n]{2,60}?)(?=[.,;!\n]|$)/i);   // Itaú: "..., em 08/12 às 10:12, DROGASIL."
  if (!x) x = pega(new RegExp("\\bno estabelecimento\\s+([^.,;!\\n]{2,60}?)" + fim, "i"));
  x = x.replace(/\s*\*\s*/g, " ").replace(/^(o|a|os|as)\s+/i, "").replace(/\s+(no valor|de r\$).*$/i, "");
  x = x.split(" ").filter((w, i, a) => i === 0 || sa(w) !== sa(a[i - 1])).join(" ");
  x = x.replace(/(\s+[\d-]{2,})+$/, "");   // número da loja no fim ("DROGASIL 123")   // "Ifood Ifood" → "Ifood"
  return x && !/^r\$/i.test(x) ? titulo(x) : "";
}

export function lerNotificacao(n) {
  const app = String((n && n.app) || ""), tit = String((n && n.titulo) || ""), txt = String((n && n.texto) || "");
  const orig = `${tit}. ${txt}`.replace(/\s+/g, " ").trim(), s = sa(orig), sapp = sa(app);
  if (!/r\$\s*\d/i.test(orig)) return { ignorar: "sem valor" };
  for (const re of NAO) if (re.test(s)) return { ignorar: "aviso, não é gasto nem entrada" };
  if (TRANSF.test(s)) return { ignorar: "transferência entre as suas contas, não é gasto" };
  const vs = valores(orig); if (!vs.length) return { ignorar: "sem valor" };
  const valor = vs[0];
  const estorno = /estorn|devolu[cç]|reembols|cancelamento da compra|compra cancelada/.test(s);
  const receita = estorno || /recebeu|recebido|recebida|caiu na (sua )?conta|credito em conta|deposito|salario|voce ganhou|entrada de/.test(s);
  const gasto = /compra|comprou|enviou|enviad|pagamento|pagou|pago|debit|saque|transferencia (de|realizada|feita)|pix (de|realizado|feito|enviado)|aprovad/.test(s);
  const carteira = /wallet|carteira/.test(sapp);   // Google/Samsung Wallet, Apple Pay: "R$ 15,00 em PADARIA" é compra
  if (!receita && !gasto && !carteira) return { ignorar: "não entendi se é gasto ou entrada" };
  const vale = VALE.test(sapp) || VALE.test(s);
  const meio = vale ? (/refei/.test(s + " " + sapp) && !/alimenta/.test(s) ? "vr" : "va") : /pix/.test(s) ? "pix" : /transfer|ted\b|doc\b/.test(s) ? "transferencia" : /boleto|pagamento (de|realizado)|pagou/.test(s) ? "boleto" : /debito/.test(s) ? "debito"
    : carteira || /credito|cartao|compra aprovada|compra de r\$|comprou|aprovad/.test(s) ? "credito" : "pix";
  const fm = orig.match(/final\s*(?:do cart[aã]o\s*)?(\d{4})/i);
  const banco = (BANCOS.find(([, re]) => re.test(sapp)) || BANCOS.find(([, re]) => re.test(s)) || [""])[0];
  let desc = loja(orig, s);
  if (!desc) desc = estorno ? "Estorno" : receita ? (meio === "pix" ? "Pix recebido" : "Entrada") : meio === "pix" ? "Pix enviado" : meio === "debito" ? "Compra no débito" : "Compra no cartão";
  if (estorno && !/^estorno/i.test(desc)) desc = "Estorno " + desc;
  return { tipo: receita ? "receita" : "despesa", valor, desc, meio: receita && meio === "credito" ? "pix" : meio, final: fm ? fm[1] : "", banco };
}
