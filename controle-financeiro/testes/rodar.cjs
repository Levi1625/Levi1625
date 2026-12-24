// Testes do Bolso em Dia com uma família fictícia (testes/familia-teste.json). Nenhum dado real.
// Rode antes de publicar: node controle-financeiro/testes/rodar.cjs   (sai com código 1 se algo falhar)
// Cada erro corrigido no app ganha um teste aqui, para não voltar.
const { chromium } = require('playwright');
const montar = require('./montar.cjs');
const ARQ = 'file://' + montar();
const R = []; let falhas = 0;
const ok = (c, t) => { R.push((c ? 'OK   ' : 'ERRO ') + t); if (!c) falhas++; };
const secao = t => R.push('\n== ' + t);

async function abrir(b, data, espera = 6000, tudoAberto = true) {
  const p = await b.newPage({viewport:{width:390, height:844}, tudoAberto}); const erros = [];
  p.on('pageerror', e => erros.push(e.message));
  await p.clock.setFixedTime(new Date(data + 'T10:00:00'));
  await p.goto(ARQ); await p.waitForTimeout(espera);   // espera as correções únicas do app rodarem
  return {p, erros};
}
const texto = p => p.evaluate(() => document.querySelector('main').innerText);
const ir = async (p, h) => { await p.evaluate(h => { location.hash = h; }, h); await p.waitForTimeout(350); };

// 1) As contas batem entre si (projeção, Contas dia a dia, Guardado, saldo de hoje, tela Hoje)
async function contasBatem(b, data) {
  const {p, erros} = await abrir(b, data);
  const r = await p.evaluate(() => {
    const T = window.__T, S = T.S; T.render(); const fut = T.fluxo(), near = (a, b, t = 1) => Math.abs((+a || 0) - (+b || 0)) <= t, ruim = [];
    const cx0 = S.objs.filter(o => o.nome === 'Sobras (reserva livre)' && o.status !== 'concluido').reduce((t, o) => t + T.objGuardado(o), 0);
    if (!near((T.saldoHoje() ?? 0) + cx0 + fut[0].entra - fut[0].sai - fut[0].cobre, fut[0].livre)) ruim.push('mês atual não parte do saldo de hoje');
    fut.forEach((x, i) => { if (!near(x.contaFim + x.cx, x.livre)) ruim.push(`${x.m}: conta + caixinha ≠ total`);
      const P = T.partesMes(x, i); if (!near(P.fx + P.fat + P.dia + Object.values(P.obj).reduce((t, v) => t + v, 0), x.sai + x.cobre)) ruim.push(`${x.m}: partes do mês ≠ o que sai`); });
    fut.slice(1).forEach(x => { const lm = T.linhaMes(x.m); if (!lm.saldoD) return; const v = Object.values(lm.saldoD);
      if (Math.min(...v) < -1) ruim.push(`${x.m}: conta fica negativa (${Math.round(Math.min(...v))})`);
      if (!near(lm.saldoD[lm.nd], Math.max(0, x.contaFim), 1.5)) ruim.push(`${x.m}: Contas termina ${Math.round(lm.saldoD[lm.nd])}, projeção ${Math.round(x.contaFim)}`); });
    // saldo de hoje refeito à mão: já no saldo o que é de antes do dia do saldo; data futura = agendado
    const sd = S.cfg.saldo, hoje = T.hoje(); let v = +sd.v;
    S.lanc.forEach(l => { const em = String(l.criado || '') <= sd.em, no = !l.data || !sd.d ? em : (l.data < sd.d || (l.data === sd.d && em)); if (no || (l.data && l.data > hoje)) return;
      if (l.tipo === 'receita') { if (!T.isVARec(l)) v += +l.valor; } else if (['pix', 'debito', 'dinheiro', 'boleto', 'transferencia'].includes(l.meio)) v -= +l.valor; });
    Object.values(S.cfg.faturasPagas || {}).forEach(fp => { if (fp && fp.em > sd.em) v -= +fp.v || 0; });
    S.objs.forEach(o => (o.movs || []).forEach(mv => { if (mv.em && mv.em > sd.em && mv.t !== 'passar') v -= +mv.v; }));
    if (!near(v, T.saldoHoje(), 0.02)) ruim.push(`saldo de hoje ${T.saldoHoje()} ≠ refeito ${v.toFixed(2)}`);
    const G = T.guardadoMesAMes(); G.out.forEach((l, i) => { if (!near(l.sobras, Math.max(0, fut[i].cx))) ruim.push(`${l.m}: Guardado Sobras ≠ projeção`); if (Object.values(l.cx).some(x => x < -0.5)) ruim.push(`${l.m}: caixinha negativa`); });
    return {ruim, pode:Math.round(T.podeGastar().total)};
  });
  ok(!r.ruim.length, `${data}: projeção, Contas, Guardado e saldo de hoje batem${r.ruim.length ? ' → ' + r.ruim.slice(0, 4).join('; ') : ''}`);
  await ir(p, '#inicio'); const h = (await texto(p)).match(/Pode gastar até [^\n]*\n+R\$\s*([\d.]+)/);
  if (h) ok(+h[1].replace(/\./g, '') === r.pode, `${data}: tela Hoje mostra o mesmo "pode gastar" (${h[1]} × ${r.pode})`);
  ok(!erros.length, `${data}: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`);
  await p.close();
}

// 2) Cada gasto mexe exatamente no número certo
async function gastos(b) {
  const {p, erros} = await abrir(b, '2026-11-22');
  const foto = () => p.evaluate(() => { const T = window.__T; T.render(); const g = T.podeGastar(), f = T.fluxo(); return {pode:g.total, comida:g.comida, vale:T.saldoVAHoje() || 0, conta:T.saldoHoje(), dez:f[1].livre}; });
  // dia = dia a dia fora comida (desconta do pode gastar) · comida = só da comida · fora = fora do dia a dia (sai da sobra do mês)
  const casos = [
    ['Padaria 30 no pix', 'comida', {valor:30, desc:'Padaria', cat:'Restaurantes e lanches', meio:'pix'}],
    ['Restaurante 40 no vale', 'comida', {valor:40, desc:'Restaurante', cat:'Restaurantes e lanches', meio:'va'}],
    ['Mercado 35 no cartão', 'comida', {valor:35, desc:'Mercado', cat:'Mercado', meio:'credito', cartaoId:'azul'}],
    ['Bar 50 no pix', 'dia', {valor:50, desc:'Bar', cat:'Bares e saídas', meio:'pix'}],
    ['Gasolina 100 no cartão', 'dia', {valor:100, desc:'Gasolina', cat:'Transporte', meio:'credito', cartaoId:'azul'}],
    ['Farmácia 25 no débito', 'dia', {valor:25, desc:'Farmácia', cat:'Saúde', meio:'debito'}],
    ['Presente 60 (categoria sem limite)', 'dia', {valor:60, desc:'Presente', cat:'Presentes & doações', meio:'pix'}],
    ['Multa 90 (fora do dia a dia)', 'fora', {valor:90, desc:'Multa', cat:'Impostos & taxas', meio:'pix'}],
    ['Consulta 200 (saúde fora da farmácia)', 'fora', {valor:200, desc:'Consulta médica', cat:'Saúde', meio:'pix'}],
  ];
  let a = await foto();
  for (const [nome, tipo, o] of casos) {
    await p.evaluate(async o => { const T = window.__T; await T.criarLanc({tipo:'despesa', data:T.hoje(), nparc:1, ...o}); }, o); await p.waitForTimeout(250);
    const d = await foto(), v = o.valor, dP = d.pode - a.pode, dC = d.comida - a.comida, dT = d.dez - a.dez;
    const eP = tipo === 'dia' ? Math.max(-v, -a.pode) : 0, eC = tipo === 'comida' ? Math.max(-v, -a.comida) : 0;
    const bom = Math.abs(dP - eP) < 0.6 && Math.abs(dC - eC) < 0.6 && (o.meio !== 'va' || Math.abs(d.vale - a.vale + v) < 0.6) && (tipo !== 'dia' || a.pode < v || Math.abs(dT) < 0.6) && (tipo !== 'fora' || (dT <= 0.6 && dT >= -v - 0.6));
    ok(bom, `${nome}: pode gastar ${dP.toFixed(0)} (esperado ${eP.toFixed(0)}) · comida ${dC.toFixed(0)} (esperado ${eC.toFixed(0)}) · fim de dez ${dT.toFixed(0)}`); a = d; }
  ok(!erros.length, `gastos: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 3) Gasto com data no futuro é agendado (não sai da conta hoje)
async function agendado(b) {
  const {p, erros} = await abrir(b, '2026-11-22');
  const foto = () => p.evaluate(() => { const T = window.__T; T.render(); const f = T.fluxo(), g = T.podeGastar(), by = m => f.find(x => x.m === m), fim = m => { const lm = T.linhaMes(m); return lm.saldoD[lm.nd]; };
    return {conta:T.saldoHoje(), dia:g.dia, pode:g.total, reserva:g.reserva, nov:by('2026-11').livre, jan:by('2027-01').livre, fimJan:fim('2027-01'), contaFimJan:Math.max(0, by('2027-01').contaFim)}; });
  const a = await foto();
  await p.evaluate(async () => { const T = window.__T; await T.criarLanc({tipo:'despesa', valor:2500, desc:'Reforma do banheiro', cat:'Moradia', data:'2027-01-30', meio:'pix', nparc:1}); await T.criarLanc({tipo:'despesa', valor:300, desc:'Conserto do portão', cat:'Moradia', data:'2026-11-28', meio:'pix', nparc:1}); });
  await p.waitForTimeout(300); const d = await foto();
  ok(Math.abs(d.conta - a.conta) < 0.6, `"Na conta" não muda no dia em que lança (${a.conta} → ${d.conta})`);
  ok(Math.abs(d.pode - a.pode) < 0.6, `o "pode gastar" de hoje não muda (${Math.round(a.pode)} → ${Math.round(d.pode)})`);
  ok(Math.abs(d.nov - a.nov + 300) < 0.6 && Math.abs(d.jan - a.jan + 2800) < 0.6, `cada um entra no mês da data (nov ${Math.round(d.nov - a.nov)}, jan acumulado ${Math.round(d.jan - a.jan)})`);
  ok(Math.abs(d.fimJan - d.contaFimJan) < 2, 'Contas de janeiro fecha igual à projeção');
  await ir(p, '#contas'); ok(await p.evaluate(() => [...document.querySelectorAll('#listaMes .ln[data-dia="28"]')].some(e => /Conserto do portão[\s\S]*agendado/i.test(e.innerText))), 'Contas de novembro: conserto no dia 28, "agendado"');
  await ir(p, '#inicio'); { const t = await p.evaluate(() => (document.querySelector('#proximos') || {}).innerText || ''); ok(/Entra/.test(t) && /A pagar/.test(t), 'Hoje › Próximos pagamentos mostra o que entra e o que há para pagar (o calendário inteiro fica em Mês)'); }
  await p.clock.setFixedTime(new Date('2027-01-31T10:00:00')); const z = await p.evaluate(() => { window.__T.render(); return window.__T.saldoHoje(); });
  ok(Math.abs(d.conta - z - 2800) < 0.6, `quando a data chega, sai da conta (${Math.round(d.conta - z)})`);
  ok(!erros.length, `agendado: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 3b) Mexer num mês à frente nunca muda o "pode gastar" de hoje (vira aviso)
async function futuroNaoMexe(b) {
  const {p, erros} = await abrir(b, '2026-11-22');
  const g = () => p.evaluate(() => { const T = window.__T; T.render(); const x = T.podeGastar(); return {pode:x.total, falta:x.falta, pior:x.pior, livre:x.livre}; });
  const a = await g();
  await p.evaluate(async () => { await window.__T.criarLanc({tipo:'despesa', valor:15000, desc:'Reforma grande', cat:'Moradia', data:'2027-03-15', meio:'pix', nparc:1}); }); await p.waitForTimeout(300);
  const d = await g();
  ok(d.falta > 0, `o gasto de março deixa um mês negativo (${d.pior})`);
  ok(Math.abs(d.pode - a.pode) < 0.6, `mesmo assim o "pode gastar" de hoje não muda (${Math.round(a.pode)} → ${Math.round(d.pode)})`);
  ok(d.livre < 0 && Math.abs(d.livre + d.falta) < 1, `"tirando tudo" fica negativo e mostra quanto falta (${Math.round(d.livre)})`);
  await ir(p, '#planos'); ok(/Falta tirando tudo: .* em mar\/27/.test(await texto(p)), 'Ano mostra "Falta tirando tudo … em mar/27"');
  ok(!erros.length, `mês futuro: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 3c) Categoria estourada: novo gasto do dia a dia ainda desconta (as sem limite entram na mesma conta)
async function estourada(b) {
  const {p, erros} = await abrir(b, '2026-11-22');
  const pode = () => p.evaluate(() => { const T = window.__T; T.render(); return T.podeGastar().total; });
  const gasta = (desc, cat, valor) => p.evaluate(async o => { await window.__T.criarLanc({tipo:'despesa', data:window.__T.hoje(), meio:'pix', nparc:1, ...o}); }, {desc, cat, valor});
  const a = await pode();
  await gasta('Show grande', 'Lazer', Math.round(a - 60)); await p.waitForTimeout(250);
  const d = await pode();
  ok(Math.abs(d - 60) < 1, `estourou o Lazer: sobra o que falta no total do dia a dia (${Math.round(a)} → ${Math.round(d)}, esperado 60)`);
  await gasta('Bar', 'Bares e saídas', 30); await p.waitForTimeout(250);
  const e = await pode();
  ok(Math.abs(e - 30) < 1, `mais um gasto depois de estourar ainda desconta (${Math.round(d)} → ${Math.round(e)})`);
  await gasta('Cabeleireiro', 'Cuidados pessoais', 50); await p.waitForTimeout(250);
  const f = await pode();
  ok(Math.abs(f) < 1, `categoria sem limite também desconta, até zerar (${Math.round(e)} → ${Math.round(f)})`);
  ok(!erros.length, `estourada: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 3d) A confirmação do lançamento diz o que mudou no "pode gastar" ou por que não mudou
async function confirmacao(b) {
  const {p, erros} = await abrir(b, '2026-11-22');
  const lanca = (txt, item) => p.evaluate(async ([txt, item]) => { const T = window.__T; window.__AI = {acao:'lancar', itens:[{data:T.hoje(), meio:'pix', ...item}]}; const r = await T.lancarTexto(txt); return T.resHTML(r).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); }, [txt, item]);
  let h = await lanca('bar 50 pix', {tipo:'despesa', valor:50, desc:'Bar', cat:'Bares e saídas'});
  ok(/Pode gastar: R\$\s*[\d.]+ → R\$\s*[\d.]+/.test(h), `gasto do dia a dia mostra "Pode gastar: antes → depois" (${(h.match(/Pode gastar[^·]*/) || [''])[0].trim()})`);
  h = await lanca('padaria 9 pix', {tipo:'despesa', valor:9, desc:'Padaria', cat:'Restaurantes e lanches'});
  ok(/Pode gastar continua/.test(h) && /Comida: falta/.test(h) && /comida paga na conta/.test(h), 'comida pela conta explica: pode gastar continua, comida diminui');
  h = await lanca('reforma 500 dia 30/01 pix', {tipo:'despesa', valor:500, desc:'Reforma', cat:'Moradia', data:'2027-01-30'});
  ok(/agendado para/.test(h), 'agendado explica que só sai no dia');
  ok(!erros.length, `confirmação: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 3e) Regras do "pode gastar": média (não o previsto), Saúde só farmácia, nunca mais que o dinheiro livre
async function regrasPode(b) {
  const {p, erros} = await abrir(b, '2026-11-22');
  const g = () => p.evaluate(() => { const T = window.__T; T.render(); const x = T.podeGastar(), d = T.diaDiaBase(), f = T.fluxo();
    return {total:x.total, livre:x.livre, somaFalta:d.lista.reduce((t, c) => t + c.falta, 0), resto:d.resto, projMedia:d.lista.every(c => c.mudou || Math.abs(c.proj - c.media) < 0.6), lazer:(d.lista.find(c => c.c === 'Lazer') || {}).media, dez:f[1].livre, orc:Object.keys(T.S.cfg.orc || {})}; });
  const a = await g();
  ok(!a.orc.some(c => ['Lazer', 'Compras', 'Bares e saídas', 'Transporte', 'Saúde', 'Outros'].includes(c)) && a.orc.includes('Mercado'), `valores antigos do dia a dia voltaram para a média; comida continua (${a.orc.join(', ')})`);
  ok(a.projMedia, 'sem valor mudado, o previsto de cada categoria é a média');
  ok(Math.abs(a.somaFalta - a.resto) < 1 && Math.abs(a.total - a.resto) < 0.6, `a soma do que falta em cada categoria é o pode gastar (${Math.round(a.somaFalta)} × ${Math.round(a.total)})`);
  await p.evaluate(v => { const S = window.__T.S; return S.db.doc('config/geral').set({...S.cfg, orcMes:{...(S.cfg.orcMes || {}), '2026-11':{Lazer:v + 500}}}); }, a.lazer); await p.waitForTimeout(300);
  const d = await g();
  ok(Math.abs(d.total - a.total - 500) < 0.6, `projetar R$ 500 a mais em Lazer aumenta o pode gastar em R$ 500 (${Math.round(a.total)} → ${Math.round(d.total)})`);
  ok(Math.abs(a.dez - d.dez - 500) < 0.6, `e o dinheiro no fim de dezembro diminui R$ 500 (${Math.round(a.dez)} → ${Math.round(d.dez)})`);
  await p.evaluate(() => { const S = window.__T.S; return S.db.doc('config/geral').set({...S.cfg, orcMes:{...(S.cfg.orcMes || {}), '2027-03':{Lazer:2000}}}); }); await p.waitForTimeout(300);
  const e = await g();
  ok(Math.abs(e.total - d.total) < 0.6, `mudar o previsto de março não muda o pode gastar de hoje (${Math.round(d.total)} → ${Math.round(e.total)})`);
  await p.evaluate(async () => { await window.__T.criarLanc({tipo:'despesa', valor:30, desc:'Drogaria', cat:'Saúde', data:window.__T.hoje(), meio:'pix', nparc:1}); }); await p.waitForTimeout(300);
  const f = await g();
  ok(Math.abs(f.total - e.total + 30) < 0.6, `farmácia desconta (${Math.round(e.total)} → ${Math.round(f.total)})`);
  await p.evaluate(() => { const S = window.__T.S; return S.db.doc('config/geral').set({...S.cfg, saldo:{...S.cfg.saldo, v:-9000}}); }); await p.waitForTimeout(300);
  const h = await g();
  ok(Math.abs(h.total - f.total) < 0.6 && h.livre < 0, `com pouco dinheiro, o pode gastar não some: o "tirando tudo" fica negativo para ajustar (${Math.round(h.total)} · ${Math.round(h.livre)})`);
  await ir(p, '#planos'); ok(/Falta tirando tudo/.test(await texto(p)), 'Ano mostra "Falta tirando tudo"');
  await ir(p, '#inicio'); ok(/a conta não fecha: faltam R\$/.test(await texto(p)), 'Hoje mostra a frase mais urgente: a conta não fecha até o salário');
  ok(!erros.length, `regras: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 3f) Tela Hoje clara (pedido do dono + análise do Cursor): pode gastar é sempre o número grande; por dia = total ÷ dias contando hoje;
// a lista soma o total; quem passou vem primeiro; uma regra só (proporcional) para passar do previsto e para "Terminei";
// comida aparece (também com o vale vazio); um aviso só; próximo aperto no topo; Como calculei cabe no celular.
async function hojeClara(b) {
  const {p, erros} = await abrir(b, '2026-11-22'); await ir(p, '#inicio');
  const le = () => p.evaluate(() => { const T = window.__T; T.render(); const sec = document.getElementById('faltaGastar'), DD = T.diaDiaBase(), g = T.podeGastar();
    const rows = sec ? [...sec.querySelectorAll('.lw')].map(w => ({g:w.dataset.g, t:w.querySelector('.t1').textContent, s:w.querySelector('.t2').textContent, v:+w.querySelector('.am').textContent.replace(/\D/g, ''), manter:!!w.querySelector('[data-a="projManter"]')})) : [];
    const n2 = ['.topo [data-cnt=pode]', '.ctz[data-k=va]'].map(q => (document.querySelector(q) || {}).innerText || '');
    return {dd:rows.filter(r => r.g === 'dia'), com:rows.filter(r => r.g === 'com'), rows, txt:sec ? sec.innerText : '', hero:(document.querySelector('.topo') || {}).innerText || '', fr:(document.getElementById('fraseHoje') || {}).innerText || '', main:document.querySelector('main').innerText, n2,
      total:g.total, porDia:g.porDia, dias:g.dias, livre:g.livre, pior:g.pior, lim:g.limCaixa, pdc:g.porDiaCaixa, livre1:g.pj.livre1, DD, CM:T.comidaMes(T.ymNow()), aj:T.ajusteMes(T.ymNow()),
      nAv:document.querySelectorAll('#aviso1 .av1').length, mais:!!document.querySelector('[data-a="avisosTodos"]'), av:T.avisosHoje(T.ymNow()).map(a => ({h:a.h, ap:!!a.ap})), ap:T.proxAperto()}; });
  const soma = a => a.reduce((t, x) => t + x.v, 0), gasta = (o, data) => p.evaluate(async ([o, data]) => { const T = window.__T; await T.criarLanc({tipo:'despesa', data:data || T.hoje(), meio:'pix', nparc:1, ...o}); }, [o, data || null]);
  const cfg = o => p.evaluate(o => { const S = window.__T.S; return S.db.doc('config/geral').set({...S.cfg, ...o}); }, o);
  let a = await le();
  ok(a.dias === 9 && Math.abs(a.porDia - a.total / 9) < 0.01, `por dia = pode gastar ÷ 9 dias, contando hoje (${Math.round(a.porDia)} = ${Math.round(a.total)} ÷ ${a.dias})`);
  ok(/9 dias \(com hoje\)/.test(a.txt), 'a lista diz os mesmos 9 dias do "por dia"');
  ok(soma(a.dd) === Math.round(a.total), `os valores da lista somam o pode gastar (${soma(a.dd)} × ${Math.round(a.total)})`);
  ok(soma(a.com) === Math.round(a.CM.falta) && a.com.length === a.CM.lista.length, `a comida da lista soma o "Comida à parte" (${soma(a.com)} × ${Math.round(a.CM.falta)})`);
  ok(/Pode gastar até/.test(a.hero) && !/Segure/.test(a.hero), 'o topo mostra o pode gastar como número grande');
  ok(a.n2.every(t => /R\$/.test(t)) && /Vale\s*comida/.test(a.n2[1]) && !/tirando tudo|Comprometido/.test(a.hero), `a decisão de agora: pode gastar (salário) no número grande e vale (comida) no bolso (${a.n2.join(' × ').replace(/\s+/g, ' ')})`);
  await ir(p, '#planos'); const ano = await p.evaluate(() => document.querySelector('main').innerText); await ir(p, '#inicio');
  ok(a.livre >= 0 ? new RegExp(`O que segura ${a.pior.slice(5) === '11' ? 'nov' : '[a-z]{3}'}\\/\\d\\d\\s*R\\$\\s*[\\d.]+`).test(ano) && /O mês mais justo é (este \()?[a-z]{3}\/\d\d/.test(ano) : /Falta tirando tudo/.test(ano), `a sobra tem o nome do mês, na tela Ano (${(ano.match(/O que segura[^\n]*\n[^\n]*/) || [''])[0].replace(/\n/g, ' ')})`);
  // quem passou vem primeiro e o resto cobre proporcional ao que faltava em cada uma
  const lz = a.DD.lista.find(x => x.c === 'Lazer');
  if (!(lz.passou > 0.5)) { await gasta({valor:Math.round(lz.falta + 50), desc:'Show', cat:'Lazer'}); await p.waitForTimeout(250); a = await le(); }
  const ks = a.DD.lista.filter(x => x.era > 0.5).map(x => x.falta / x.era);
  ok(a.dd[0].t === 'Lazer' && /passou R\$\s*[\d.]+ do previsto/.test(a.dd[0].s), `quem passou do previsto vem primeiro (${a.dd[0].t}: ${a.dd[0].s.slice(0, 40)})`);
  ok(ks.length > 1 && ks.every(k => Math.abs(k - ks[0]) < 0.01), `o excesso sai das outras proporcional ao que faltava em cada uma (${ks.map(k => k.toFixed(3)).join(' ')})`);
  ok(a.dd.slice(1).some(x => /era R\$\s*[\d.]+; R\$\s*[\d.]+ cobri(ram|u) Lazer/.test(x.s)), 'a linha mostra "era R$ X; R$ Y cobriram Lazer"');
  ok(a.dd.slice(1).every(x => { const m = x.s.match(/era R\$\s*([\d.]+); R\$\s*([\d.]+) cobri/); return !m || +m[1].replace(/\./g, '') - +m[2].replace(/\./g, '') === x.v; }), '"era" menos "cobriram" fecha com o valor da linha');
  ok(soma(a.dd) === Math.round(a.total), `depois de passar, a lista ainda soma o pode gastar (${soma(a.dd)} × ${Math.round(a.total)})`);
  ok(a.DD.lista.every(x => Math.abs(a.aj.lim[x.c] - (x.gasto + x.falta)) < 0.02), 'a conta do mês (ajusteMes) usa o mesmo previsto do pode gastar');
  const al = (await p.evaluate(() => window.__T.alertasMes(window.__T.ymNow()).map(x => x.h).join(' | '))).replace(/<[^>]+>/g, '');
  ok(/Lazer passou R\$\s*[\d.,]+ do previsto/.test(al) && /proporcional ao que faltava/.test(al) && !/igualmente| cada \(/.test(al), 'o aviso diz "passou do previsto" e que saiu das outras proporcional');
  ok(a.nAv === Math.min(1, a.av.length) && a.mais === (a.av.length > 1) && !/Meta do mês/.test(a.main) && !a.av.some(x => /passou .* do previsto/.test(x.h)), `no máximo um aviso no topo (${a.nAv} de ${a.av.length}); o estouro fica na lista, com o botão`);
  ok(a.rows.filter(r => / passou R\$/.test(r.s)).every(r => r.manter) && a.rows.some(r => r.manter), 'quem passou tem o botão "manter este valor só neste mês"');
  const conf = await p.evaluate(async () => { const T = window.__T; window.__AI = {acao:'lancar', itens:[{data:T.hoje(), meio:'pix', tipo:'despesa', valor:20, desc:'Cinema', cat:'Lazer'}]}; const r = await T.lancarTexto('cinema 20 pix'); return T.resHTML(r).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); });
  ok(/passou R\$\s*[\d.,]+ do previsto do mês\. Saiu das outras categorias, proporcional/.test(conf) && !/igualmente/.test(conf), 'a confirmação do lançamento usa a mesma regra proporcional');
  // "Terminei este gasto": o que sobrou vai para as outras, o total não muda
  a = await le(); const fe = a.DD.lista.filter(x => x.c !== 'Lazer' && x.falta > 0.5).sort((x, y) => y.falta - x.falta)[0];
  await cfg({orcFech:{[await p.evaluate(() => window.__T.ymNow())]:[fe.c]}}); await p.waitForTimeout(250);
  const t = await le(), feD = t.DD.lista.find(x => x.c === fe.c);
  ok(Math.abs(t.total - a.total) < 0.6 && feD.falta === 0 && t.dd.some(x => /terminado no mês/.test(x.s)), `"Terminei" em ${fe.c}: o que sobrou vai para as outras e o pode gastar fica igual (${Math.round(a.total)} → ${Math.round(t.total)})`);
  ok(soma(t.dd) === Math.round(t.total), 'com uma categoria terminada, a lista ainda soma o pode gastar');
  await cfg({orcFech:{}}); await p.waitForTimeout(250);
  // comida: passou num limite de comida sai das outras de comida (proporcional); vale vazio aparece no topo
  const rs = a.CM.lista.find(x => x.c === 'Restaurantes e lanches');
  await gasta({valor:Math.round(rs.falta + 20), desc:'Restaurante', cat:'Restaurantes e lanches'}); await p.waitForTimeout(250);
  const c = await le(), rsC = c.CM.lista.find(x => x.c === 'Restaurantes e lanches'), outC = c.CM.lista.filter(x => x.tirado > 0.005).map(x => x.tirado / (x.falta + x.tirado));
  ok(Math.abs(rsC.passou - 20) < 1 && c.com[0].t === 'Restaurantes e lanches' && /passou R\$\s*20 do limite/.test(c.com[0].s), `comida que passou aparece na lista (${c.com[0].t}: ${c.com[0].s.slice(0, 30)})`);
  ok(outC.length > 1 && outC.every(k => Math.abs(k - outC[0]) < 0.01), `o que passou na comida sai das outras de comida, proporcional (${outC.map(k => k.toFixed(3)).join(' ')})`);
  ok(soma(c.com) === Math.round(c.CM.falta), 'a comida da lista ainda soma o total de comida');
  await cfg({saldoVA:{v:5, d:'2026-11-22', em:new Date('2026-11-22T12:00:00').toISOString()}}); await p.waitForTimeout(250);
  const v = await le();
  ok(/O vale acabou: comida agora sai da conta e come o salário até o dia 26, quando caem R\$/.test(v.hero) && !/O vale acabou/.test(a.hero) && /o vale acabou: sai da conta até o dia 26/.test(v.txt) && v.com.every(r => /sai da conta/.test(r.s)), 'com o vale vazio, o topo avisa (e só com ele vazio) e a comida da lista vem com "sai da conta"');
  // a conta até o dinheiro cair: vira frase, não muda o número
  await cfg({saldo:{...(await p.evaluate(() => window.__T.S.cfg.saldo)), v:(await p.evaluate(() => window.__T.S.cfg.saldo.v)) - (v.livre1 - 60)}}); await p.waitForTimeout(250);
  const l = await le();
  ok(l.lim && Math.abs(l.porDia - l.total / l.dias) < 0.01 && /a conta aguenta R\$\s*[\d.]+ por dia/.test(l.fr) && !/aguenta/.test(l.hero), `pouco dinheiro até o salário: o por dia continua ${Math.round(l.porDia)} e a frase diz que a conta aguenta ${Math.round(l.pdc)} por dia`);
  await cfg({saldo:{...(await p.evaluate(() => window.__T.S.cfg.saldo)), v:(await p.evaluate(() => window.__T.S.cfg.saldo.v)) - 200}}); await p.waitForTimeout(250);
  const n = await le();
  ok(n.livre1 < 0 && /Pode gastar até/.test(n.hero) && /a conta não fecha: faltam R\$/.test(n.fr) && !/Segure|não fecha/.test(n.hero), 'conta que não fecha até o salário: o pode gastar continua no topo e o aviso vira frase');
  await cfg({saldo:{...(await p.evaluate(() => window.__T.S.cfg.saldo)), v:2200}}); await p.waitForTimeout(250);
  // próximo aperto: dezembro precisa de mais do que novembro deixa
  const f0 = await p.evaluate(() => { const T = window.__T; return {livre:T.fluxo()[0].livre, folga:T.folgaInfo(T.ymNow()).v}; });
  await gasta({valor:Math.round(f0.livre - f0.folga + 300), desc:'Conserto grande', cat:'Moradia'}, '2026-12-02'); await p.waitForTimeout(300);
  const z = await le(), cv = await p.evaluate(() => { const T = window.__T; return {livre:T.fluxo()[0].livre, f:T.folgaInfo(T.ymNow())}; });
  ok(z.ap && z.ap.m === '2026-12' && Math.abs(z.ap.falta - (cv.f.v - cv.livre)) < 0.6 && z.ap.falta > 250, `próximo aperto em dez: faltam ${z.ap ? Math.round(z.ap.falta) : '?'} até o dinheiro entrar`);
  ok(z.ap && cv.livre + cv.f.curva[z.ap.dia - 1] < 0 && (z.ap.dia === 1 || cv.livre + cv.f.curva[z.ap.dia - 2] >= -0.5), `o dia do aperto é o dia em que a conta zera (${z.ap && z.ap.dia})`);
  ok(!/aperto|Faltam/.test(z.hero) && /Para cobrir os R\$\s*[\d.]+: /.test(z.fr) && /Falta no dia \d+/.test(z.main) && !z.av.some(x => x.ap), `o topo fica sem alerta; o aperto e como cobrir ficam em "Seu dinheiro até entrar mais" (${z.fr})`);
  // Como calculei em cartões (cabe no celular)
  await p.locator('[data-a="porDiaDet"]').first().click(); await p.waitForTimeout(300);
  const det = await p.evaluate(() => ({t:document.body.innerText, n:document.querySelectorAll('.cc-row').length, larg:Math.max(...[...document.querySelectorAll('.cc-row')].map(e => e.scrollWidth - e.clientWidth))}));
  ok(/contando hoje/.test(det.t) && det.n >= z.DD.lista.length && det.larg <= 1, `Como calculei: ${det.n} cartões sem rolar para o lado e o por dia explicado`);
  // as mesmas regras nos itens de um plano e nas contas de apoio
  const u = await p.evaluate(() => { const T = window.__T, S = T.S, L0 = S.lanc;
    S.lanc = [...L0, {id:'tz1', tipo:'despesa', valor:400, objId:'planoTeste', objItem:'c', data:'2026-11-22', mes:'2026-11', cat:'Viagens', desc:'Comida da viagem'}];
    const r = T.objTetos({id:'planoTeste', itens:[{id:'a', cat:'Hotel', prev:1000}, {id:'b', cat:'Passeios', prev:500}, {id:'c', cat:'Comida', prev:300}]}); S.lanc = L0;
    return {a:r.a.teto, b:r.b.teto, c:r.c.teto, i:T.inteiros([1.4, 1.4, 1.2], 4), rp:T.repartir({x:100, y:300}, -40).d}; });
  ok(Math.abs(u.a - (1000 - 100 * 1000 / 1500)) < 0.01 && Math.abs(u.b - (500 - 100 * 500 / 1500)) < 0.01, `itens de um plano: o que passou sai dos outros proporcional (hotel ${u.a.toFixed(2)}, passeios ${u.b.toFixed(2)})`);
  ok(u.i.reduce((t, x) => t + x, 0) === 4 && Math.abs(u.rp.x + 10) < 0.01 && Math.abs(u.rp.y + 30) < 0.01, `arredonda somando o total (${u.i.join('+')}) e reparte proporcional (−10 / −30)`);
  ok(!erros.length, `tela Hoje: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 3g) Contas e Planos claros (análise do Cursor): resumo que cabe no celular, falta receber separado em conta e vale,
// dia a dia sem impostos (outros à parte), a hipótese do "fica", gráfico de Planos em reais e cada plano numa barra só
async function contasPlanos(b) {
  const {p, erros} = await abrir(b, '2026-11-22');
  // imposto que aparece todo mês na média (ex.: IPVA parcelado): não pode entrar no "Previsto no dia a dia"
  await p.evaluate(async () => { const T = window.__T; for (const m of ['2026-07', '2026-08', '2026-09', '2026-10']) await T.criarLanc({tipo:'despesa', valor:60, desc:'IPVA parcela', cat:'Impostos & taxas', data:m + '-10', meio:'pix', nparc:1}); });
  await p.waitForTimeout(300); await ir(p, '#contas');
  const lerMes = () => p.evaluate(() => { const T = window.__T, txt = document.querySelector('main').textContent, top = document.querySelector('.topo').innerText.replace(/\s+/g, ' '), nao = (document.querySelector('#contaMes') || {textContent:''}).textContent.replace(/\s+/g, ' '), g = T.podeGastar();
    const cort = [...document.querySelectorAll('#cortar .ln')].map(e => ({g:e.dataset.g, t:e.querySelector('.lt>b').textContent, s:e.querySelector('.lt>small').textContent, passou:/passou/.test(e.querySelector('.lv').textContent), v:/passou/.test(e.querySelector('.lv').textContent) ? 0 : +e.querySelector('.lv .num').textContent.replace(/\D/g, '')}));
    const main = document.querySelector('main'); const R = {txt, top, cort, nao, h2:(document.querySelector('#cortar h2') || {}).textContent || '', pode:Math.round(g.total), com:Math.round(g.CM.falta), larg:document.documentElement.scrollWidth - innerWidth}; return R; });
  const c = await lerMes();
  await p.evaluate(() => { window.__T.S.contasAba = 'gastos'; window.__T.render(); }); await p.waitForTimeout(300);
  { const g = await lerMes(); c.cort = g.cort; c.larg = Math.max(c.larg, g.larg); }
  await p.evaluate(() => { window.__T.S.contasAba = 'contas'; window.__T.render(); }); await p.waitForTimeout(300);
  ok(/Ainda vai entrar\s*\d*\s*\+ R\$\s*3\.000/.test(c.nao) && /Ainda cai no vale, só para comida\s*R\$\s*1\.800/.test(c.nao), `"Ainda vai entrar" mostra só o que cai na conta; o vale vem à parte (${c.nao.slice(0, 110)})`);
  ok(!/R\$/.test(c.top) && /Fica no fim do mês/.test(c.nao) && c.larg <= 1, 'Mês: a conta do mês aparece uma vez só (sem repetir no topo) e nada passa da largura do celular');
  const dia = c.cort.filter(x => x.g === 'dia'), com = c.cort.filter(x => x.g === 'com'), soma = dia.reduce((t, x) => t + x.v, 0);
  ok(/Contas que faltam/.test(c.nao) && /Aluguel|Financiamento|Energia|Academia/.test(c.nao), `Mês › a conta do mês lista o que o salário já deve`);
  ok(dia.length > 0 && soma === c.pode && c.cort.every(x => /já foi R\$\s*[\d.]+ · previsto R\$\s*[\d.]+/.test(x.s)), `Mês › "Dá para cortar": o dia a dia soma o pode gastar e cada linha mostra já foi × previsto (${soma} × ${c.pode})`);
  ok(!c.cort.some(x => /Impostos/.test(x.t)) && /Impostos/.test(c.nao), 'imposto da média fica na conta do mês, fora do dia a dia que dá para cortar');
  ok(com.length > 0 && com.reduce((t, x) => t + x.v, 0) === c.com, 'a comida está em "Dá para cortar", com a sua etiqueta');
  ok(/O "fica" de cada dia vale se o dia a dia que falta sair aos poucos/.test(c.txt), 'Mês diz a hipótese dos saldos de cada dia');
  await ir(p, '#planos');
  const pl = await p.evaluate(() => { const main = document.querySelector('main'), T = window.__T; return {txt:main.innerText, larg:document.documentElement.scrollWidth - innerWidth, min:document.querySelectorAll('.anoz .min').length, txtB:[...document.querySelectorAll('.anoz .num')].map(e => e.textContent).join(' '), vals:T.fluxo().map((x, i) => { const t = (document.querySelectorAll('.anoz .num')[i] || {}).textContent || 'x', v = +t.replace('−', '-').replace('k', '').replace(',', '.') * (/k/.test(t) ? 1000 : 1); return Math.abs(v - x.livre) <= (/k/.test(t) ? (/,/.test(t) ? 51 : 501) : 1); }),
    planos:[...document.querySelectorAll('.plano')].map(e => ({t:e.innerText.replace(/\s+/g, ' '), barras:e.querySelectorAll('.pbar span').length})), prev:T.S.objs.filter(o => o.status !== 'concluido').map(o => (o.itens || []).reduce((t, i) => t + (+i.prev || 0), 0))}; });
  ok(pl.vals.length >= 12 && pl.vals.every(Boolean) && pl.larg <= 1 && pl.min === 1, `Ano: cada barra com o valor do fim do mês, o mais justo marcado, sem estourar a tela (${pl.txtB})`);
  ok(pl.planos.length > 0 && pl.planos.every(x => { const v = ['já pago', 'guardado', 'falta'].map(k => +((x.t.match(new RegExp(k + ' R\\$\\s*([\\d.]+)')) || [])[1] || 'NaN').replace(/\./g, '')), tot = +((x.t.match(/ de R\$\s*([\d.]+)/) || [])[1] || 'NaN').replace(/\./g, ''); return x.barras === 2 && v.every(n => !isNaN(n)) && v[0] + v[1] + v[2] === tot; }), `cada plano numa barra só: já pago + guardado + falta = total (${pl.planos.map(x => x.t.slice(0, 60)).join(' | ')})`);
  ok(!erros.length, `Contas e Planos: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 3h) Segurança no aparelho: a senha de 4 números é oferecida uma vez no app instalado; depois de 5 erros, espera
// (e recarregar não zera); "Esqueci a senha" só funciona com internet (sem internet a trava continua).
async function seguranca(b) {
  // por http, como no celular: em file:// o Chromium às vezes perde o localStorage inteiro ao recarregar, antes de o app abrir
  const html = require('fs').readFileSync(ARQ.replace('file://', '')), srv = require('http').createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(html); }); await new Promise(ok => srv.listen(0, '127.0.0.1', ok)); const URL_ = `http://127.0.0.1:${srv.address().port}/`;
  const p = await b.newPage({viewport:{width:390, height:844}}), erros = []; p.on('pageerror', e => erros.push(e.message));
  await p.clock.setFixedTime(new Date('2026-11-22T10:00:00'));
  await p.addInitScript(() => { window.__sairChamado = []; window.__semNet = true; window.__casa = {papel:() => 'dono', email:() => 'dono@teste.com', dono:() => 'dono@teste.com', whats:() => ({}), casas:() => [],
    sair:async o => { window.__sairChamado.push(o || {}); if (window.__semNet) throw new Error('sem internet'); return true; }}; });
  await p.goto(URL_); await p.waitForTimeout(2500);
  const tem = s => p.evaluate(s => !!document.querySelector(s), s), dig = async t => { for (const c of t) { await p.click(`#pinlock [data-pin="${c}"]`); await p.waitForTimeout(40); } };
  ok(await tem('#pinOferta'), 'no app instalado, a senha de 4 números é oferecida na tela Hoje');
  await p.click('#pinOferta [data-a="pinNao"]'); await p.waitForTimeout(300); await p.reload(); await p.waitForTimeout(2500);
  ok(!(await tem('#pinOferta')), '"Agora não" não pergunta de novo');
  await p.evaluate(() => { localStorage.removeItem('bolso:pinOferta'); }); await p.reload(); await p.waitForTimeout(2500);
  await p.click('#pinOferta [data-a="pinToggle"]'); await p.waitForTimeout(200); await dig('2580'); await dig('2580'); await p.waitForTimeout(300);
  ok(!!(await p.evaluate(() => localStorage.getItem('bolso:pin'))) && !(await tem('#pinOferta')), 'cria a senha pela oferta e a oferta some');
  await p.evaluate(() => sessionStorage.removeItem('bolso:liberado')); await p.reload(); await p.waitForTimeout(2500);
  ok(await tem('#pinlock'), 'ao abrir de novo, pede a senha');
  for (let i = 0; i < 5; i++) await dig('1111');
  let msg = await p.evaluate(() => document.querySelector('#pinlock').innerText);
  ok(/Espere 30 s/.test(msg), `depois de 5 erros, espera 30 s (${msg.match(/Senha errada[^\n]*/) || ''})`);
  await dig('2580'); msg = await p.evaluate(() => document.querySelector('#pinlock') && document.querySelector('#pinlock').innerText);
  ok(!!msg && /Muitas tentativas/.test(msg), 'durante a espera, nem a senha certa abre');
  await p.reload(); await p.waitForTimeout(2500); await dig('2580');
  ok(await tem('#pinlock'), 'recarregar a página não zera a espera');
  await p.clock.setFixedTime(new Date('2026-11-22T10:01:00')); await dig('2580'); await p.waitForTimeout(300);
  ok(!(await tem('#pinlock')), 'passada a espera, a senha certa abre');
  // esqueci a senha: sem internet a trava continua; com internet sai da conta e tira a senha do aparelho
  await p.evaluate(() => sessionStorage.removeItem('bolso:liberado')); await p.reload(); await p.waitForTimeout(2500);
  p.on('dialog', d => d.accept());
  await p.click('#pinlock [data-pin="esqueci"]'); await p.waitForTimeout(400);
  msg = await p.evaluate(() => document.querySelector('#pinlock') && document.querySelector('#pinlock').innerText);
  ok(!!msg && /Sem internet/.test(msg) && !!(await p.evaluate(() => localStorage.getItem('bolso:pin'))), '"Esqueci a senha" sem internet: a trava e a senha continuam');
  await p.evaluate(() => { window.__semNet = false; }); await p.click('#pinlock [data-pin="esqueci"]'); await p.waitForTimeout(400);
  const ch = await p.evaluate(() => window.__sairChamado);
  ok(ch.length === 2 && (ch[1].tirar || []).includes('bolso:pin'), '"Esqueci a senha" com internet sai da conta e tira a senha do aparelho');
  ok(!erros.length, `segurança: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close(); srv.closeAllConnections(); srv.close();
}

// 3i) Celular: todo campo de texto com letra de 16 px (o iPhone não dá zoom ao tocar); no Lançar, a caixa de escrever fica embaixo
async function celular(b) {
  const {p, erros} = await abrir(b, '2026-11-22', 2500); await ir(p, '#inicio');
  const pequenos = () => p.evaluate(() => [...document.querySelectorAll('input,select,textarea')].filter(e => !['checkbox', 'radio', 'range', 'hidden', 'file'].includes(e.type) && e.getClientRects().length && parseFloat(getComputedStyle(e).fontSize) < 15.9).map(e => (e.id || e.name || e.className || e.tagName) + ' ' + getComputedStyle(e).fontSize));
  const ruins = [], abre = async (a, extra = {}) => { await p.evaluate(([a, extra]) => { const el = document.createElement('button'); el.dataset.a = a; Object.assign(el.dataset, extra); document.body.appendChild(el); el.click(); el.remove(); }, [a, extra]); await p.waitForTimeout(350); ruins.push(...(await pequenos()).map(x => a + ': ' + x)); };
  await abre('saldoEdit'); await abre('novo'); await p.evaluate(() => { const b = document.querySelector('[data-a="lkMais"]'); if (b) b.click(); }); await p.waitForTimeout(250); ruins.push(...(await pequenos()).map(x => 'novo+data: ' + x));
  await abre('prevCat', {c:'Lazer', m:'2026-11'}); await abre('editLimites', {m:'2026-11'}); await abre('lkModo', {v:'chat'});
  ok(!ruins.length, `campos de texto com letra de 16 px ou mais${ruins.length ? ' → ' + [...new Set(ruins)].slice(0, 5).join('; ') : ''}`);
  // Lançar escrevendo: depois de várias mensagens, a caixa continua embaixo e visível
  for (const t of ['quanto posso gastar hoje?', 'onde estou gastando mais?', 'quanto falta pagar este mês?', 'quanto tenho guardado?']) { await p.evaluate(t => window.__T.enviarChat(t), t); await p.waitForTimeout(250); }
  const cx = await p.evaluate(() => { const f = document.querySelector('.sh-panel .quick.fixo'), pn = document.querySelector('.sh-panel'); if (!f || !pn) return null; const a = f.getBoundingClientRect(), z = pn.getBoundingClientRect(); return {ultimo:f === pn.querySelector('.sh-body, .sh-panel > *:last-child') || !f.nextElementSibling, dentro:a.top >= z.top - 1 && a.bottom <= z.bottom + 1, rola:pn.scrollHeight > pn.clientHeight}; });
  ok(cx && cx.ultimo && cx.dentro, `no Lançar, a caixa de escrever fica embaixo e visível mesmo com várias mensagens${cx && cx.rola ? ' (rolando)' : ''}`);
  ok(!erros.length, `celular: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 3j) Abrir rápido: com internet lenta, o app instalado abre com o que está guardado depois de 2 s (e a rede atualiza para a próxima vez)
async function swRapido() {
  const fs = require('fs'), path = require('path'), vm = require('vm'), src = fs.readFileSync(path.join(__dirname, '..', 'app', 'public', 'sw.js'), 'utf8');
  const ouv = {}, guardado = {url:'https://app/', v:'guardado'}, poe = [];
  const ctx = {self:{addEventListener:(t, f) => { ouv[t] = f; }, skipWaiting:async () => {}, clients:{claim:async () => {}}}, location:{origin:'https://app'}, URL, setTimeout, clearTimeout, Promise, Response:{error:() => ({v:'erro'})}, console,
    caches:{match:async k => { const u = typeof k === 'string' ? 'https://app/' + k.replace(/^\.\//, '') : k.url; return u === guardado.url || u === 'https://app/index.html' ? guardado : undefined; }, open:async () => ({put:async (k, r) => { poe.push(r.v); }, addAll:async () => {}}), keys:async () => [], delete:async () => true}};
  vm.createContext(ctx); vm.runInContext(src, ctx);
  const pede = (url, rede, modo = 'navigate') => new Promise(ok2 => { ctx.fetch = rede; const t0 = Date.now(); let fim = null; ouv.fetch({request:{url, method:'GET', mode:modo}, respondWith:pr => { fim = pr; }, waitUntil:() => {}}); fim.then(r => ok2({v:r && r.v, ms:Date.now() - t0})); });
  const resp = (v, ms, falha) => () => new Promise((res, rej) => setTimeout(() => falha ? rej(new Error('sem rede')) : res({ok:true, v, clone() { return this; }}), ms));
  let r = await pede('https://app/', resp('rede', 5000));
  ok(r.v === 'guardado' && r.ms >= 1900 && r.ms < 2600, `internet lenta: abre com o guardado em ~2 s (${r.v}, ${r.ms} ms)`);
  r = await pede('https://app/', resp('rede', 100));
  ok(r.v === 'rede' && r.ms < 600, `internet boa: abre a versão da rede (${r.v}, ${r.ms} ms)`);
  r = await pede('https://app/', resp('', 50, true));
  ok(r.v === 'guardado' && r.ms < 600, `sem internet: abre direto do guardado (${r.ms} ms)`);
  r = await pede('https://app/fonts/nova.woff2', resp('rede', 2600), 'no-cors');
  ok(r.v === 'rede' && r.ms >= 2500, `o que não está guardado espera a rede (${r.ms} ms)`);
  await new Promise(res => setTimeout(res, 3200));
  ok(poe.includes('rede'), 'a resposta da rede fica guardada para a próxima vez, mesmo quando chega depois');
}

// 3k) Começar do zero (quem compra o app): conta e vale, salário, vale e comida, contas fixas, o que já tem guardado, como guardar
// e quanto dá para gastar (o app calcula e divide por categoria, a pessoa muda); o menu só mostra o que a casa usa
async function comecarZero(b) {
  const {p, erros} = await abrir(b, '2026-11-22', 2500);
  await p.evaluate(async () => { const S = window.__T.S; for (const k of Object.keys(window.__store)) await S.db.doc(k).delete(); }); await p.waitForTimeout(500); await ir(p, '#inicio');
  ok(await p.evaluate(() => !!document.querySelector('#comecar [data-a="onb"]')), 'controle vazio: a tela Hoje mostra "Começar"');
  await p.click('#comecar [data-a="onb"]'); await p.waitForTimeout(300);
  const passo = async (vals, botao = 'button[type=submit]') => { for (const [n, v] of Object.entries(vals)) await p.fill(`#onb input[name="${n}"]`, v); await p.click(`#onb ${botao}`); await p.waitForTimeout(450); };
  const prox = async () => { await p.click('#onb [data-a="onbProx"]'); await p.waitForTimeout(500); };
  await passo({v:'1.500', va:'300'}); await passo({v:'4000', dia:'5'}); await passo({v:'600', dia:'1', cm:'1000'});
  // contas fixas: toca na sugestão e põe valor e dia; tira uma que entrou errada; a última entra pelo "Continuar", sem tocar em Adicionar
  await p.click('#onb [data-a="onbChip"][data-v="Aluguel"]'); await passo({v:'1200', dia:'10'});
  await p.click('#onb [data-a="onbChip"][data-v="Academia"]'); await passo({v:'99', dia:'5'});
  const ac = await p.evaluate(() => (window.__T.S.fixos.find(f => f.desc === 'Academia') || {}).id);
  await p.click(`#onb [data-a="onbTiraFixo"][data-id="${ac}"]`); await p.waitForTimeout(150); await p.click(`#onb [data-a="onbTiraFixo"][data-id="${ac}"]`); await p.waitForTimeout(500);
  for (const [n, v] of Object.entries({desc:'Internet', v:'100', dia:'15'})) await p.fill(`#onb input[name="${n}"]`, v);
  await prox();
  // já guardado: 5.000 que podem cobrir um mês apertado (caixinha) e 10.000 no Tesouro, para não mexer
  await passo({v:'5000', nome:'Poupança'});
  await p.fill('#onb input[name="v"]', '10000'); await p.fill('#onb input[name="nome"]', 'Tesouro'); await p.check('#onb input[name="uso"][value="inv"]'); await prox();
  // como guardar: um valor todo mês
  await p.check('#onb input[name="gm"][value="fixo"]'); await passo({v:'300'});
  const d = await p.evaluate(() => { const T = window.__T, S = T.S, cx = S.objs.find(o => /Sobras/.test(o.nome));
    return {saldo:S.cfg.saldo && S.cfg.saldo.v, va:S.cfg.saldoVA && S.cfg.saldoVA.v, sal:S.fixos.find(f => f.cat === 'Salário'), vale:S.fixos.find(f => f.meio === 'va'), orc:S.cfg.orc || {},
      contas:S.fixos.filter(f => f.tipo === 'despesa').map(f => `${f.desc}/${f.valor}/${f.dia}/${f.cat}`).sort(), cx:cx ? T.objGuardado(cx) : 0, hoje:T.saldoHoje(), inv:S.inv.map(i => `${i.nome}/${i.tipo}/${(i.movs || []).reduce((t, m) => t + m.v, 0)}`), guardar:S.cfg.guardar}; });
  ok(d.saldo === 1500 && d.va === 300 && d.sal && d.sal.valor === 4000 && d.sal.dia === 5 && d.vale && d.vale.valor === 600, `conta, vale, salário (dia 5) e vale por mês (${d.saldo}/${d.va}/${d.sal && d.sal.valor}/${d.vale && d.vale.valor})`);
  ok(d.orc.Mercado === 700 && d.orc['Restaurantes e lanches'] === 200 && d.orc.Delivery === 100, `a comida do mês (1.000 com o vale) vira o previsto de comida, dividido por porcentagem (${d.orc.Mercado}/${d.orc['Restaurantes e lanches']}/${d.orc.Delivery})`);
  ok(d.contas.join(' | ') === 'Aluguel/1200/10/Moradia | Internet/100/15/Contas da casa', `contas fixas no próprio Começar, com a categoria certa (${d.contas.join(' | ')})`);
  ok(d.cx === 5000 && d.hoje === 1500 && d.inv.join() === 'Tesouro/Tesouro Direto/10000', `o já guardado: 5.000 na caixinha (a conta continua ${d.hoje}) e 10.000 no Tesouro, fora das contas (${d.inv.join()})`);
  ok(d.guardar && d.guardar.modo === 'fixo' && d.guardar.v === 300, 'como guardar: um valor todo mês (300)');
  // a conta: entra 4.000 − contas 1.300 − comida da conta 400 (1.000 − vale 600) − guardar 300 = 2.000, dividido por categoria
  const lerCalc = () => p.evaluate(() => ({teto:(document.getElementById('tc-v') || {}).textContent || '', soma:(document.getElementById('tc-soma') || {}).textContent || '', div:Object.fromEntries([...document.querySelectorAll('#onb input[name="dv"]')].map(i => [i.dataset.c, +i.value.replace(/\./g, '').replace(',', '.')]))}));
  const num = t => +String(t).replace(/\D/g, '');
  let c = await lerCalc();
  ok(num(c.teto) === 2000 && c.div.Transporte === 600 && c.div.Lazer === 400 && c.div.Compras === 400 && c.div['Saúde'] === 200 && c.div['Cuidados pessoais'] === 200 && c.div.Outros === 200, `o app calcula 2.000 e divide por porcentagem (${Object.entries(c.div).map(([k, v]) => `${k} ${v}`).join(', ')})`);
  await p.check('#onb input[name="gm"][value="sobra"]'); await p.waitForTimeout(200); const c2 = await lerCalc();
  await p.check('#onb input[name="gm"][value="fixo"]'); await p.waitForTimeout(200); const c3 = await lerCalc();
  ok(num(c2.teto) === 2300 && Object.values(c2.div).reduce((t, v) => t + v, 0) === 2300 && num(c3.teto) === 2000 && c3.div.Transporte === 600, `guardar só o que sobrar: dá 2.300 e a divisão acompanha (${num(c2.teto)}; volta a ${num(c3.teto)})`);
  await p.fill('#onb input[name="dv"][data-c="Lazer"]', '300'); await p.waitForTimeout(200); c = await lerCalc();
  ok(/Soma: R\$\s*1\.900/.test(c.soma) && /sobram R\$\s*100/.test(c.soma), `mudar uma categoria mostra a soma e o que sobra (${c.soma})`);
  await p.click('#onb form[data-f="tetoCalc"] button[type=submit]'); await p.waitForTimeout(600);
  const r = await p.evaluate(() => { const T = window.__T, S = T.S, g = T.podeGastar(), pp = T.projPool('2026-12'); return {txt:document.querySelector('#onb').innerText, teto:S.cfg.tetoDia, pct:S.cfg.tetoPct || {}, pode:g && g.total, dez:Object.fromEntries(Object.entries(pp.proj).filter(([, v]) => v > 0.5).map(([k, v]) => [k, Math.round(v)]))}; });
  ok(r.teto === 1900 && r.pct.Lazer === 300 && r.dez.Transporte === 600 && r.dez.Lazer === 300 && r.dez.Compras === 400 && r.dez.Outros === 200, `o teto vira a soma (1.900) e a divisão vale nos meses à frente (dez: ${Object.entries(r.dez).map(([k, v]) => `${k} ${v}`).join(', ')})`);
  ok(Math.abs(r.pode - 1900) < 0.6 && /Pronto! Você pode gastar R\$\s*1\.900/.test(r.txt) && /mercado 80/.test(r.txt), `no fim mostra quanto pode gastar e o próximo passo (${(r.txt.match(/Pronto![^\n]*/) || [''])[0]})`);
  await p.evaluate(() => { document.querySelector('[data-a="closeSheet"], .sh-x') && document.querySelector('[data-a="closeSheet"], .sh-x').click(); }); await p.waitForTimeout(300); await ir(p, '#inicio');
  const hz = await p.evaluate(() => ({top:(document.querySelector('.topo') || {}).innerText || '', lista:window.__T.diaDiaBase().lista.map(x => `${x.c} ${Math.round(x.proj)}`)}));
  ok(/Pode gastar até[\s\S]*R\$\s*1\.900[\s\S]*Vale\s*comida/.test(hz.top) && hz.lista.includes('Transporte 600') && hz.lista.includes('Lazer 300'), `depois de responder, o topo mostra o pode gastar e o vale, e a lista já vem por categoria (${hz.lista.join(', ')})`);
  await p.click('#tabbar ~ * [data-a="menu"], header [data-a="menu"]').catch(() => p.evaluate(() => document.querySelector('[data-a="menu"]').click())); await p.waitForTimeout(350);
  const m = await p.evaluate(() => ({grade:[...document.querySelectorAll('.mgrid a, .mgrid button')].map(e => e.innerText.trim()), mais:[...document.querySelectorAll('.menu-mais a')].map(e => e.textContent.trim())}));
  ok(m.grade.some(t => /Guardado/.test(t)) && m.grade.some(t => /Lançamentos/.test(t)) && m.grade.some(t => /^Cartões de crédito$/.test(t)) && m.grade.some(t => /Relatórios do ano/.test(t)) && !m.grade.some(t => /Análise do mês/.test(t)) && !m.mais.length, `menu: todos os itens viram botões iguais, também os que eram "Mais" (${m.grade.join(', ')})`);
  await ir(p, '#contas'); ok(!(await p.evaluate(() => !!document.querySelector('[data-a="contasAba"][data-v="cartoes"]'))), 'sem cartão, Contas não mostra a aba Cartões');
  ok(!erros.length, `começar do zero: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
  // com a família (tem cartões e caixinhas), o menu mostra os dois
  const f = await abrir(b, '2026-11-22', 2500); await f.p.evaluate(() => document.querySelector('[data-a="menu"]').click()); await f.p.waitForTimeout(350);
  const g = await f.p.evaluate(() => [...document.querySelectorAll('.mgrid a')].map(e => e.innerText.trim()));
  ok(g.some(t => /Cartões/.test(t)) && g.some(t => /Guardado/.test(t)), `quem já usa cartão e caixinha vê os dois no menu (${g.join(', ')})`); await f.p.close();
}

// 3l) Auditoria (outra IA): teto de quem começou do zero não soma por cima da média; frase do item de plano; quem só vê
// não baixa backup; ajustes gravados por caminho (duas categorias ao mesmo tempo não se atropelam)
async function auditoria2(b) {
  const {p, erros} = await abrir(b, '2026-11-22', 2500);
  await p.evaluate(async () => { const S = window.__T.S; for (const k of Object.keys(window.__store)) await S.db.doc(k).delete(); }); await p.waitForTimeout(400); await ir(p, '#inicio');
  await p.click('#comecar [data-a="onb"]'); await p.waitForTimeout(300);
  const passo = async vals => { for (const [n, v] of Object.entries(vals)) await p.fill(`#onb input[name="${n}"]`, v); await p.click('#onb button[type=submit]'); await p.waitForTimeout(450); };
  await passo({v:'1500'}); await passo({v:'4000', dia:'5'}); await passo({v:'600', dia:'1'});
  await p.click('#onb [data-a="onbProx"]'); await p.waitForTimeout(400); await p.click('#onb [data-a="onbProx"]'); await p.waitForTimeout(400);
  await p.check('#onb input[name="gm"][value="sobra"]'); await p.click('#onb button[type=submit]'); await p.waitForTimeout(450);
  for (const [c, v] of [['Transporte', 270], ['Lazer', 180], ['Compras', 180], ['Saúde', 90], ['Cuidados pessoais', 90], ['Outros', 90]]) await p.fill(`#onb input[name="dv"][data-c="${c}"]`, String(v));
  await p.click('#onb form[data-f="tetoCalc"] button[type=submit]'); await p.waitForTimeout(500);
  const pg = () => p.evaluate(() => { const T = window.__T; T.render(); const g = T.podeGastar(), d = T.projPool('2026-12'); return {total:g.total, outros:(T.S.cfg.orc || {}).Outros, teto:T.S.cfg.tetoDia, dez:Object.values(d.proj).reduce((t, v) => t + v, 0), lista:T.diaDiaBase().lista.map(x => [x.c, Math.round(x.proj), x.teto])}; });
  let a = await pg();
  const tr0 = a.lista.find(x => x[0] === 'Transporte') || [], ou0 = a.lista.find(x => x[0] === 'Outros') || [];
  ok(a.teto === 900 && a.outros === undefined && Math.abs(a.total - 900) < 0.6 && tr0[1] === 270 && tr0[2] && ou0[1] === 90, `a divisão do Começar vira o teto do mês (900), dividido por categoria, sem gravar em nenhuma (pode gastar ${Math.round(a.total)}; Transporte ${tr0[1]}, Outros ${ou0[1]})`);
  // nasce a média (um mês de gastos): o teto é dividido pela média e o total continua 900
  await p.evaluate(async () => { const T = window.__T; for (const [c, v] of [['Transporte', 300], ['Lazer', 100]]) await T.criarLanc({tipo:'despesa', valor:v, desc:c, cat:c, data:'2026-10-15', meio:'pix', nparc:1}); }); await p.waitForTimeout(400);
  a = await pg(); const tr = a.lista.find(x => x[0] === 'Transporte') || [], lz = a.lista.find(x => x[0] === 'Lazer') || [];
  ok(Math.abs(a.total - 900) < 0.6 && Math.abs(a.dez - 900) < 0.6 && tr[1] === 675 && lz[1] === 225 && tr[2], `com média, o teto é dividido pela média e não soma por cima (pode gastar ${Math.round(a.total)}, dez ${Math.round(a.dez)}, Transporte ${tr[1]}, Lazer ${lz[1]})`);
  await p.evaluate(() => { location.hash = '#inicio'; window.__T.render(); }); await p.waitForTimeout(300);
  await p.evaluate(() => { const el = document.createElement('button'); el.dataset.a = 'porDiaDet'; document.body.appendChild(el); el.click(); el.remove(); }); await p.waitForTimeout(300);
  ok(/Teto do dia a dia: R\$\s*900 por mês/.test(await p.evaluate(() => document.body.innerText)) && await p.evaluate(() => !!document.querySelector('#tetoBox [data-a="tetoMedia"]')), 'Como calculei mostra o teto, com "Usar a média" ao lado');
  await p.click('#tetoBox [data-a="tetoMedia"]'); await p.waitForTimeout(400);
  a = await pg(); ok(!a.teto && Math.abs(a.total - 400) < 0.6, `"Usar a média" tira o teto: o pode gastar vira a média (${Math.round(a.total)})`);
  await p.close();
  // frase do item de plano: proporcional, como a conta
  const f = await abrir(b, '2026-11-22', 2500);
  const t = await f.p.evaluate(() => { const T = window.__T, o = T.S.objs.find(x => (x.itens || []).length > 1), it = o.itens[0];
    return T.resHTML({itens:[{tipo:'despesa', valor:(+it.prev || 0) + 500, desc:'Gasto do plano', cat:'Viagens', data:T.hoje(), meio:'pix', nparc:1, objId:o.id, objItem:it.id}], ids:[]}).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); });
  ok(/passou R\$\s*[\d.,]+ do teto\. O excesso sai dos outros itens .* proporcional ao que falta em cada um/.test(t) && !/igualmente/.test(t), 'a confirmação de item de plano diz a regra certa (proporcional)');
  // ajustes por caminho: mudar uma categoria manda só ela
  const d = await f.p.evaluate(async () => { const T = window.__T, S = T.S; window.__opsLog = [];
    const u1 = T.difCfg({Mercado:1600, Lazer:100}, {Mercado:1600, Lazer:300, Compras:50}, ['orc']), u2 = T.difCfg({a:1, b:2}, {a:1}, ['orc']), u3 = T.difCfg({'2026-12':{Lazer:1}}, {'2026-12':{Lazer:2}, '2027-01':{Lazer:0}}, ['orcMes']);
    await T.saveCfg({orc:{...(S.cfg.orc || {}), Lazer:321}}); return {u1, u2, u3, log:window.__opsLog, lazer:(S.cfg.orc || {}).Lazer, merc:(S.cfg.orc || {}).Mercado}; });
  ok(JSON.stringify(d.u1) === JSON.stringify([{p:['orc', 'Lazer'], v:300}, {p:['orc', 'Compras'], v:50}]) && JSON.stringify(d.u2) === JSON.stringify([{p:['orc', 'b'], del:true}]) && JSON.stringify(d.u3) === JSON.stringify([{p:['orcMes', '2026-12', 'Lazer'], v:2}, {p:['orcMes', '2027-01'], v:{Lazer:0}}]), 'a diferença de um ajuste vira mudanças por caminho (mudar, tirar, mês novo)');
  ok(d.log.length === 1 && JSON.stringify(d.log[0]) === JSON.stringify([{p:['orc', 'Lazer'], v:321}]) && d.lazer === 321 && d.merc > 0, `mudar o previsto de Lazer manda só "orc › Lazer" (${JSON.stringify(d.log)})`);
  ok(!erros.length && !f.erros.length, `auditoria: sem erro na página${[...erros, ...f.erros][0] ? ' → ' + [...erros, ...f.erros][0] : ''}`); await f.p.close();
  // quem só vê não baixa o backup
  const v = await b.newPage({viewport:{width:390, height:844}}); const ev = []; v.on('pageerror', e => ev.push(e.message));
  await v.clock.setFixedTime(new Date('2026-11-22T10:00:00')); await v.addInitScript(() => { window.__casa = {papel:() => 've', email:() => 'parceira@teste.com', dono:() => 'dono@teste.com', whats:() => null, casas:() => [], membros:() => [], papelDe:() => 've'}; });
  await v.goto(ARQ); await v.waitForTimeout(2500); await ir(v, '#ajustes');
  const r = await v.evaluate(async () => { const bt = [...document.querySelectorAll('[data-a="exportJSON"], [data-a="exportCSV"]')], vis = bt.filter(x => getComputedStyle(x).display !== 'none').length; let baixou = false; const S = window.__T.S;
    const el = document.createElement('button'); el.dataset.a = 'exportJSON'; document.body.appendChild(el); const t0 = document.querySelector('#toast') ? document.querySelector('#toast').innerText : ''; el.click(); el.remove(); await new Promise(r => setTimeout(r, 300));
    return {vis, toast:(document.querySelector('#toast') || {}).innerText || ''}; });
  ok(r.vis === 0 && /só para ver|só ver|só vê/i.test(r.toast), `quem só vê não baixa o backup nem os lançamentos (botões visíveis: ${r.vis}; ${r.toast.slice(0, 50)})`);
  ok(!ev.length, `só ver: sem erro na página${ev.length ? ' → ' + ev[0] : ''}`); await v.close();
}

// 3m) Hoje, Mês e Ano (reorganização pedida pelo dono): barra Hoje · Lançar · Mês · Ano; Mês em três blocos; Ano com o mês mais justo
// e o dinheiro a mais com destino; Lançar mostra o efeito antes de gravar; passou do pode gastar diz quanto cai o mês mais justo
async function telasNovas(b) {
  const {p, erros} = await abrir(b, '2026-11-22'); await ir(p, '#inicio');
  const barra = await p.evaluate(() => [...document.querySelectorAll('#tabbar a, #tabbar button')].map(e => e.getAttribute('aria-label') || e.innerText.trim().split('\n')[0]));
  ok(barra.join(' · ') === 'Hoje · Mês · Lançar um gasto · Ano · Ajuda', `barra de baixo: ${barra.join(' · ')}`);
  await p.evaluate(() => document.querySelector('[data-a="menu"]').click()); await p.waitForTimeout(300);
  ok(await p.evaluate(() => ![...document.querySelectorAll('.mgrid a')].some(a => a.getAttribute('href') === '#ajuda') && !!document.querySelector('#sheet a[href="#ajustes"]')), 'Ajuda fica só na barra de baixo (não repete no menu ☰); ajustes ficam no menu');
  await p.evaluate(() => { const x = document.querySelector('[data-a="closeSheet"], .sh-x'); if (x) x.click(); }); await p.waitForTimeout(200);
  // "manter este valor só neste mês": o estouro vira o previsto do mês, sem tirar das outras
  const a0 = await p.evaluate(() => { const T = window.__T; T.render(); return {total:T.podeGastar().total, lz:T.diaDiaBase().lista.find(x => x.c === 'Lazer')}; });
  await p.click('[data-a="projManter"][data-c="Lazer"]'); await p.waitForTimeout(500);
  const a1 = await p.evaluate(() => { const T = window.__T; T.render(); return {total:T.podeGastar().total, lz:T.diaDiaBase().lista.find(x => x.c === 'Lazer'), om:(T.S.cfg.orcMes || {})['2026-11']}; });
  ok(a0.lz.passou > 0.5 && a1.lz.passou < 0.5 && Math.abs(a1.om.Lazer - a0.lz.gasto) < 0.01 && Math.abs(a1.total - a0.total - a0.lz.passou) < 0.6, `"Manter R$ ${Math.round(a0.lz.gasto)} só em nov": Lazer fica no que gastou e as outras voltam (pode gastar ${Math.round(a0.total)} → ${Math.round(a1.total)})`);
  await p.evaluate(() => { const x = document.querySelector('[data-a="closeSheet"], .sh-x'); if (x) x.click(); }); await p.waitForTimeout(200);
  // Mês de janeiro: o bônus entra com destino, antes de parecer sobra
  await ir(p, '#contas'); for (let i = 0; i < 2; i++) { await p.click('[data-a="calMes"][data-d="1"]'); await p.waitForTimeout(250); }
  const jan = await p.evaluate(() => ({mais:(document.getElementById('aMais') || {}).innerText || '', leg:[...document.querySelectorAll('#aMais .legz>div>b, #aMais .legz summary>b')].map(e => +e.textContent.replace(/\D/g, '')), nao:!!document.getElementById('contaMes')}));
  const dj = await p.evaluate(() => window.__T.destinoExtras('2027-01', 9000, 1).reduce((t, d) => t + d.v, 0));
  ok(jan.nao && /Bônus anual[\s\S]*13 de jan[\s\S]*R\$\s*9\.000/.test(jan.mais) && Math.abs(dj - 9000) < 1 && Math.abs(jan.leg.reduce((t, x) => t + x, 0) - 9000) <= jan.leg.length, `Mês de jan/27: o bônus tem destino que soma o que entrou (${Math.round(dj)}; ${jan.mais.replace(/\s+/g, ' ').slice(0, 140)}…)`);
  // Ano: dinheiro a mais com destino, e "Guardar" só com o dinheiro na conta
  await ir(p, '#planos');
  const ano = await p.evaluate(() => { const T = window.__T; return {txt:(document.getElementById('aMaisAno') || {}).innerText || '', guardar:document.querySelectorAll('.plano [data-a="guardMov"]').length, planos:document.querySelectorAll('.plano').length, tem:T.S.objs.length}; });
  const din = await p.evaluate(() => { const s = window.__T.S, T = window.__T; return T.saldoHoje(); });
  ok(/Bônus anual[\s\S]*13 de jan[\s\S]*(precisa|Caixinha)/.test(ano.txt), `Ano › Dinheiro a mais: o bônus de janeiro já mostra o destino (${ano.txt.replace(/\s+/g, ' ').slice(0, 120)})`);
  await p.evaluate(() => { const S = window.__T.S; return S.db.doc('config/geral').set({...S.cfg, saldo:{...S.cfg.saldo, v:-5000}}); }); await p.waitForTimeout(300); await ir(p, '#contas'); await ir(p, '#planos');
  ok(await p.evaluate(() => document.querySelectorAll('.plano [data-a="guardMov"]').length === 0 && /vai guardar R\$\s*[\d.]+ quando o dinheiro cair/.test(document.querySelector('main').innerText)), 'sem dinheiro livre na conta, guardar é plano (texto), não botão');
  await p.evaluate(() => { const S = window.__T.S; return S.db.doc('config/geral').set({...S.cfg, saldo:{...S.cfg.saldo, v:2200}}); }); await p.waitForTimeout(300);
  // Lançar: o efeito aparece antes de gravar
  await ir(p, '#inicio'); await p.evaluate(() => document.querySelector('#tabbar [data-a="novo"]').click()); await p.waitForTimeout(300);
  await p.evaluate(() => { const b = document.querySelector('[data-a="lkModo"][data-v="teclado"]'); if (b) b.click(); }); await p.waitForTimeout(250);
  for (const k of ['5', '0', '0', '0']) { await p.click(`[data-a="lkTecla"][data-k="${k}"]`); await p.waitForTimeout(40); }
  await p.click('[data-a="lkCat"][data-c="Lazer"]').catch(() => {}); await p.waitForTimeout(200);
  const e1 = await p.evaluate(() => (document.getElementById('lk-ef') || {}).innerText || '');
  await p.evaluate(() => { const b = document.querySelector('[data-a="lkCat"][data-c="Mercado"]'); if (b) b.click(); }); await p.waitForTimeout(150);
  await p.evaluate(() => { const b = document.querySelector('[data-a="lkMeio"][data-v="pix"]'); if (b) b.click(); }); await p.waitForTimeout(150);
  const e2 = await p.evaluate(() => (document.getElementById('lk-ef') || {}).innerText || '');
  ok((/Pode gastar: R\$\s*[\d.]+ → R\$\s*[\d.]+/.test(e1) || !e1) && /Comida na conta: isso sai do salário, não do pode gastar/.test(e2), `Lançar mostra o efeito antes de gravar (${e1} | ${e2.slice(0, 60)})`);
  await p.evaluate(() => { const x = document.querySelector('[data-a="closeSheet"], .sh-x'); if (x) x.click(); }); await p.waitForTimeout(200);
  // passou do pode gastar: a confirmação diz quanto cai o mês mais justo
  const conf = await p.evaluate(async () => { const T = window.__T, g = T.podeGastar(); window.__AI = {acao:'lancar', itens:[{data:T.hoje(), meio:'pix', tipo:'despesa', valor:Math.round(g.total + 200), desc:'Show', cat:'Lazer'}]}; const r = await T.lancarTexto(`show ${Math.round(g.total + 200)} pix`); return {h:T.resHTML(r).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), livre:g.livre, total:g.total}; });
  const mm = conf.h.match(/o mês mais justo, cai de R\$\s*([\d.]+) para R\$\s*([\d.]+)/);
  ok(!!mm && Math.abs(+mm[1].replace(/\./g, '') - Math.round(conf.livre)) <= 1 && Math.abs(+mm[1].replace(/\./g, '') - +mm[2].replace(/\./g, '') - 200) <= 1, `passou do pode gastar: "o mês mais justo cai de… para…" (${mm ? mm[0] : conf.h.slice(0, 80)})`);
  ok(!erros.length, `telas novas: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 3n) O que ainda enganava (outra IA) + teto calculado + resumo do WhatsApp
async function auditoria3(b) {
  const {p, erros} = await abrir(b, '2026-11-22');
  // dinheiro a mais: o destino cabe no que entrou (férias pequenas perto de uma viagem grande)
  await p.evaluate(async () => { const S = window.__T.S; await S.db.doc('fixos/ferias-teste').set({ativo:true, inicio:'2026-12', fim:'2026-12', tipo:'receita', desc:'Férias', valor:2000, cat:'Férias', dia:5, meio:'pix'}); }); await p.waitForTimeout(400);
  const dz = await p.evaluate(() => { const T = window.__T, d = T.destinoExtras('2026-12', 2000, 1); return {soma:d.reduce((t, x) => t + x.v, 0), parcial:d.some(x => x.de > x.v + 0.5), n:d.length}; });
  ok(Math.abs(dz.soma - 2000) < 1 && dz.n >= 1, `o destino das férias soma o que entrou, nunca mais (${Math.round(dz.soma)} de 2.000${dz.parcial ? ', com parte de um destino maior' : ''})`);
  await ir(p, '#contas'); await p.click('[data-a="calMes"][data-d="1"]'); await p.waitForTimeout(300);
  const dez = await p.evaluate(() => (document.getElementById('aMais') || {}).innerText || '');
  ok(/Férias[\s\S]*R\$\s*2\.000[\s\S]*O que jan\/27 precisa/.test(dez) && !/não usar o cartão/.test(dez), `Mês de dez/26: o dinheiro a mais e para onde vai (${dez.replace(/\s+/g, ' ').slice(0, 150)}…)`);
  await p.click('[data-a="calMes"][data-d="-1"]'); await p.waitForTimeout(300);
  // Mês: não dá para cortar = o que falta pagar; o já pago fica recolhido; atalho para o mês seguinte
  const nao = await p.evaluate(() => { const c = document.getElementById('contaMes').textContent.replace(/\s+/g, ' '), j = document.getElementById('jaPago'); return {c, j:j ? j.textContent.replace(/\s+/g, ' ') : '', n:j ? j.querySelectorAll('.ri').length : 0, soma:!!j && Math.abs([...j.querySelectorAll('.ri .num')].reduce((t, e) => t + +e.textContent.replace(/\D/g, ''), 0) - +(/Já pago\s*R\$\s*([\d.]+)/.exec(j.textContent.replace(/\s+/g, ' ')) || [0, '0'])[1].replace(/\./g, '')) <= j.querySelectorAll('.ri').length}; });
  ok(/Contas que faltam/.test(nao.c) && /Já pago\s*R\$\s*[\d.]+/.test(nao.j) && nao.n > 0 && nao.soma, 'a conta do mês mostra o que falta pagar; o já pago fica à parte e soma as contas dele');
  await p.evaluate(() => { window.__T.S.contasAba = 'gastos'; window.__T.render(); }); await p.waitForTimeout(200);
  // Mês: dá para cortar = o que passou do previsto; cada linha com o previsto (a média só se existir)
  const cor = await p.evaluate(() => { const s = document.getElementById('cortar'); return {h:s.querySelector('.gdc').innerText, linhas:[...s.querySelectorAll('.ln .lt>small')].map(e => e.innerText)}; });
  ok(/R\$\s*[\d.]+\s*acima do previsto/.test(cor.h) && cor.linhas.length > 0 && cor.linhas.every(t => /previsto R\$\s*[\d.]+/.test(t)) && !cor.linhas.some(t => /média R\$\s*0\b/.test(t)), `Dá para cortar: o número é o que passou do previsto e nenhuma linha usa média zero (${cor.h.replace(/\s+/g, ' ')})`);
  // Ano: a frase do mês mais justo não aponta meses que já têm destino
  await ir(p, '#planos'); const fr = await p.evaluate(() => (document.getElementById('anoSegura') || {}).innerText || '');
  ok(!/ guarda(m)? o que /.test(fr) && /mês mais justo/.test(fr), 'Ano: a frase do mês mais justo não diz que outros meses o seguram');
  // Ajuda e menu: o desenho novo
  await ir(p, '#ajuda'); const aj = await p.evaluate(() => document.querySelector('main').textContent);
  ok(!/Comprometido|quadrinhos/.test(aj) && /Mês/.test(aj) && /Ano/.test(aj), 'a Ajuda explica Hoje, Mês e Ano (sem os quadrinhos velhos)');
  await ir(p, '#inicio'); await p.evaluate(() => document.querySelector('[data-a="menu"]').click()); await p.waitForTimeout(300);
  ok(!(await p.evaluate(() => /Análise do mês/.test(document.querySelector('#sheet').textContent) || [...document.querySelectorAll('#sidenav a')].some(a => a.getAttribute('href') === '#mes'))), 'a tela velha "Análise do mês" sai do menu');
  await p.evaluate(() => { const x = document.querySelector('[data-a="closeSheet"], .sh-x'); if (x) x.click(); }); await p.waitForTimeout(200);
  // teto calculado pelo que entra e sai
  const ct = await p.evaluate(() => window.__T.calcTeto());
  await p.evaluate(() => { const el = document.createElement('button'); el.dataset.a = 'tetoCalc'; document.body.appendChild(el); el.click(); el.remove(); }); await p.waitForTimeout(300);
  const v0 = await p.evaluate(() => (document.getElementById('tc-v') || {}).textContent || ''), dm = await p.evaluate(() => (document.getElementById('tc-div') || {}).textContent || '');
  ok(/Dividido pela média de cada categoria: /.test(dm) && !(await p.evaluate(() => !!document.querySelector('#sheet input[name="dv"]'))), `com média, a conta mostra a divisão pela média (${dm.slice(0, 90)}…)`);
  await p.fill('#tc-g', String(ct.g + 100)); await p.waitForTimeout(200); const v1 = await p.evaluate(() => (document.getElementById('tc-v') || {}).textContent || '');
  const num = t => +String(t).replace(/\D/g, '');
  ok(ct.entra > 0 && ct.fixas > 0 && num(v0) === ct.teto && num(v1) === Math.max(0, ct.teto - 100), `calcula o teto: entra ${Math.round(ct.entra)} − contas ${Math.round(ct.fixas)} − parcelas ${Math.round(ct.parc)} − comida ${Math.round(ct.com)} − planos ${Math.round(ct.planos)} − guardar ${Math.round(ct.g)} = ${ct.teto} (guardando 100 a mais: ${num(v1)})`);
  await p.click('#sheet form[data-f="tetoCalc"] button[type=submit]'); await p.waitForTimeout(400);
  ok(await p.evaluate(t => window.__T.S.cfg.tetoDia === t, Math.max(0, ct.teto - 100)), '"Usar como teto do mês" grava o valor calculado');
  ok(!erros.length, `o que enganava: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
  // quem começa do zero e não sabe quanto gastar: "Não sei ainda" e o convite para calcular depois das contas
  const z = await abrir(b, '2026-11-22', 2500);
  await z.p.evaluate(async () => { const S = window.__T.S; for (const k of Object.keys(window.__store)) await S.db.doc(k).delete(); }); await z.p.waitForTimeout(400); await ir(z.p, '#inicio');
  await z.p.click('#comecar [data-a="onb"]'); await z.p.waitForTimeout(300);
  const passo = async vals => { for (const [n, v] of Object.entries(vals)) await z.p.fill(`#onb input[name="${n}"]`, v); await z.p.click('#onb button[type=submit]'); await z.p.waitForTimeout(450); };
  await passo({v:'1500'}); await passo({v:'4000', dia:'5'}); await z.p.click('#onb [data-a="onbPular"]'); await z.p.waitForTimeout(300);
  await z.p.click('#onb [data-a="onbProx"]'); await z.p.waitForTimeout(400); await z.p.click('#onb [data-a="onbProx"]'); await z.p.waitForTimeout(400);
  await z.p.click('#onb button[type=submit]'); await z.p.waitForTimeout(450); await z.p.click('#onb [data-a="onbPular"]'); await z.p.waitForTimeout(500);
  const fim = await z.p.evaluate(() => ({txt:document.querySelector('#onb').innerText, calc:!!document.querySelector('#onb [data-a="onb"][data-p="7"]')}));
  await z.p.evaluate(() => { const x = document.querySelector('[data-a="closeSheet"], .sh-x'); if (x) x.click(); }); await z.p.waitForTimeout(300); await ir(z.p, '#inicio');
  ok(/Falta saber quanto dá para gastar por mês/.test(fim.txt) && fim.calc && await z.p.evaluate(() => !!document.querySelector('#tetoConvite [data-a="tetoCalc"]')), '"Agora não" na conta: o fim explica e a tela Hoje convida a calcular depois');
  ok(!z.erros.length, `começar sem saber o teto: sem erro na página${z.erros.length ? ' → ' + z.erros[0] : ''}`); await z.p.close();
  // resumo do dia para o WhatsApp: o app guarda; o lembrete começa por ele
  const w = await b.newPage({viewport:{width:390, height:844}}); const ew = []; w.on('pageerror', e => ew.push(e.message));
  await w.clock.setFixedTime(new Date('2026-11-22T10:00:00')); await w.addInitScript(() => { window.__casa = {papel:() => 'dono', email:() => 'dono@teste.com', dono:() => 'dono@teste.com', whats:() => ({numero:'5511912345678', temChave:true, ligado:true}), casas:() => []}; });
  await w.goto(ARQ); await w.waitForTimeout(2500); await w.clock.fastForward(7000); await w.waitForTimeout(600);
  const rw = await w.evaluate(() => { const T = window.__T; return {r:T.S.cfg.resumoWhats, pode:Math.round(T.podeGastar().total)}; });
  const { pathToFileURL } = require('url'), L = await import(pathToFileURL(require('path').join(__dirname, '..', 'app', 'functions', 'api', 'lembretes.js')).href);
  const txt = rw.r ? L.montar({lanc:[], fixos:[], cartoes:[], objetivos:[], config:{resumoWhats:rw.r}}, '2026-11-23') : '';
  ok(rw.r && rw.r.m === '2026-11' && rw.r.pode === rw.pode && /💰 Pode gastar até 30\/11: R\$\s*[\d.,]+ \(R\$\s*[\d.,]+ por dia\) · Vale: R\$/.test(txt || '') && (!rw.r.passou.length || /passou R\$/.test(txt)), `o lembrete do WhatsApp começa com o pode gastar e o vale do dia (${(txt || '').split('\n')[0]})`);
  ok(!ew.length, `resumo do WhatsApp: sem erro na página${ew.length ? ' → ' + ew[0] : ''}`); await w.close();
}

// 3o) Mês e Ano contam o mesmo dinheiro a mais: o 13º que já entrou não some do Ano, e o resto para a caixinha aparece nas duas
async function mesmoDinheiro(b) {
  const {p, erros} = await abrir(b, '2026-11-22');
  await p.evaluate(async () => { const T = window.__T;
    await T.criarLanc({tipo:'receita', valor:3000, desc:'13º salário', cat:'13º / Férias', data:'2026-11-20', meio:'pix', nparc:1});
    await T.S.db.doc('fixos/ferias-nov').set({ativo:true, inicio:'2026-11', fim:'2026-11', tipo:'receita', desc:'Férias', valor:2000, cat:'13º / Férias', dia:28, meio:'pix'}); });
  await p.waitForTimeout(400);
  await ir(p, '#contas');
  const mes = await p.evaluate(() => ((document.getElementById('aMais') || {}).innerText || '').replace(/\s+/g, ' '));
  await ir(p, '#planos');
  const ano = await p.evaluate(() => { const r = [...document.querySelectorAll('#aMaisAno section')].find(x => /nov\/26/.test(x.innerText)); return r ? r.innerText.replace(/\s+/g, ' ') : ''; });
  ok(/20 · 13º salário \(já entrou\) \+? ?R\$\s*3\.000 28 · Férias \+ ?R\$\s*2\.000 Entra a mais R\$\s*5\.000/.test(mes), `Mês: entrou e vai entrar no mesmo bloco, cada um com o seu dia (${mes.slice(0, 150)}…)`);
  ok(ano.length > 60 && mes.includes(ano), `Ano conta o mesmo dinheiro e o mesmo destino do Mês (${ano.slice(0, 150) || 'nov sem linha no Ano'})`);
  // o dinheiro que cai no dia 27 não vai para a viagem que saiu antes (dia 25): ela já está no que o mês anterior deixou (nada conta duas vezes)
  const dobra = await p.evaluate(async () => { const T = window.__T;
    await T.S.db.doc('fixos/quitacao-fev').set({ativo:true, inicio:'2027-02', fim:'2027-02', tipo:'receita', desc:'Quitação', valor:1500, cat:'13º / Férias', dia:27, meio:'pix'});
    await new Promise(r => setTimeout(r, 300));
    const v = T.linhaMes('2027-02').G.find(g => g.kind === 'objDia' && g.o && /Viagem/.test(g.o.nome)), velho = T.destinoExtras('2027-02', 1500, 1), novo = T.destinoMes('2027-02');
    return {dia:v ? v.dia : null, velho:velho.map(d => d.t.replace(/<[^>]+>/g, '')), novo:novo.map(d => d.t.replace(/<[^>]+>/g, '')), soma:novo.reduce((t, d) => t + d.v, 0)}; });
  const antes = d => (d.match(/no dia (\d+)/) || [])[1];
  ok(dobra.dia != null && dobra.dia < 27 && dobra.velho.some(t => /Viagem de verão (no dia|de \d+ a \d+)/.test(t)) && !dobra.novo.some(t => /Viagem de verão/.test(t) || (/^guardar|^[A-Z]/.test(t) && +antes(t) < 27)) && Math.abs(dobra.soma - 1500) < 1,
    `dinheiro que cai no dia 27 não paga de novo a viagem do dia ${dobra.dia} (${dobra.novo.join(' | ').slice(0, 120)})`);
  ok(!erros.length, `mesmo dinheiro: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 3p) Controle da viagem: o que saiu, o que ainda pode (no total e por item), o que entrou fora do plano, o que ficou a menos,
// o gasto sem item; e o calendário espalhando o que falta pelos dias de cada item, em vez de tudo num dia só
async function viagemControle(b) {
  const {p, erros} = await abrir(b, '2026-11-22');
  // o "quando" de cada item vira dia no calendário
  const q = await p.evaluate(() => { const T = window.__T, per = ['2026-11-29', '2027-01-04'], f = quando => { const r = T.datasQuando(quando, '2026-12', per); return r.datas.map(z => z.d.slice(5)).join(' '); };
    const n = quando => T.datasQuando(quando, '2026-12', per).datas.length, sab = T.datasQuando('sábados', '2026-12', per).datas.map(z => z.d);
    const gas = T.diasViagem({nome:'Férias (29/11 a 04/01)', alvo:'2026-12', itens:[{id:'g', cat:'Gasolina até 25/12', quando:'~R$ 400 por semana'}]}).itens.g.datas.map(z => z.d);
    return {d:f('06/12'), sab4:f('sábados 06, 13, 20 e 27/12'), bf:f('27 ou 28/11 (Black Friday)'), dia:n('R$ 25/dia até 20/12 · R$ 45/dia de 21 a 25/12'), fim:f('26/12 a 03/01'), sem:n('só se precisar'), ceia:f('23/12 (Natal R$ 500) e 30/12 (Ano Novo R$ 500)'),
      sabados:sab.length >= 5 && sab.every(d => new Date(d + 'T12:00').getDay() === 6) && sab[0] >= '2026-11-29' && sab[sab.length - 1] <= '2027-01-04', gas:`${gas[0]}..${gas[gas.length - 1]} ${gas.length}`,
      per:T.periodoViagem({nome:'Férias (29/11 a 04/01)', alvo:'2026-12'}).join('..') + ' ' + T.periodoViagem({nome:'Praia (05/02 a 15/02)', alvo:'2027-02'}).join('..')}; });
  ok(q.d === '12-06' && q.sab4 === '12-06 12-13 12-20 12-27' && q.bf === '11-27 11-28' && q.dia === 27 && q.fim === '12-26 12-27 12-28 12-29 12-30 12-31 01-01 01-02 01-03' && q.sem === 37 && q.ceia === '12-23 12-30'
    && q.sabados && q.gas === '2026-11-29..2026-12-25 27' && q.per === '2026-11-29..2027-01-04 2027-02-05..2027-02-15',
    `o "quando" do item vira dia, em qualquer mês ("sábados" vira os sábados da viagem; "Gasolina até 25/12" vale pelo nome): ${JSON.stringify(q)}`);
  // calendário: a viagem de fev/27 sai no dia de cada item (e o resto espalhado por semana), somando o mesmo total
  const cal = await p.evaluate(async () => { const T = window.__T, S = T.S, o = S.objs.find(x => x.id === 'obj-viagem'), antes = T.itensMes('2027-02').G.filter(x => x.kind === 'objDia');
    await S.db.doc('objetivos/obj-viagem').set({...o, nome:'Viagem de verão (05/02 a 15/02)', itens:[{...o.itens[0], quando:'06/02'}, {...o.itens[1], quando:'todo dia'}]}); await new Promise(r => setTimeout(r, 400));
    const g = T.itensMes('2027-02').G.filter(x => x.kind === 'objDia'), o2 = S.objs.find(x => x.id === 'obj-viagem');
    return {antes:antes.length, totA:antes.reduce((t, x) => t + x.valor, 0), dias:g.map(x => `${x.dia}:${Math.round(x.valor)}`).join(' '), tot:g.reduce((t, x) => t + x.valor, 0), falta:T.objFalta(o2)}; });
  ok(cal.antes >= 1 && /\b6:\d+/.test(cal.dias) && /\b5:\d+/.test(cal.dias) && /\b12:\d+/.test(cal.dias) && Math.abs(cal.tot - cal.totA) < 1 && Math.abs(cal.tot - cal.falta) < 1,
    `o calendário espalha a viagem pelos dias (hospedagem no dia 6, o resto por semana: ${cal.dias}; soma ${Math.round(cal.tot)} = o que falta ${Math.round(cal.falta)})`);
  await ir(p, '#planos');
  ok(/Sai de 5 de fev a 12 de fev da conta: R\$\s*2\.700/.test(await p.evaluate(() => document.querySelector('main').innerText)), 'Ano: a viagem diz de que dia a que dia o dinheiro sai');
  // gastos e o que entrou: com item, sem item, reembolso (fora do plano) e "Terminei este item" gastando menos
  await p.evaluate(async () => { const T = window.__T, d = T.hoje();
    await T.criarLanc({tipo:'despesa', valor:1000, desc:'Pousada', cat:'Viagens', data:d, meio:'pix', nparc:1, objId:'obj-viagem', objItem:'v1'});
    await T.criarLanc({tipo:'despesa', valor:200, desc:'Lanche', cat:'Viagens', data:d, meio:'pix', nparc:1, objId:'obj-viagem'});
    await T.criarLanc({tipo:'receita', valor:350, desc:'Reembolso do passeio', cat:'Reembolso', data:d, meio:'pix', nparc:1, objId:'obj-viagem'});
    await T.criarLanc({tipo:'despesa', valor:600, desc:'Passeio de barco', cat:'Viagens', data:d, meio:'pix', nparc:1, objId:'obj-viagem', objItem:'v2'}); });
  await p.waitForTimeout(400);
  await p.evaluate(() => { const b = document.createElement('button'); b.dataset.a = 'objGuia'; b.dataset.id = 'obj-viagem'; document.body.appendChild(b); b.click(); b.remove(); }); await p.waitForTimeout(300);
  await p.click('#sheet .gi-toca[data-i="v2"]'); await p.waitForTimeout(300); await p.click('#sheet [data-a="fecharItem"][data-i="v2"]'); await p.waitForTimeout(700);
  const v = await p.evaluate(() => { const T = window.__T, o = T.S.objs.find(x => x.id === 'obj-viagem'), R = T.objResumo(o), TT = R.TT;
    return {prev:R.prev, saiu:R.saiu, entrou:R.entrou, pode:R.pode, h:Math.round(TT.v1.teto - TT.v1.gasto), p2:TT.v2.sobrou, menos:R.menos.length, sem:R.semItem.length, falta:T.objFalta(o), extra:T.extrasMes('2026-11').map(x => x.desc).join(),
      painel:(document.querySelector('#sheet .sh-body') || {}).innerText || '', item:(document.querySelector('#sheet .gi-toca[data-i="v1"]') || {innerText:''}).innerText.replace(/\s+/g, ' ')}; });
  ok(v.prev === 2700 && v.saiu === 1800 && v.entrou === 350 && v.pode === 1250 && v.h === 1250 && v.p2 === 300 && Math.abs(v.falta - 1250) < 0.6,
    `viagem: planejado 2.700, já saiu 1.800, entrou 350 fora do plano, ainda pode ${v.pode} (hospedagem ${v.h}: recebeu a sobra do passeio, o reembolso e pagou o lanche sem item); falta ${Math.round(v.falta)}`);
  const pn = v.painel.replace(/\s+/g, ' ');
  ok(/Planejado R\$\s*2\.700/.test(pn) && /Já saiu −? ?R\$\s*1\.800/.test(pn) && /Ainda pode R\$\s*1\.250/.test(pn) && /Entrou fora do plano \(Reembolso do passeio\)[^+]*\+ R\$\s*350/.test(pn) && /Ficou a menos \(Passeios\)[\s\S]*R\$\s*300/.test(pn) && /sem item \(Lanche\)[\s\S]*R\$\s*200/.test(pn) && /R\$\s*1\.250 ainda pode/.test(v.item),
    `o Guia mostra o painel da viagem (${pn.slice(0, 150)}…)`);
  ok(!/Reembolso/.test(v.extra), 'o reembolso da viagem fica na viagem: não vira "dinheiro a mais" da casa');
  // escrever: reembolso que cita a viagem fica ligado a ela; "recebi as férias" (o pagamento) não vira dinheiro da viagem "Férias…"
  const t = await p.evaluate(async () => { const T = window.__T, S = T.S, d = T.hoje();
    await S.db.doc('objetivos/obj-ferias').set({nome:'Férias na praia', tipo:'viagem', alvo:'2027-01', itens:[{id:'f1', cat:'Hotel', prev:1000}], passos:[], movs:[], status:'ativo'}); await new Promise(r => setTimeout(r, 300));
    window.__AI = {acao:'lancar', itens:[{tipo:'receita', valor:120, desc:'Reembolso do hotel', cat:'Reembolso', data:d, meio:'pix'}]}; await T.lancarTexto('reembolso do hotel 120 férias na praia');
    window.__AI = {acao:'lancar', itens:[{tipo:'receita', valor:2000, desc:'Férias', cat:'13º / Férias', data:d, meio:'pix'}]}; await T.lancarTexto('recebi as férias 2000');
    await new Promise(r => setTimeout(r, 300));
    const r1 = S.lanc.find(l => l.desc === 'Reembolso do hotel'), r2 = S.lanc.find(l => l.desc === 'Férias' && l.tipo === 'receita'); return {reemb:r1 && r1.objId, ferias:r2 ? (r2.objId || 'sem plano') : 'não lançou'}; });
  ok(t.reemb === 'obj-ferias' && t.ferias === 'sem plano', `reembolso escrito fica na viagem; "recebi as férias" não (${JSON.stringify(t)})`);
  // data fora do mês da viagem cai no mês dela: o passeio marcado para 20/01 sai em janeiro, não em fevereiro
  const mes = await p.evaluate(async () => { const T = window.__T, S = T.S, o = S.objs.find(x => x.id === 'obj-viagem');
    await S.db.doc('objetivos/obj-viagem').set({...o, itens:o.itens.map(it => it.id === 'v1' ? {...it, fechado:false, quando:'20/01'} : it)}); await new Promise(r => setTimeout(r, 400));
    const o2 = S.objs.find(x => x.id === 'obj-viagem'), jan = T.itensMes('2027-01').G.filter(x => x.kind === 'objDia' && x.o === o2), fev = T.itensMes('2027-02').G.filter(x => x.kind === 'objDia' && x.o === o2);
    return {jan:jan.map(x => `${x.dia}:${Math.round(x.valor)}`).join(' '), fev:Math.round(fev.reduce((t, x) => t + x.valor, 0)), falta:Math.round(T.objFalta(o2)), tot:Math.round([...jan, ...fev].reduce((t, x) => t + x.valor, 0))}; });
  ok(/^20:\d+$/.test(mes.jan) && mes.tot === mes.falta, `a hospedagem marcada para 20/01 sai em janeiro (${mes.jan}); fevereiro fica com ${mes.fev}; soma ${mes.tot} = falta ${mes.falta}`);
  // cartão é uma fonte à parte: o que passa no cartão não come o que ainda pode no Pix
  const cc = await p.evaluate(async () => { const T = window.__T, S = T.S, o = S.objs.find(x => x.id === 'obj-viagem'), TT0 = T.objTetos(o), h0 = TT0.v1.teto;
    await S.db.doc('objetivos/obj-viagem').set({...o, itens:[...o.itens, {id:'v3', cat:'Aluguel do carro', prev:500, meio:'cc:azul'}]}); await new Promise(r => setTimeout(r, 300));
    await T.criarLanc({tipo:'despesa', valor:700, desc:'Locadora', cat:'Viagens', data:T.hoje(), meio:'credito', cartaoId:'azul', nparc:1, objId:'obj-viagem', objItem:'v3'}); await new Promise(r => setTimeout(r, 400));
    const o2 = S.objs.find(x => x.id === 'obj-viagem'), TT = T.objTetos(o2), R = T.objResumo(o2);
    return {h0:Math.round(h0), h:Math.round(TT.v1.teto), carro:TT.v3.estourou, naoCoube:R.naoCoube, fontes:Object.keys(R.porFonte).join(', ')}; });
  ok(cc.h === cc.h0 && cc.carro === 200 && cc.naoCoube === 200, `o cartão que passou não come a conta: hospedagem continua ${cc.h} (era ${cc.h0}); o carro passou ${cc.carro} e não coube (${cc.naoCoube})`);
  // "Voltei": o que ainda podia não sai mais (some do calendário); Reabrir desfaz
  const vt = await p.evaluate(async () => { const T = window.__T, S = T.S, b = document.createElement('button'); b.dataset.a = 'voltei'; b.dataset.id = 'obj-viagem'; document.body.appendChild(b); b.click(); b.click(); b.remove();
    await new Promise(r => setTimeout(r, 600)); const o = S.objs.find(x => x.id === 'obj-viagem'), R = T.objResumo(o), cal = ['2027-01', '2027-02'].flatMap(m => T.itensMes(m).G.filter(x => x.kind === 'objDia' && x.o === o));
    return {voltou:!!o.voltou, abertos:o.itens.filter(it => !it.fechado).length, pode:R.pode, falta:T.objFalta(o), cal:cal.length, painel:(document.querySelector('#sheet .vg') || {}).innerText || ''}; });
  ok(vt.voltou && vt.abertos === 0 && vt.pode === 0 && vt.falta === 0 && vt.cal === 0 && /Sobrou/.test(vt.painel) && /Reabrir a viagem/.test(vt.painel), `"Voltei" termina a viagem: ainda pode 0, nada no calendário (${vt.painel.replace(/\s+/g, ' ').slice(0, 90)}…)`);
  await p.click('#sheet [data-a="reabrirViagem"]'); await p.waitForTimeout(600);
  ok(await p.evaluate(() => { const o = window.__T.S.objs.find(x => x.id === 'obj-viagem'); return !o.voltou && o.itens.filter(it => !it.fechado).length === 2 && o.itens.find(it => it.id === 'v2').fechado; }), 'Reabrir desfaz o "Voltei" (o passeio, terminado antes, continua terminado)');
  await p.evaluate(() => { const x = document.querySelector('[data-a="closeSheet"]'); if (x) x.click(); });
  // viagem valendo hoje: a linha na tela Hoje e no lembrete das 8h
  await p.evaluate(async () => { await window.__T.S.db.doc('objetivos/obj-agora').set({nome:'Praia (20/11 a 30/11)', tipo:'viagem', alvo:'2026-11', status:'ativo', passos:[], movs:[], itens:[{id:'a1', cat:'Almoço', prev:300, quando:'todo dia'}, {id:'a2', cat:'Passeio de barco', prev:200, quando:'25/11'}, {id:'a3', cat:'Gasolina', prev:150, meio:'cc:azul', quando:'todo dia'}]}); });
  await p.waitForTimeout(400); await ir(p, '#contas'); await ir(p, '#inicio');
  const hz = await p.evaluate(() => (document.getElementById('viagemHoje') || {}).innerText || '');
  ok(/Praia[\s\S]*Sobra do plano\s*R\$\s*650[\s\S]*Hoje: Almoço R\$\s*300 · Gasolina R\$\s*150 \(cartão\)/.test(hz), `Hoje mostra a viagem que está valendo: ainda pode e os itens de hoje (${hz.replace(/\s+/g, ' ').slice(0, 110)})`);
  const { pathToFileURL } = require('url'), L = await import(pathToFileURL(require('path').join(__dirname, '..', 'app', 'functions', 'api', 'lembretes.js')).href);
  const rw = await p.evaluate(() => window.__T.resumoWhats()), txt = L.montar({lanc:[], fixos:[], cartoes:[], objetivos:[], config:{resumoWhats:rw}}, '2026-11-22') || '', txt25 = L.montar({lanc:[], fixos:[], cartoes:[], objetivos:[], config:{resumoWhats:rw}}, '2026-11-25') || '';
  ok(/✈️ Praia: ainda pode R\$\s*650,00 · hoje: Almoço R\$\s*300,00, Gasolina R\$\s*150,00 \(cartão\)/.test(txt) && /✈️ Praia[^\n]*hoje: [^\n]*Passeio de barco R\$\s*200,00/.test(txt25), `o lembrete das 8h traz a mesma linha da viagem (${(txt.split('\n').find(l => /✈️/.test(l)) || 'sem linha').slice(0, 120)})`);
  ok(!erros.length, `viagem: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 3p-2) Viagem andando: linha aberta segue prevista pela média, mesmo que tenha passado; encerrada não; reabrir pergunta o valor com a média ao lado
async function viagemPrevisao(b) {
  const {p, erros} = await abrir(b, '2026-11-22'), esp = ms => p.waitForTimeout(ms);
  await p.evaluate(async () => { const T = window.__T, L = (valor, data, objItem, meio = 'pix') => T.criarLanc({tipo:'despesa', valor, desc:'Gasto ' + objItem, cat:'Viagens', data, meio, nparc:1, objId:'ob-pv', objItem});
    await T.S.db.doc('objetivos/ob-pv').set({nome:'Sertão (12/11 a 01/12)', tipo:'viagem', alvo:'2026-11', status:'ativo', passos:[], movs:[], itens:[
      {id:'alm', cat:'Almoço e janta', prev:500, meio:'va', quando:'todo dia'}, {id:'cafe', cat:'Café da manhã', prev:400, meio:'va', quando:'todo dia'}, {id:'ceia', cat:'Ceia', prev:300, meio:'va', quando:'30/11'},
      {id:'roupa', cat:'Roupas', prev:200, quando:'14/11'}, {id:'praia', cat:'Praia', prev:300, quando:'domingos 15 e 29/11'}, {id:'pres', cat:'Presentes', prev:100, quando:'quando der'}, {id:'pass', cat:'Passagem', prev:600, quando:'10/11', fechado:true}]});
    await L(500, '2026-11-13', 'alm', 'va'); await L(400, '2026-11-20', 'alm', 'va'); await L(50, '2026-11-22', 'alm', 'va'); await L(100, '2026-11-15', 'cafe', 'va'); await L(300, '2026-11-14', 'roupa'); await L(180, '2026-11-15', 'praia'); await L(500, '2026-11-10', 'pass'); });
  await esp(500);
  const ler = () => p.evaluate(() => { const T = window.__T, o = T.S.objs.find(x => x.id === 'ob-pv'), P = T.prevItens(o), v = {}; Object.keys(P).forEach(k => v[k] = Math.round(P[k].v)); const G = ['2026-11', '2026-12'].flatMap(m => T.projMes(m).linhas.filter(l => /Sertão/.test(l.cat)));
    return {v, soma:Object.values(P).reduce((a, x) => a + x.v, 0), resta:T.objRestante(o), pode:T.objResumo(o).pode, proj:G.reduce((a, l) => a + l.v, 0), vale:T.valeViagem(o).segs.reduce((a, s) => a + s.precisa, 0), fim:T.fluxo()[1].livre}; });
  const a = await ler();
  // 10 dias antes de hoje: almoço 900 ÷ 10 = 90 por dia × 10 dias (hoje até 01/12), menos os 50 de hoje = 850; café 10 × 10 = 100; roupas 30 × 10 = 300
  ok(a.v.alm === 850 && a.v.cafe === 100 && a.v.roupa === 300, `linha aberta segue prevista pela média, mesmo tendo passado do planejado (almoço ${a.v.alm}, café ${a.v.cafe}, roupas ${a.v.roupa})`);
  ok(a.v.praia === 180 && a.v.ceia === 300 && a.v.pres === 100, `com datas certas, a média é por vez (praia ${a.v.praia}); sem gasto ainda, vale o planejado dela, sem cobrir as outras (ceia ${a.v.ceia}, presentes ${a.v.pres})`);
  ok(a.v.pass === 0, 'linha encerrada não prevê nada');
  ok([a.resta, a.pode, a.proj].every(x => Math.abs(x - a.soma) < 0.6) && Math.abs(a.vale - 1250) < 0.6, `a mesma previsão no Guia, na projeção e no vale (${Math.round(a.soma)} = ${Math.round(a.proj)}; do vale ${Math.round(a.vale)})`);
  await ir(p, '#contas'); await ir(p, '#inicio');
  const hz = (await p.evaluate(() => document.getElementById('viagemHoje').innerText)).replace(/\s+/g, ' ');
  ok(/Plano R\$\s*2\.400 Já saiu − R\$\s*2\.030 Ainda previsto 6 − R\$\s*1\.830 Vai passar do plano − R\$\s*1\.460/.test(hz) && /1 linha já passou da data/.test(hz), `Hoje: plano − já saiu − ainda previsto, em linhas que somam (${hz.slice(0, 130)})`);
  const guia = () => p.evaluate(() => { const b = document.createElement('button'); b.dataset.a = 'objGuia'; b.dataset.id = 'ob-pv'; document.body.appendChild(b); b.click(); b.remove(); });
  await p.evaluate(() => { const b = document.createElement('button'); b.dataset.a = 'itemLancs'; b.dataset.o = 'ob-pv'; const o = window.__T.S.objs.find(x => x.id === 'ob-pv'), PV = window.__T.prevItens(o); b.dataset.i = o.itens.find(i => PV[i.id].modo === 'media' && Math.round(PV[i.id].media) === 90).id; document.body.appendChild(b); b.click(); b.remove(); }); await esp(300);
  ok(/média de R\$\s*90 por dia, até 1 de dez/.test((await p.evaluate(() => document.querySelector('#sheet').innerText)).replace(/\u00a0/g, ' ')), 'a linha do Guia diz de onde vem o número');
  await guia(); await esp(300);
  // descer no Guia: nem a sincronização nem encerrar uma linha levam de volta ao começo
  const pos = () => p.evaluate(() => { const x = document.querySelector('#sheet .sh-panel'), d = x.querySelector('details'); return {t:Math.round(x.scrollTop), max:x.scrollHeight - x.clientHeight, aberta:!!(d && d.open)}; });
  await p.evaluate(() => { const x = document.querySelector('#sheet .sh-panel'); x.querySelector('details').open = true; x.scrollTop = 420; }); const p0 = await pos();
  await p.evaluate(() => { document.querySelector('#sheet .gi').dataset.marca = '1'; window.__T.render(); }); await esp(400);
  const igual = await p.evaluate(() => !!document.querySelector('#sheet .gi[data-marca]')), p1 = await pos();
  await p.evaluate(() => window.__T.criarLanc({tipo:'despesa', valor:1, desc:'Bala', cat:'Viagens', data:'2026-11-22', meio:'pix', nparc:1, objId:'ob-pv', objItem:'pres'})); await esp(500); const p2 = await pos();
  await p.evaluate(async () => { const T = window.__T, l = T.S.lanc.find(x => x.desc === 'Bala'); await T.S.db.doc('lanc/' + l.id).delete(); }); await esp(400);
  ok(p0.t === 420 && igual && p1.t === 420 && p2.t === 420 && p2.aberta, `o Guia aberto não pula para o começo quando o app sincroniza (${p0.t} → ${p1.t} → ${p2.t})`);
  await p.evaluate(() => document.querySelector('#vgAcabou [data-a="fecharItem"][data-i="roupa"]').click()); await esp(900); const p3 = await pos();
  ok(p3.t === Math.min(420, p3.max) && p3.t > 200, `encerrar uma linha deixa o Guia onde estava (${p3.t})`);
  const f = await ler();
  ok(f.v.roupa === 0 && Math.abs(f.fim - a.fim - 300) < 1, `encerrar uma linha que passou do planejado tira só ela da previsão (fim do mês seguinte ${Math.round(a.fim)} → ${Math.round(f.fim)})`);
  // reabrir: pergunta o valor, com a média ao lado
  await p.click('#sheet .gi-toca[data-i="roupa"]'); await esp(300); await p.click('#sheet [data-a="fecharItem"][data-i="roupa"]'); await esp(300);
  const sh = (await p.evaluate(() => document.querySelector('#sheet').innerText)).replace(/\s+/g, ' ');
  ok(/Reabrir: Roupas/.test(sh) && /Pela média \(R\$\s*30 por dia\) \+ R\$\s*300/.test(sh) && /Usar a média \(R\$\s*300\)/.test(sh) && (await ler()).v.roupa === 0, 'reabrir pergunta quanto vai gastar e mostra a média (nada muda antes de salvar)');
  await p.selectOption('#sheet [name="q"]', 'total'); await p.fill('#sheet [name="v"]', '380'); await p.click('#sheet button[type="submit"]'); await esp(700);
  ok((await pos()).t > 200, 'depois de salvar a previsão, volta ao mesmo lugar do Guia');
  ok((await ler()).v.roupa === 80, 'valor no total (380, com 300 já gastos): ainda previsto 80');
  await p.evaluate(() => window.__T.criarLanc({tipo:'despesa', valor:30, desc:'Meia', cat:'Viagens', data:'2026-11-22', meio:'pix', nparc:1, objId:'ob-pv', objItem:'roupa'})); await esp(400);
  ok((await ler()).v.roupa === 50, 'o que sai depois desconta do valor que a pessoa pôs');
  // editar o plano não reabre a linha encerrada nem perde o valor posto
  await p.evaluate(() => { const b = document.createElement('button'); b.dataset.a = 'editObj'; b.dataset.id = 'ob-pv'; document.body.appendChild(b); b.click(); b.remove(); }); await esp(300);
  await p.click('#sheet form[data-f="obj"] button[type="submit"]'); await esp(600);
  const e = await ler(); ok(e.v.pass === 0 && e.v.roupa === 50, `editar o plano mantém as linhas encerradas e os valores postos (${e.v.pass}, ${e.v.roupa})`);
  await guia(); await esp(300); await p.click('#sheet .gi-toca[data-i="roupa"]'); await esp(300); await p.click('#sheet [data-a="projItem"][data-i="roupa"]'); await esp(300); await p.click('#sheet [data-a="projItemMedia"]'); await esp(700);
  ok((await ler()).v.roupa === 270, 'Usar a média volta para a média (30 por dia, menos os 30 de hoje)');
  ok(!erros.length, `previsão da viagem: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 3q) Viagem: o Mês mostra o que sai da conta (vale e fatura ao lado); a linha do Hoje aparece uma semana antes; Ajuda e "Ver resultado"
async function viagemAvisos(b) {
  const {p, erros} = await abrir(b, '2026-11-22');
  await p.evaluate(async () => { const S = window.__T.S, o = S.objs.find(x => x.id === 'obj-viagem');
    await S.db.doc('objetivos/obj-viagem').set({...o, nome:'Viagem de verão (05/02 a 15/02)', itens:[{...o.itens[0], quando:'06/02'}, {...o.itens[1], meio:'va', quando:'todo dia'}]});
    await S.db.doc('objetivos/obj-breve').set({nome:'Praia (25/11 a 30/11)', tipo:'viagem', alvo:'2026-11', status:'ativo', passos:[], movs:[], itens:[{id:'b1', cat:'Almoço', prev:300, quando:'todo dia'}]}); });
  await p.waitForTimeout(400);
  await ir(p, '#contas'); for (let i = 0; i < 3; i++) { await p.click('[data-a="calMes"][data-d="1"]'); await p.waitForTimeout(250); }
  const pm = await p.evaluate(() => ((document.getElementById('planosMes') || {}).innerText || '').replace(/\s+/g, ' '));
  ok(/Viagem de verão[^R]*e mais do vale R\$\s*900 \(fora da conta\)[\s\S]*R\$\s*1\.800/.test(pm), `Mês: a viagem mostra o que sai da conta (igual ao calendário) e o vale ao lado (${pm.slice(0, 140)})`);
  await ir(p, '#inicio');
  const hz = await p.evaluate(() => ((document.getElementById('viagemHoje') || {}).innerText || '').replace(/\s+/g, ' '));
  ok(/Praia começa em 25 de nov Plano R\$\s*300[\s\S]*Sobra do plano R\$\s*300/.test(hz), `uma semana antes, o Hoje já mostra a viagem (${hz.slice(0, 80)})`);
  const { pathToFileURL } = require('url'), L = await import(pathToFileURL(require('path').join(__dirname, '..', 'app', 'functions', 'api', 'lembretes.js')).href);
  const rw = await p.evaluate(() => window.__T.resumoWhats()), txt = L.montar({lanc:[], fixos:[], cartoes:[], objetivos:[], config:{resumoWhats:rw}}, '2026-11-22') || '';
  ok(/✈️ Praia \(começa em 25\/11\): ainda pode R\$\s*300,00/.test(txt), `o lembrete também avisa antes (${(txt.split('\n').find(l => /✈️/.test(l)) || 'sem linha').slice(0, 80)})`);
  await p.evaluate(() => { const b = document.createElement('button'); b.dataset.a = 'objGuia'; b.dataset.id = 'obj-viagem'; document.body.appendChild(b); b.click(); b.remove(); }); await p.waitForTimeout(300);
  await p.click('#sheet [data-a="objRes"]'); await p.waitForTimeout(300);
  ok(await p.evaluate(() => /Resultado: Viagem de verão/.test(document.querySelector('#sheet').innerText)), 'o Guia tem o botão "Ver resultado" (o guia das viagens fala dele)');
  await p.evaluate(() => { const x = document.querySelector('[data-a="closeSheet"]'); if (x) x.click(); });
  await ir(p, '#ajuda'); const aj = await p.evaluate(() => document.querySelector('main').textContent);
  ok(/Viagem/.test(aj) && /Voltei/.test(aj) && /lembrete das 8h/.test(aj) && /1 vez por semana/.test(aj), 'a Ajuda explica a linha da viagem, o Voltei e o lembrete');
  ok(!erros.length, `avisos da viagem: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 3r) Trocar minha senha: confere as duas senhas novas e chama o servidor com a atual e a nova
async function trocarSenha(b) {
  const {p, erros} = await abrir(b, '2026-11-22');
  const r = await p.evaluate(async () => { const chamadas = []; window.__casa = {...(window.__casa || {}), trocarSenha:async (a, n) => { chamadas.push([a, n]); return {ok:true, aparelhos:2}; }};
    const abre = () => { const b = document.createElement('button'); b.dataset.a = 'trocarSenha'; document.body.appendChild(b); b.click(); b.remove(); };
    const envia = async (a, n, n2) => { const f = document.querySelector('#sheet form[data-f="trocarSenha"]'); f.atual.value = a; f.nova.value = n; f.nova2.value = n2; f.requestSubmit(); await new Promise(r => setTimeout(r, 200)); };
    abre(); await envia('senha-velha-1', 'senha-nova-123', 'senha-outra-123'); const t1 = (document.querySelector('.toast, #toast') || {}).textContent || '';
    await envia('senha-velha-1', 'senha-nova-123', 'senha-nova-123'); const t2 = (document.querySelector('.toast, #toast') || {}).textContent || '';
    return {chamadas, t1, t2, fechou:document.getElementById('sheet').hidden}; });
  ok(r.chamadas.length === 1 && r.chamadas[0][1] === 'senha-nova-123' && /não são iguais/.test(r.t1) && /Senha trocada\. 2 outros aparelhos vão pedir/.test(r.t2) && r.fechou, `trocar minha senha: confere as duas e avisa os outros aparelhos (${r.t2})`);
  // o menu ☰ tem Sair e Trocar senha (antes só no fim dos Ajustes)
  const mn = await p.evaluate(async () => { let saiu = 0; window.__casa = {...window.__casa, email:() => 'dono@teste.com', sair:async () => { saiu++; }};
    document.querySelector('[data-a="menu"]').click(); await new Promise(r => setTimeout(r, 300)); const box = document.getElementById('menuConta');
    const txt = box ? box.innerText : ''; if (box) box.querySelector('[data-a="sair"]').click(); await new Promise(r => setTimeout(r, 200)); return {txt, saiu}; });
  ok(/dono@teste\.com/.test(mn.txt) && /Trocar senha/.test(mn.txt) && /Sair/.test(mn.txt) && mn.saiu === 1, `o menu ☰ mostra o e-mail, Trocar senha e Sair (${mn.txt.replace(/\s+/g, ' ')})`);
  ok(!erros.length, `trocar senha: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 3s) Olhinho: esconde os valores na tela (Hoje, Mês e Ano); o resumo do WhatsApp continua com os números
async function olhinho(b) {
  const {p, erros} = await abrir(b, '2026-11-22');
  await ir(p, '#inicio'); const antes = await p.evaluate(() => document.querySelector('main').innerText);
  await p.click('main [data-a="olho"]'); await p.waitForTimeout(300);
  const r = await p.evaluate(async () => { const t = {}; for (const h of ['#inicio', '#contas', '#planos']) { location.hash = h; await new Promise(r => setTimeout(r, 400)); t[h] = document.querySelector('main').innerText; }
    return {t, rw:window.__T.resumoWhats(), guardado:(() => { try { return localStorage.getItem('bolso-oculto'); } catch (_) { return null; } })()}; });
  const sem = x => !/R\$\s*\d/.test(x) && /R\$ •••/.test(x);
  ok(/R\$\s*\d/.test(antes) && sem(r.t['#inicio']) && sem(r.t['#contas']) && sem(r.t['#planos']) && r.guardado === '1', 'o olhinho esconde os valores no Hoje, no Mês e no Ano (e lembra neste aparelho)');
  ok(r.rw && typeof r.rw.pode === 'number' && !/•••/.test(JSON.stringify(r.rw)), 'o resumo do WhatsApp continua com os números');
  await ir(p, '#inicio'); await p.click('main [data-a="olho"]'); await p.waitForTimeout(300);
  ok(/R\$\s*\d/.test(await p.evaluate(() => document.querySelector('main').innerText)), 'tocar de novo mostra os valores');
  ok(!erros.length, `olhinho: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 3t) Linha da viagem: o gasto cai na linha certa (o vale vai para a comida do vale), cada linha mostra o que saiu nela e dá para trocar
async function linhasViagem(b) {
  const {p, erros} = await abrir(b, '2026-11-29');
  await p.evaluate(async () => { await window.__T.S.db.doc('objetivos/obj-praia').set({nome:'Praia (28/11 a 05/12)', tipo:'viagem', alvo:'2026-12', status:'ativo', passos:[], movs:[],
    itens:[{id:'p1', cat:'Almoço e janta fora (parte do vale)', prev:600, meio:'va'}, {id:'p2', cat:'Almoço e janta fora (complemento no Pix)', prev:300}, {id:'p3', cat:'Gasolina', prev:400}]}); });
  await p.waitForTimeout(400);
  const l = await p.evaluate(async () => { const T = window.__T; window.__AI = {acao:'lancar', itens:[{tipo:'despesa', valor:45, desc:'Almoço', cat:'Restaurantes e lanches', data:T.hoje(), meio:'va'}]};
    await T.lancarTexto('almoço 45 praia no vale'); await new Promise(r => setTimeout(r, 400)); const x = T.S.lanc.find(y => y.desc === 'Almoço' && y.objId === 'obj-praia'); return x ? x.objItem : null; });
  ok(l === 'p1', `almoço no vale cai na linha "parte do vale", não no complemento do Pix (${l})`);
  await p.evaluate(() => { const b = document.createElement('button'); b.dataset.a = 'objGuia'; b.dataset.id = 'obj-praia'; document.body.appendChild(b); b.click(); b.remove(); }); await p.waitForTimeout(300);
  await p.click('#sheet .gi-toca[data-i="p1"] b'); await p.waitForTimeout(300);
  const f = await p.evaluate(() => document.querySelector('#sheet').innerText.replace(/\s+/g, ' '));
  ok(/Já saiu R\$\s*45/.test(f) && /Ainda pode R\$\s*555/.test(f) && /Almoço/.test(f), `tocar na linha mostra o que saiu nela e quanto ainda pode (${f.slice(0, 120)})`);
  await p.click('#sheet [data-a=mvIni]'); await p.waitForTimeout(200); ok(await p.locator('#sheet [data-a=mvVai]').isDisabled(), 'trocar de item: sem nada marcado, não manda');
  await p.click('#sheet [data-a=mvSel]'); await p.selectOption('#sheet select[data-mv]', 'p2'); await p.click('#sheet [data-a=mvVai]'); await p.waitForTimeout(700);
  const r = await p.evaluate(() => { const T = window.__T, o = T.S.objs.find(x => x.id === 'obj-praia'), TT = T.objTetos(o); return {item:T.S.lanc.find(y => y.desc === 'Almoço' && y.objId === 'obj-praia').objItem, p1:TT.p1.gasto, p2:TT.p2.gasto}; });
  ok(r.item === 'p2' && r.p1 === 0 && r.p2 === 45, 'trocar a linha do gasto na hora muda o "já saiu" de cada linha');
  await ir(p, '#extrato'); ok(/Praia: Almoço e janta fora/.test(await p.evaluate(() => document.querySelector('main').innerText)), 'Lançamentos mostram a linha da viagem de cada gasto');
  // o Guia aberto acompanha mudança feita em outro lugar (Lançamentos, outro aparelho): a linha redesenha sozinha
  await p.evaluate(() => { const b = document.createElement('button'); b.dataset.a = 'itemLancs'; b.dataset.o = 'obj-praia'; b.dataset.i = 'p1'; document.body.appendChild(b); b.click(); b.remove(); }); await p.waitForTimeout(300);
  const viva0 = await p.evaluate(() => document.querySelector('#sheet').innerText.replace(/\s+/g, ' '));
  await p.evaluate(async () => { const T = window.__T, l = T.S.lanc.find(y => y.desc === 'Almoço' && y.objId === 'obj-praia'), {id, ...resto} = l; await T.S.db.doc('lanc/' + id).set({...resto, objItem:'p1'}); }); await p.waitForTimeout(600);
  const viva1 = await p.evaluate(() => document.querySelector('#sheet').innerText.replace(/\s+/g, ' '));
  ok(/Nada lançado nesta linha/.test(viva0) && /Já saiu R\$\s*45/.test(viva1) && /Almoço/.test(viva1), 'a linha aberta no Guia se atualiza sozinha quando o gasto muda em Lançamentos');
  await p.evaluate(() => { const x = document.querySelector('[data-a="closeSheet"]'); if (x) x.click(); });
  await p.evaluate(async () => { const T = window.__T, l = T.S.lanc.find(y => y.desc === 'Almoço' && y.objId === 'obj-praia'), {id, ...resto} = l; await T.S.db.doc('lanc/' + id).set({...resto, objItem:'p2'}); }); await p.waitForTimeout(400);
  await p.evaluate(() => { const b = document.createElement('button'); b.dataset.a = 'objGuia'; b.dataset.id = 'obj-praia'; document.body.appendChild(b); b.click(); b.remove(); }); await p.waitForTimeout(300);
  // item não previsto: planejado 0; o que sai nele é tirado dos outros itens da mesma fonte, proporcional
  await p.evaluate(() => { const b = document.createElement('button'); b.dataset.a = 'itemNovo'; b.dataset.id = 'obj-praia'; document.body.appendChild(b); b.click(); b.remove(); }); await p.waitForTimeout(300);
  await p.fill('#sheet input[name="cat"]', 'Farmácia'); await p.fill('#sheet input[name="v"]', '70'); await p.click('#sheet form[data-f="itemNovo"] button[type=submit]'); await p.waitForTimeout(800);
  const np = await p.evaluate(() => { const T = window.__T, o = T.S.objs.find(x => x.id === 'obj-praia'), TT = T.objTetos(o), it = o.itens.find(x => x.cat === 'Farmácia'), R = T.objResumo(o);
    return {it:!!(it && it.naoPrevisto), g:it && TT[it.id].gasto, p2:Math.round(TT.p2.teto), p3:Math.round(TT.p3.teto), pode:R.pode, painel:(document.querySelector('#sheet .sh-body') || {}).innerText || ''}; });
  // conta: p2 (300, já saiu 45) e p3 (400): faltavam 255 e 400; 70 sai proporcional → p2 −27, p3 −43
  ok(np.it && np.g === 70 && np.p2 === 273 && np.p3 === 357 && /Não previsto \(Farmácia\)/.test(np.painel), `item não previsto: os R$ 70 saem dos outros itens da conta, proporcional (complemento ${np.p2}, gasolina ${np.p3})`);
  // vale por data: o vale que ainda não caiu não paga a comida de antes dele; o que faltar sai da conta
  const vv = await p.evaluate(async () => { const T = window.__T, S = T.S; await S.db.doc('fixos/va-extra').set({tipo:'receita', desc:'Vale extra', valor:500, dia:3, cat:'Vale alimentação', meio:'va', inicio:'2026-12', fim:'2026-12', ativo:true});
    await T.saveCfg({saldoVA:{v:100, d:T.hoje(), em:new Date().toISOString()}}); await new Promise(r => setTimeout(r, 400)); return T.valeViagem(S.objs.find(x => x.id === 'obj-praia')); });
  ok(vv && vv.hoje === 100 && vv.segs[0].ate === '2026-12-02' && vv.segs[0].falta > 0 && Math.abs(vv.segs[0].falta - (vv.segs[0].precisa - 100)) < 1 && vv.entradas.some(e => e.d === '2026-12-03' && e.v >= 500),
    `vale por data: até o vale cair falta ${vv && Math.round(vv.segs[0].falta)} (precisa ${vv && Math.round(vv.segs[0].precisa)}, tem 100)`);
  // recomendação automática: vale que não cobre vira "pague no Pix" (ou no cartão) e o gasto não previsto aparece; pizza marcada para amanhã no vale entra no vale
  const rc = await p.evaluate(async () => { const T = window.__T, o = T.S.objs.find(x => x.id === 'obj-praia'), antes = T.valeViagem(o).segs[0].precisa;
    await T.criarLanc({tipo:'despesa', valor:120, desc:'Pizza', cat:'Restaurantes e lanches', data:'2026-11-30', meio:'va', nparc:1, objId:'obj-praia'}); await new Promise(r => setTimeout(r, 400));
    const o2 = T.S.objs.find(x => x.id === 'obj-praia'); return {antes, depois:T.valeViagem(o2).segs[0].precisa, reco:T.recoViagem(o2).map(x => x.replace(/<[^>]+>/g, ''))}; });
  ok(rc.depois > rc.antes && rc.reco.some(t => /que o vale não cobre até .*: (pague no Pix|use o)/.test(t)) && rc.reco.some(t => /fora do previsto \(.*Pizza/.test(t)), `recomendação refeita sozinha (${rc.reco.join(' | ').slice(0, 160)})`);
  ok(!erros.length, `linhas da viagem: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 3u) Nenhum mês fica negativo tendo guardado: a reserva formada antes cobre o mês que fica abaixo na conta
async function guardadoCobre(b) {
  const {p, erros} = await abrir(b, '2026-11-22');
  const r = await p.evaluate(async () => { const T = window.__T, S = T.S;
    await S.db.doc('objetivos/obj-emerg').set({nome:'Reserva de emergência', tipo:'reserva', alvo:'2027-03', status:'ativo', passos:[], movs:[], itens:[{id:'e1', cat:'Reserva', prev:8000}]});
    await T.criarLanc({tipo:'despesa', valor:20000, desc:'Reforma', cat:'Moradia', data:'2027-07-15', meio:'pix', nparc:1}); await new Promise(r => setTimeout(r, 500));
    const f = T.fluxo(), neg = f.find(x => x.livre < -0.5); return {neg:neg && neg.m, livre:neg && Math.round(neg.livre), cb:neg ? T.cobreGuardado(neg.m) : null}; });
  ok(r.neg && r.cb && r.cb.nomes.includes('Reserva de emergência') && r.cb.v >= 1, `mês abaixo na conta usa a reserva formada antes (${r.neg}: ${r.livre}; cobre ${r.cb && Math.round(r.cb.v)} de ${r.cb && r.cb.nomes.join(', ')})`);
  await ir(p, '#planos'); const t = await p.evaluate(() => document.querySelector('main').innerText.replace(/\s+/g, ' '));
  ok(r.cb && r.cb.tudo ? (/o guardado cobre/.test(t) && !/Falta tirando tudo/.test(t)) : /mesmo tirando R\$/.test(t), `Ano diz que o guardado cobre, não "falta" (${(t.match(/[^.]*guardado cobre[^.]*\./) || [''])[0].slice(0, 120)})`);
  ok(!erros.length, `guardado cobre: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// Cheque especial com dias sem juros: cobre a conta até o dinheiro entrar e o banco tira de volta nesse dia; sem ele, vai no crédito
async function chequeEspecial(b) {
  const {p, erros} = await abrir(b, '2026-11-22');
  const r = await p.evaluate(async () => { const T = window.__T, S = T.S;
    await T.criarLanc({tipo:'despesa', valor:9000, desc:'Conserto da casa', cat:'Moradia', data:'2027-01-02', meio:'pix', nparc:1}); await new Promise(r => setTimeout(r, 400));
    await T.saveCfg({cheque:{dias:10, limite:0}}); await new Promise(r => setTimeout(r, 400));
    const nf = T.linhaMes('2027-01').usoP, naoFecha = {cq:nf.cheque, cred:nf.cred};   // o dinheiro não entra a tempo no mês: não vira dívida no cheque
    await T.criarLanc({tipo:'receita', valor:9000, desc:'Venda do sofá', cat:'Outras receitas', data:'2027-01-14', meio:'pix', nparc:1});
    await T.saveCfg({cheque:{dias:0, limite:0}}); await new Promise(r => setTimeout(r, 400));
    const m = '2027-01', antes = T.linhaMes(m).usoP, fimA = T.fluxo().find(x => x.m === m).livre;
    await T.saveCfg({cheque:{dias:10, limite:0}}); await new Promise(r => setTimeout(r, 400));
    const lm = T.linhaMes(m), u = lm.usoP, fimD = T.fluxo().find(x => x.m === m).livre, ap0 = T.proxAperto(), apT = ap0 ? T.apertoTxt(ap0) : '';
    await T.saveCfg({cheque:{dias:10, limite:1000}}); await new Promise(r => setTimeout(r, 400)); const lmL = T.linhaMes(m), ul = lmL.usoP, diaCred = (lmL.pontes.find(x => x.kind === 'ponteCred') || {}).dia, diaCq = (lmL.pontes.find(x => x.kind === 'cheque') || {}).dia, minL = Math.min(...Object.values(lmL.saldoD));
    await T.saveCfg({cheque:{dias:3, limite:0}}); await new Promise(r => setTimeout(r, 400)); const lg = T.linhaMes(m).usoP, longo = {cq:lg.cheque, cred:lg.cred};
    return {naoFecha, antes:{cred:antes.cred, cq:antes.cheque}, u:{cq:u.cheque, cred:u.cred, de:u.chequeDe, ate:u.chequeAte, dias:u.chequeDias, juros:u.juros}, min:Math.min(...Object.values(lm.saldoD)), fimA, fimD,
      volta:lm.pontes.some(x => x.kind === 'chequeVolta' && x.dia === u.chequeAte), ap:apT, lim:{cq:ul.cheque, cred:ul.cred, diaCred, diaCq, minL}, longo}; });
  ok(r.naoFecha.cq < 0.5 && r.naoFecha.cred > 0.5, `mês que não fecha (o dinheiro não entra a tempo): não usa o cheque especial, vai no crédito (${Math.round(r.naoFecha.cred)})`);
  ok(r.antes.cred > 0.5 && r.antes.cq < 0.5, `sem cheque especial em Ajustes, o que falta até o dinheiro entrar vai no crédito (${Math.round(r.antes.cred)})`);
  ok(r.u.cq > 0.5 && r.u.cred < 0.5 && r.min > -1, `com 10 dias sem juros, usa o cheque especial e a conta não fica negativa (${Math.round(r.u.cq)} do dia ${r.u.de} ao ${r.u.ate - 1})`);
  ok(r.volta && r.u.ate > r.u.de, `o banco tira de volta no dia em que o dinheiro entra (dia ${r.u.ate})`);
  ok(Math.abs(r.fimA - r.fimD) < 1, `o fim do mês não muda: o cheque é coberto no mesmo mês (${Math.round(r.fimA)} → ${Math.round(r.fimD)})`);
  ok(r.u.dias > 10 ? r.u.juros > 0 && r.u.juros <= r.u.cq * 0.01 + 0.01 : r.u.juros === 0, `juros só nos dias que passam dos 10, e só usa o cheque se os juros ficam até 1% (${r.u.dias} dias, ≈ R$ ${r.u.juros})`);
  ok(r.longo.cq < 0.5 && r.longo.cred > 0.5, `muitos dias além dos sem juros: vai no crédito (${Math.round(r.longo.cred)})`);
  ok(/cheque especial/.test(r.ap) && !/vai no cartão/.test(r.ap), `a frase do aperto fala do cheque especial (${r.ap.slice(-110)})`);
  ok(r.lim.diaCred >= r.lim.diaCq && r.lim.minL > -1, `com limite, o crédito só entra quando o cheque não aguenta mais (cheque dia ${r.lim.diaCq}, crédito dia ${r.lim.diaCred}) e a conta não fica negativa`);
  ok(Math.abs(r.lim.cq - 1000) < 1 && r.lim.cred > 0.5, `limite de R$ 1.000: o que passa vai no crédito (cheque ${Math.round(r.lim.cq)}, crédito ${Math.round(r.lim.cred)})`);
  // a tela Mês do mês com cheque especial abre e mostra, em cada linha, quanto fica na conta depois dela
  await p.evaluate(async () => { const T = window.__T; await T.saveCfg({cheque:{dias:10, limite:0}}); T.S.calMes = '2027-01'; location.hash = '#contas'; T.render(); }); await p.waitForTimeout(500);
  const tm = await p.evaluate(() => { const T = window.__T, num = t => +t.replace(/[^\d,-]/g, '').replace(',', '.'), sd = T.linhaMes('2027-01').saldoD, ult = {}, bad = [];
    document.querySelectorAll('#listaMes .ln[data-dia]').forEach(el => { const f = el.querySelector('.fica'); if (f) ult[el.dataset.dia] = num(f.innerText.replace('−', '-')); });
    Object.entries(ult).forEach(([d, v]) => { if (sd[d] == null || Math.abs(v - sd[d]) > 1) bad.push(`${d}: ${v} ≠ ${sd[d]}`); }); if (!Object.keys(ult).length) bad.push('sem linhas');
    const tx = document.querySelector('main').innerText; return {cq:/Cheque especial coberto/.test(tx), fica:(tx.match(/\nfica R\$/g) || []).length, neg:(tx.match(/\nfica -R\$/g) || []).length, bad}; });
  ok(tm.cq && tm.fica > 3, `Mês de jan/27 abre com o cheque especial e cada linha diz quanto fica (${tm.fica} linhas)`);
  ok(tm.neg === 0, `nenhuma linha fica negativa: o cheque especial vem antes dos pagamentos do dia (${tm.neg})`);
  ok(!tm.bad.length, `a última linha de cada dia bate com o saldo do dia${tm.bad.length ? ' → ' + tm.bad.slice(0, 3).join('; ') : ''}`);
  ok(!erros.length, `cheque especial: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// Não previsto vai para a linha Imprevistos; o que passar dela sai dos outros itens, proporcional ao que falta
async function imprevistosViagem(b) {
  const {p, erros} = await abrir(b, '2026-11-29');
  const r = await p.evaluate(async () => { const T = window.__T, S = T.S;
    await S.db.doc('objetivos/obj-sol').set({nome:'Sol (28/11 a 10/12)', tipo:'viagem', alvo:'2026-12', status:'ativo', passos:[], movs:[],
      itens:[{id:'s1', cat:'Hospedagem', prev:1000}, {id:'s2', cat:'Passeios', prev:500}, {id:'s3', cat:'Imprevistos (farmácia)', prev:300}]}); await new Promise(r => setTimeout(r, 300));
    const lan = async (v, desc, extra = {}) => { await T.criarLanc({tipo:'despesa', valor:v, desc, cat:'Viagens', data:'2026-11-29', meio:'pix', nparc:1, objId:'obj-sol', ...extra}); await new Promise(r => setTimeout(r, 250)); };
    const ver = () => { const o = S.objs.find(x => x.id === 'obj-sol'), R = T.objResumo(o), t = id => ({teto:Math.round(R.TT[id].teto), gasto:Math.round(R.TT[id].gasto)}); return {s1:t('s1'), s2:t('s2'), s3:t('s3'), pode:Math.round(R.pode)}; };
    await lan(100, 'Uber');                                   // sem item: entra em Imprevistos
    const a = ver();
    await lan(350, 'Remédio caro');                          // passa Imprevistos em 150: sai de Hospedagem e Passeios, 2 para 1
    const c = ver();
    const o = S.objs.find(x => x.id === 'obj-sol'), {id, ...d} = o; await S.db.doc('objetivos/obj-sol').set({...d, itens:[...d.itens, {id:'s4', cat:'Presente extra', prev:0, naoPrevisto:true}]});
    await new Promise(r => setTimeout(r, 300)); const nI = ver();
    window.__AI = {acao:'lancar', itens:[{tipo:'despesa', valor:20, desc:'Estacionamento', cat:'Transporte', data:T.hoje(), meio:'pix'}]};
    await T.lancarTexto('estacionamento 20 viagem sol'); await new Promise(r => setTimeout(r, 400)); const e = S.lanc.find(l => l.desc === 'Estacionamento');
    return {a, c, nI, eItem:e && e.objItem, eObj:e && e.objId}; });
  ok(r.a.s3.gasto === 100 && r.a.s1.teto === 1000 && r.a.s2.teto === 500, `gasto sem item entra em Imprevistos e não mexe nos outros (Imprevistos ${r.a.s3.gasto} de ${r.a.s3.teto})`);
  ok(r.c.s1.teto === 900 && r.c.s2.teto === 450 && r.c.pode === 1350, `o que passou de Imprevistos (150) sai dos outros, proporcional ao que falta (Hospedagem ${r.c.s1.teto}, Passeios ${r.c.s2.teto})`);
  ok(r.eObj !== 'obj-sol' || r.eItem === 's3', `gasto da viagem escrito sem item que combine vai para Imprevistos (${r.eObj}/${r.eItem})`);
  ok(!erros.length, `imprevistos: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 4) Datas escritas no chat
async function datasChat(b) {
  const {p, erros} = await abrir(b, '2026-11-22', 1500);
  const r = await p.evaluate(() => { const P = window.__T.parseRapido; return ['geladeira 2500 vai ser pago dia 30/01 pix', 'conserto 300 pagar dia 28 pix', 'luz 200 vence dia 10 pix', 'comprei tênis 15/11 200 pix', 'paguei farmácia 10/09 50 pix', 'mercado 80 pix'].map(x => P(x).data); });
  ok(r[0] === '2027-01-30', `"vai ser pago dia 30/01" → ${r[0]}`); ok(r[1] === '2026-11-28', `"pagar dia 28" → ${r[1]}`); ok(r[2] === '2026-12-10', `"vence dia 10" → ${r[2]}`);
  ok(r[3] === '2026-11-15', `"comprei 15/11" → ${r[3]}`); ok(r[4] === '2026-09-10', `"paguei 10/09" → ${r[4]}`); ok(r[5] === '2026-11-22', `sem data = hoje → ${r[5]}`);
  // trava: a IA respondeu "hoje", mas a frase diz 30/01 → vale 30/01
  const d = await p.evaluate(async () => { window.__AI = {acao:'lancar', itens:[{tipo:'despesa', valor:2500, desc:'Geladeira', cat:'Compras', data:'2026-11-22', meio:'pix'}]};
    const T = window.__T, r = await T.lancarTexto('geladeira 2500 vai ser pago dia 30/01 pix'); await new Promise(x => setTimeout(x, 200)); const l = T.S.lanc.find(x => x.id === (r && r.ids && r.ids[0])); return l ? l.data : (r && JSON.stringify(r).slice(0, 80)); });
  ok(d === '2027-01-30', `IA devolveu hoje, mas a data escrita manda → ${d}`);
  ok(!erros.length, `datas: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 5) Financiamento do carro: janeiro sai da conta (reserva formada dia 13); de fevereiro em diante sai da caixinha
async function reserva(b) {
  const {p, erros} = await abrir(b, '2027-02-02');
  const info = () => p.evaluate(() => { const T = window.__T, S = T.S, o = S.objs.find(x => /reserva do carro/i.test(x.nome)), f = T.fixoPagoPor(o), lin = T.guardadoMesAMes().out.find(l => l.m === '2027-02');
    return {fid:f && f.id, guardado:T.objGuardado(o), falta:T.objFalta(o), fev:lin ? lin.cx[o.id] : null, conta:T.saldoHoje(), pago:T.pagoFixo(f, '2027-02')}; });
  await p.evaluate(async () => { const T = window.__T, S = T.S, o = S.objs.find(x => /reserva do carro/i.test(x.nome)), f = T.fixoPagoPor(o);
    await T.criarLanc(T.lancDePendente('fixo', f, '2027-01', 700, '2027-01-01')); await T.movObj(o, 7700, {nota:'bônus'}); });
  await p.waitForTimeout(300); const a = await info();
  ok(a.fid === 'fx-carro', 'a reserva sabe que paga o financiamento');
  ok(Math.abs(a.falta) < 1 && Math.abs(a.fev - 7000) < 1, `janeiro pago pela conta + R$ 7.700 guardados: reserva completa e fevereiro com R$ 7.000 (${a.fev})`);
  await ir(p, '#contas'); ok(/sai da caixinha Reserva do carro 2027/.test(await texto(p)), 'Contas de fevereiro: financiamento sai da caixinha');
  await p.click(`[data-a="pagarDaCx"][data-f="${a.fid}"]`); await p.waitForTimeout(400); const d = await info();
  ok(Math.abs(d.guardado - 7000) < 1 && Math.abs(d.fev - 7000) < 1 && Math.abs(d.conta - a.conta) < 1 && d.pago, `Paguei: tira da caixinha uma vez só, conta não muda (caixinha ${d.guardado}, projeção ${d.fev})`);
  ok(!erros.length, `reserva: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 6) Mudar o valor de uma entrada no mês seguinte (Contas › próximo mês › Mudar)
async function mudarMes(b) {
  const {p, erros} = await abrir(b, '2026-11-22');
  const val = () => p.evaluate(() => { const T = window.__T, f = T.S.fixos.find(x => x.id === 'rec-sal25'); return {nov:T.valorFixo(f, '2026-11'), dez:T.valorFixo(f, '2026-12'), jan:T.valorFixo(f, '2027-01')}; });
  await ir(p, '#contas');
  ok(await p.locator('#listaMes .ln[data-a="editFixoMes"][data-id="rec-sal25"]').count() === 1, 'mês atual: tocar na linha do salário abre o editor');
  await p.click('[data-a="calMes"][data-d="1"]'); await p.waitForTimeout(300);
  const bt = p.locator('#listaMes .ln[data-a="editFixoMes"][data-id="rec-sal25"][data-m="2026-12"]');
  ok(await bt.count() === 1, 'dezembro: tocar na linha do salário abre a mudança');
  await bt.click(); await p.waitForTimeout(300);
  ok(/Essa mudança vale/.test(await p.evaluate(() => document.querySelector('#sheet').innerText)), 'tocar abre o editor com "só este mês" ou "daqui pra frente"');
  await p.evaluate(() => { const fm = document.querySelector('#sheet form[data-f="fixo"]'); fm.valor.value = '3500'; fm.querySelector('input[name="escopo"][value="mes"]').checked = true; fm.dispatchEvent(new Event('change')); });
  await p.click('#sheet button[type="submit"]'); await p.waitForTimeout(400);
  const v = await val();
  ok(v.dez === 3500 && v.nov === 3000 && v.jan === 3000, `"só em dezembro" muda só dezembro (nov ${v.nov} · dez ${v.dez} · jan ${v.jan})`);
  await p.click('#listaMes .ln[data-a="editFixoMes"][data-id="fx-internet"][data-m="2026-12"]'); await p.waitForTimeout(300);
  ok(await p.locator('#sheet [data-a="pagar"][data-id="fx-internet"][data-m="2026-12"]').count() === 1, 'no editor de um mês à frente ainda dá para marcar "Já paguei" adiantado');
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  for (let i = 0; i < 2; i++) { await p.click('[data-a="calMes"][data-d="1"]'); await p.waitForTimeout(300); }
  ok(/sai da caixinha Reserva do carro/.test(await texto(p)) && await p.locator('[data-a="editFixoMes"][data-id="fx-carro"]').count() === 0, 'fevereiro: o financiamento pago pela caixinha não tem Mudar (mudar ali apagaria o "sai da caixinha")');
  ok(!erros.length, `mudar: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 7) A folga do fim do mês é calculada (o que o mês seguinte precisa até o dinheiro entrar), não R$ 1.000 fixo;
//    e os meses à frente usam a mesma média do dia a dia do mês atual
async function folgaMedia(b) {
  const {p, erros} = await abrir(b, '2026-11-22');
  const r = await p.evaluate(() => { const T = window.__T, f = T.fluxo(), fi = T.folgaInfo('2026-11'), lm = T.linhaMes('2026-12');
    const poolMar = T.projMes('2027-03').linhas.filter(l => l.tipo === 'previsto' && T.ehPool(l.cat) && !/^Crédito /.test(l.lugar)).reduce((t, l) => t + l.v, 0) + T.projMes('2027-03', undefined, false, true).filter(l => l.tipo === 'previsto' && T.ehPool(l.cat)).reduce((t, l) => t + l.v, 0);
    const media = Object.values(T.mediaPool('2027-03')).reduce((t, v) => t + v, 0);
    return {conta:f[0].contaFim, folga:fi.v, ate:fi.ate, ponteDez:lm.usoP.cx + lm.usoP.cred + lm.usoP.cheque, itens:fi.itens.map(x => x.desc), poolMar, media}; });
  ok(Math.abs(r.conta - r.folga) < 0.6 && Math.abs(r.conta - 1000) > 1, `fim de novembro: fica na conta o que dezembro precisa (${Math.round(r.conta)}), não R$ 1.000 fixo`);
  ok(r.ponteDez < 0.5, 'dezembro não precisa tirar da caixinha antes do dinheiro entrar');
  ok(r.itens.includes('Financiamento do carro') && r.itens.includes('Academia'), `a folga conta as contas de dezembro até o dinheiro entrar no dia ${r.ate} (${r.itens.slice(0, 4).join(', ')}…)`);
  ok(Math.abs(r.poolMar - r.media) < 1, `março: dia a dia fora comida pela mesma média (${Math.round(r.poolMar)} × média ${Math.round(r.media)})`);
  await ir(p, '#contas'); ok(/o que dez\/26 precisa até o dinheiro entrar/.test(await texto(p)), 'Contas explica o que fica na conta no fim do mês');
  ok(!erros.length, `folga: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 8) Gasto previsto no crédito vai para o cartão principal, nunca para o de outra pessoa (mesmo se ele vier primeiro na lista)
async function cartaoPrincipal(b) {
  const {p, erros} = await abrir(b, '2026-11-22');
  await p.evaluate(async () => { const T = window.__T, S = T.S;
    await S.db.collection('cartoes').doc('aaa-mae').set({nome:'Mãe', fecha:25, vence:1, limite:1000});
    for (const m of ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10']) await T.criarLanc({tipo:'despesa', valor:300, desc:'Fatura antiga', cat:'Cartão (sem detalhe)', data:m + '-10', meio:'credito', cartaoId:'azul', nparc:1});
    await T.criarLanc({tipo:'despesa', valor:200, desc:'Loja', cat:'Compras', data:'2026-09-12', meio:'credito', cartaoId:'aaa-mae', nparc:1}); });
  await p.waitForTimeout(400);
  const r = await p.evaluate(() => { const T = window.__T, S = T.S, mae = S.cartoes.find(c => c.id === 'aaa-mae'); S.cartoes = [mae, ...S.cartoes.filter(c => c !== mae)]; T.render();
    const ls = []; ['2026-11', '2026-12', '2027-01', '2027-02'].forEach(m => { [...T.projMes(m).linhas, ...T.projMes(m, undefined, false, true)].filter(l => l.tipo === 'previsto' && /^Crédito /.test(l.lugar)).forEach(l => ls.push(l.lugar)); });
    return {primeiro:S.cartoes[0].nome, principal:T.cartaoPrincipal().nome, lugares:[...new Set(ls)], rapido:T.parseRapido('gastei 50 no cartão')}; });
  ok(r.primeiro === 'Mãe' && r.principal === 'Cartão Azul', `com o cartão da Mãe primeiro na lista, o principal continua o Cartão Azul (${r.principal})`);
  ok(r.lugares.length > 0 && r.lugares.every(x => x === 'Crédito Cartão Azul'), `gasto previsto no crédito só no cartão principal (${r.lugares.join(', ')})`);
  ok(r.rapido.cartaoId === 'azul', `"gastei 50 no cartão" vai para o cartão principal (${r.rapido.cartaoId})`);
  await ir(p, '#contas'); await p.click('[data-a="contasAba"][data-v="cartoes"]'); await p.waitForTimeout(300);
  ok(/Cartão Azul\s*principal/.test(await texto(p)), 'Contas › Cartões mostra qual é o principal');
  ok(!erros.length, `cartão principal: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 9) Mudar o previsto na hora: tocar no item em Hoje, mudar o valor, usar a média, zerar o cartão sem categoria
async function projManual(b) {
  const {p, erros} = await abrir(b, '2026-11-22');
  await p.evaluate(async () => { const T = window.__T;
    for (const m of ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10']) await T.criarLanc({tipo:'despesa', valor:300, desc:'Fatura antiga', cat:'Cartão (sem detalhe)', data:m + '-10', meio:'credito', cartaoId:'azul', nparc:1}); });
  await p.waitForTimeout(400);
  const g = () => p.evaluate(() => { const T = window.__T; T.render(); const x = T.podeGastar(), d = T.diaDiaBase(), it = c => d.lista.find(y => y.c === c) || {};
    const csdFut = [...T.projMes('2027-01').linhas, ...T.projMes('2027-01', undefined, false, true)].filter(l => l.tipo === 'previsto' && l.cat === 'Cartão (sem detalhe)').reduce((t, l) => t + l.v, 0);
    return {total:x.total, lazer:it('Lazer').proj, lazerMedia:it('Lazer').media, csd:it('Cartão (sem detalhe)').proj, csdFut, orc:T.S.cfg.orc || {}}; });
  const a = await g(), novoV = Math.round(a.lazerMedia + 300);
  await ir(p, '#inicio'); await p.locator('.li[data-a="prevCat"][data-c="Lazer"]').first().click(); await p.waitForTimeout(300);
  ok(await p.locator('#sheet form[data-f="proj"]').count() === 1, 'tocar no item em Hoje abre a ficha para mudar o previsto');
  await p.fill('#sheet form[data-f="proj"] input[name="v"]', String(novoV)); await p.click('#sheet form[data-f="proj"] button[type="submit"]'); await p.waitForTimeout(400);
  const d = await g();
  ok(Math.abs(d.lazer - novoV) < 0.6 && Math.abs(d.total - a.total - (novoV - a.lazerMedia)) < 1, `Lazer previsto ${Math.round(a.lazerMedia)} → ${Math.round(d.lazer)}: o pode gastar sobe junto (${Math.round(a.total)} → ${Math.round(d.total)})`);
  ok(/Pode gastar: R\$/.test(await p.evaluate(() => document.body.innerText)), 'a mensagem mostra o efeito no pode gastar');
  await p.click('#sheet [data-a="projMedia"]'); await p.waitForTimeout(400);
  const e = await g();
  ok(Math.abs(e.total - a.total) < 0.6 && !('Lazer' in e.orc), `"Usar a média" volta como estava (${Math.round(e.total)})`);
  await p.keyboard.press('Escape'); await p.waitForTimeout(200); await ir(p, '#inicio');
  ok(/Cartão sem categoria/.test(await texto(p)), 'o cartão sem categoria aparece com nome claro');
  await p.locator('.li[data-a="prevCat"][data-c="Cartão (sem detalhe)"]').first().click(); await p.waitForTimeout(300);
  ok(/De onde vem/.test(await p.evaluate(() => document.querySelector('#sheet').innerText)), 'a ficha explica de onde vem o cartão sem categoria');
  await p.evaluate(async () => { await window.__T.criarLanc({tipo:'despesa', valor:100, desc:'Fatura do mês', cat:'Cartão (sem detalhe)', data:window.__T.hoje(), meio:'credito', cartaoId:'azul', nparc:1}); }); await p.waitForTimeout(400);
  const e2 = await g();
  await p.click('#sheet [data-a="projZerar"]'); await p.waitForTimeout(400);
  const f = await g(), csdHoje = await p.evaluate(() => { const x = window.__T.diaDiaBase().lista.find(y => y.c === 'Cartão (sem detalhe)'); return {proj:x.proj, falta:x.falta, passou:x.passou}; });
  ok(Math.abs(csdHoje.proj - 100) < 0.6 && csdHoje.falta < 0.5 && csdHoje.passou < 0.5, `zerar não vira "passou do previsto": este mês fica no que já foi gasto (${Math.round(csdHoje.proj)}), sem estourar`);
  ok(f.csdFut < 0.5 && a.csdFut > 0.5 && f.total < e2.total, `zerar o cartão sem categoria tira a projeção dos próximos meses (jan: ${Math.round(a.csdFut)} → ${Math.round(f.csdFut)}) e o que faltava neste mês (pode gastar ${Math.round(e2.total)} → ${Math.round(f.total)})`);
  ok(!erros.length, `previsto manual: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 10) Mudar pelo texto (chat): previsto, contas fixas e o último lançamento, com Desfazer; gasto comum continua gasto
async function mudarTexto(b) {
  const {p, erros} = await abrir(b, '2026-11-22');
  const run = f => p.evaluate(async f => { const T = window.__T, S = T.S; S.chat = S.chat || []; await T.enviarChat(f); await new Promise(r => setTimeout(r, 600)); const d = document.createElement('div'); d.innerHTML = S.chat[S.chat.length - 1].h; return d.innerText.replace(/\s+/g, ' '); }, f);
  const est = () => p.evaluate(() => { const T = window.__T, S = T.S, f = id => S.fixos.find(x => x.id === id);
    return {orc:S.cfg.orc || {}, orcMes:S.cfg.orcMes || {}, sal:[T.valorFixo(f('rec-sal25'), '2026-12'), T.valorFixo(f('rec-sal25'), '2027-01')], net:[T.valorFixo(f('fx-internet'), '2026-12'), T.valorFixo(f('fx-internet'), '2027-01')], acadJan:(f('fx-academia').ajustes || {})['2027-01'], n:S.lanc.length}; });
  const a = await est();
  let r = await run('lazer 300 por mês'), e = await est();
  ok(e.orc.Lazer === 300 && e.n === a.n && /Pode gastar/.test(r), `"lazer 300 por mês" muda o previsto (não vira gasto) e mostra o efeito`);
  r = await run('compras 400 só em dezembro'); e = await est();
  ok((e.orcMes['2026-12'] || {}).Compras === 400 && !('Compras' in e.orc), '"compras 400 só em dezembro" muda só dezembro');
  r = await run('volta lazer para a média'); e = await est();
  ok(!('Lazer' in e.orc), '"volta lazer para a média" tira o valor');
  r = await run('salário de dezembro 3500'); e = await est();
  ok(e.sal[0] === 3500 && e.sal[1] === 3000 && e.n === a.n, `"salário de dezembro 3500" muda só a previsão de dezembro, sem lançar nada (dez ${e.sal[0]} · jan ${e.sal[1]})`);
  // duas entradas com a mesma palavra ("adiantamento"), mas só uma existe em dezembro: muda essa, sem perguntar e sem lançar gasto
  await p.evaluate(() => { window.__T.S.fixos.push({id:'tmp-plr', ativo:true, inicio:'2027-03', fim:'2027-03', tipo:'receita', desc:'PLR – adiantamento do salário', valor:900, cat:'Salário', dia:15, meio:'pix'}); });
  r = await run('salário de dezembro 3600'); e = await est();
  await p.evaluate(() => { const S = window.__T.S; S.fixos = S.fixos.filter(f => f.id !== 'tmp-plr'); });
  ok(e.sal[0] === 3600 && e.sal[1] === 3000 && e.n === a.n && !/Qual conta/.test(r), `"salário de dezembro 3600" com outra entrada parecida (só em março) muda o salário de dezembro, sem perguntar e sem lançar (dez ${e.sal[0]})`);
  r = await run('internet 110 a partir de janeiro'); e = await est();
  ok(e.net[0] === 100 && e.net[1] === 110 && e.n === a.n, `"internet 110 a partir de janeiro" muda de janeiro em diante (dez ${e.net[0]} · jan ${e.net[1]})`);
  r = await run('não tem academia em janeiro'); e = await est();
  ok(e.acadJan && e.acadJan.pular, '"não tem academia em janeiro" tira só janeiro');
  r = await run('lazer 50'); e = await est();
  ok(/De onde saiu/.test(r) && !('Lazer' in e.orc), '"lazer 50" continua sendo gasto');
  await p.evaluate(async () => { await window.__T.criarLanc({tipo:'despesa', valor:23.5, desc:'Uber', cat:'Transporte', data:window.__T.hoje(), meio:'pix', nparc:1}); }); await p.waitForTimeout(300);
  await ir(p, '#ajuda'); r = await run('corrige o último para 50');
  ok(/Uber/.test(r) && await p.evaluate(() => window.__T.S.lanc.some(l => l.desc === 'Uber' && l.valor === 50)), '"corrige o último para 50" corrige o que acabou de lançar');
  await p.locator('#chatlog [data-a="desfazerMud"]').last().click(); await p.waitForTimeout(500);
  ok(await p.evaluate(() => window.__T.S.lanc.some(l => l.desc === 'Uber' && l.valor === 23.5)), 'Desfazer volta o valor de antes');
  r = await run('apaga o último');
  ok(/Apaguei/.test(r) && await p.evaluate(() => !window.__T.S.lanc.some(l => l.desc === 'Uber')), '"apaga o último" apaga');
  // pedido que a regra não entende: a IA só traduz para uma das ações (aqui, resposta simulada)
  await p.evaluate(() => { window.__T.S.sample = {json:async () => ({acao:'projetado', cat:'Lazer', valor:250, zerar:false, media:false, mes:null, aPartir:false})}; });
  r = await run('deixa o lazer mais em conta, uns duzentos e cinquenta'); e = await est();
  await p.evaluate(() => { window.__T.S.sample = null; });
  ok(e.orc.Lazer === 250, `pela IA: "deixa o lazer mais em conta…" vira previsto de Lazer R$ 250`);
  ok(!erros.length, `mudar pelo texto: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 12) Lançamentos de um mês mostram o que foi feito naquele mês: compra no cartão de novembro (fatura de dezembro) fica em novembro;
//     parcelas (inclusive as adiantadas, com data lá na frente) ficam no mês da fatura, num grupo à parte
async function lancMes(b) {
  const {p, erros} = await abrir(b, '2026-12-08');
  const lista = m => p.evaluate(async m => { const T = window.__T, S = T.S; if (location.hash !== '#extrato') { location.hash = '#extrato'; await new Promise(r => setTimeout(r, 400)); } S.mes = m; S.filtro = {}; S.extVer = 'lanc'; T.render(); await new Promise(r => setTimeout(r, 100)); S.mes = m; T.render(); return document.querySelector('#ext-list').innerText; }, m);
  await p.evaluate(() => { const S = window.__T.S, c = S.cartoes[0].id;
    S.lanc.push({id:'tx-nov', tipo:'despesa', valor:41.11, desc:'Compra de novembro no cartão', cat:'Compras', data:'2026-11-20', mes:'2026-12', meio:'credito', cartaoId:c, nparc:1},
      {id:'tx-dez', tipo:'despesa', valor:42.22, desc:'Pix de dezembro', cat:'Compras', data:'2026-12-05', mes:'2026-12', meio:'pix', nparc:1},
      {id:'tx-p2', tipo:'despesa', valor:43.33, desc:'Parcelado antigo', cat:'Compras', data:'2026-10-25', mes:'2026-12', meio:'credito', cartaoId:c, nparc:10, parc:2, grupo:'gx'},
      {id:'tx-p5', tipo:'despesa', valor:44.44, desc:'Parcela adiantada', cat:'Compras', data:'2027-03-01', mes:'2026-12', meio:'credito', cartaoId:c, nparc:10, parc:5, grupo:'gx'}); });
  const dez = await lista('2026-12');
  const nov = await lista('2026-11'), mar = await lista('2027-03'), out = await lista('2026-10');
  ok(/Pix de dezembro/.test(dez) && !/Compra de novembro/.test(dez), 'dezembro mostra o Pix de dezembro e não a compra de novembro no cartão');
  ok(/Compra de novembro/.test(nov), 'a compra no cartão aparece em novembro, quando foi feita');
  ok(/Parcelas na fatura de dez\/26/i.test(dez) && /Parcelado antigo/.test(dez) && /Parcela adiantada/.test(dez) && /adiantada/.test(dez), 'parcelas (e a adiantada) ficam em dezembro, no grupo "Parcelas na fatura"');
  ok(!/Parcela adiantada/.test(mar) && !/Parcelado antigo/.test(out), 'a parcela adiantada não aparece em março, nem a parcela em outubro');
  ok(!erros.length, `lançamentos do mês: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 13) Lançar sozinho pelas notificações do banco: o leitor entende o texto (compra, Pix, vale, avisos ignorados);
//     o app completa o cartão, a fatura e a categoria, e junta com o que já foi lançado à mão
async function whatsFrase() {
  const url = f => require('url').pathToFileURL(require('path').join(__dirname, '..', 'app', 'lib', f)).href;
  const {lerFrase: L, ehPergunta: P} = await import(url('frase.js')), C = await import(url('categorias.js'));
  const app = require('fs').readFileSync(require('path').join(__dirname, '..', 'bolso-em-dia.html'), 'utf8');
  const lista = nome => { const m = app.match(new RegExp('const ' + nome + ' = (\\[[\\s\\S]*?\\n\\]);')); return m && JSON.stringify(Function('return ' + m[1])()); };
  ok(lista('CATS_DESP') === JSON.stringify(C.CATS_DESP) && lista('CATS_REC') === JSON.stringify(C.CATS_REC), 'as categorias do servidor (lib/categorias.js) são as mesmas do app');
  const H = '2026-12-08';
  let r = L('mercado 45 no vale', H);
  ok(r.tipo === 'despesa' && r.valor === 45 && r.meio === 'va' && r.data === H && /mercado/i.test(r.desc), `"mercado 45 no vale": ${JSON.stringify(r)}`);
  r = L('uber 23,50 ontem', H);
  ok(r.valor === 23.5 && r.data === '2026-12-07', '"ontem" e vírgula nos centavos');
  r = L('geladeira 1.200 em 10x no crédito', H);
  ok(r.valor === 1200 && r.nparc === 10 && r.meio === 'credito', '"1.200 em 10x no crédito" vira 10 parcelas no crédito');
  r = L('farmácia 30 dia 05/12', H);
  ok(r.data === '2026-12-05' && r.valor === 30, 'a data escrita manda');
  r = L('recebi 200 de reembolso', H);
  ok(r.tipo === 'receita' && r.valor === 200, '"recebi" vira entrada');
  ok(L('oi tudo bem', H) === null, 'sem valor não vira lançamento');
  ok(P('quanto posso gastar?') && P('quanto gastei de mercado') && !P('mercado 45'), 'pergunta não vira gasto');
}
async function lembretesApp(b) {
  const {p, erros} = await abrir(b, '2026-12-08');
  // um cartão que vence amanhã com compra na fatura e uma entrada fixa que cai hoje
  await p.evaluate(async () => { const T = window.__T;
    await T.put(T.COLS.cartoes, 'lemb', {nome:'Cartão Lembra', fecha:2, vence:9, limite:1000});
    await T.put(T.COLS.lanc, 'lemb1', {tipo:'despesa', valor:77, desc:'Compra X', cat:'Compras', data:'2026-12-01', mes:'2026-12', meio:'credito', cartaoId:'lemb', nparc:1});
    await T.put(T.COLS.fixos, 'lembS', {tipo:'receita', desc:'Bico fixo', valor:500, dia:8, cat:'Outras receitas', ativo:true, inicio:'2026-01'});
    await new Promise(r => setTimeout(r, 700)); T.render(); });
  await p.waitForTimeout(500);
  const L = await p.evaluate(() => window.__T.lembretesHoje().map(x => x.txt));
  ok(L.some(t => /Cartão Lembra vence amanhã/.test(t)) && L.some(t => /Bico fixo cai hoje/.test(t)), `Hoje lembra a fatura 1 dia antes e a entrada do dia (${L.join(' | ')})`);
  ok(await p.evaluate(() => { const s = document.querySelector('#lembHoje'); return !!s && !!s.querySelector('[data-a=pagarFatura][data-id=lemb]') && !!s.querySelector('[data-a=pagar][data-id=lembS]'); }), 'cada lembrete tem o botão: Já paguei e Caiu');
  await p.click('#lembHoje [data-a=pagarFatura]'); await p.waitForTimeout(300); await p.click('form[data-f=pagarFatura] [type=submit]'); await p.waitForTimeout(800);
  ok(await p.evaluate(() => { const T = window.__T, c = T.S.cartoes.find(x => x.id === 'lemb'); return T.faturaPaga(c, '2026-12') && !T.lembretesHoje().some(x => x.k === 'fatura' && x.c.id === 'lemb'); }), 'Já paguei marca a fatura paga e o lembrete some');
  await p.click('#lembHoje [data-a=pagar][data-id=lembS]'); await p.waitForTimeout(300); await p.click('form[data-f=pagar] [type=submit]'); await p.waitForTimeout(800);
  ok(await p.evaluate(() => window.__T.S.lanc.some(l => l.fixoId === 'lembS' && l.valor === 500) && !window.__T.lembretesHoje().some(x => x.k === 'entrada')), 'Caiu lança a entrada e o lembrete some');
  // respostas aos lembretes escritas (WhatsApp): o leitor entende sem valor escrito
  const {lerAcao} = await import(require('url').pathToFileURL(require('path').join(__dirname, '..', 'app', 'lib', 'frase.js')).href);
  const d = {cartoes:[{id:'nu', nome:'Nubank', fecha:3, vence:10}, {id:'az', nome:'Cartão Azul', fecha:20, vence:28}], lanc:[{cartaoId:'nu', mes:'2026-12', valor:100, tipo:'despesa'}], fixos:[{id:'s', tipo:'receita', desc:'Salário Levi', valor:3000, dia:5}], config:{cartaoPrincipal:'nu'}};
  const a1 = lerAcao('paguei a fatura do nubank', d, '2026-12-09'), a2 = lerAcao('Caiu o salário', d, '2026-12-09'), a3 = lerAcao('recebi 300 de freela', d, '2026-12-09'), a4 = lerAcao('paguei a fatura azul', d, '2026-12-09');
  ok(a1 && a1.acao === 'fatura' && a1.cid === 'nu' && a1.v === 100 && a1.m === '2026-12', '"paguei a fatura do nubank" acha a fatura aberta');
  ok(a2 && a2.acao === 'lanc' && a2.valor === 3000 && a2.fixoId === 's' && a2.tipo === 'receita', '"caiu o salário" vira a entrada da conta fixa');
  ok(a3 === null && a4 && a4.acao === 'nada', 'com valor continua lançamento comum; fatura sem compras não é marcada');
  ok(!erros.length, 'sem erro na página: ' + erros.join(' | ')); await p.close();
}
async function arquivoLanc(b) {
  const {p, erros} = await abrir(b, '2026-12-08');
  // a IA (de mentira, no teste) lê um cupom no crédito e um Pix recebido; nada é gravado antes do Lançar
  await p.evaluate(() => { const T = window.__T; T.S._pedidos = []; T.S.sample = {json:async (pr, o) => { T.S._pedidos.push({tipo:o && o.images && o.images[0] && o.images[0].type, pr}); return {itens:[{tipo:'despesa', valor:'87,40', desc:'Supermercado Bom Preço', data:'2026-12-07', meio:'credito', final:'', parcelas:1}, {tipo:'receita', valor:150, desc:'Pix de Fulana', data:'2026-12-08', meio:'pix'}]}; }, limits:async () => ({images:true})}; });
  const n0 = await p.evaluate(() => window.__T.S.lanc.length);
  await p.evaluate(async () => { const b = new Blob([new Uint8Array([137, 80, 78, 71])], {type:'image/png'}); await window.__T.lerArquivoLanc(new File([b], 'cupom.png', {type:'image/png'})); });
  await p.waitForTimeout(400);
  const v = await p.evaluate(() => ({n:window.__T.S.lanc.length, txt:(document.querySelector('#chatlog') || {}).innerText || '', bt:!!document.querySelector('#chatlog [data-a=arqLancar]'), anexo:!!document.querySelector('label.arq input[data-arq]')}));
  ok(v.anexo, 'o Lançar tem o botão de mandar foto, print ou PDF');
  ok(v.n === n0 && v.bt && /87,40/.test(v.txt) && /Supermercado/.test(v.txt) && /150,00/.test(v.txt), `mostra o que entendeu e não grava antes do Lançar (${v.txt.slice(0, 120).replace(/\n/g, ' ')})`);
  await p.click('#chatlog [data-a=arqLancar]'); await p.waitForTimeout(800);
  const g = await p.evaluate(() => { const T = window.__T, c = T.cartaoPrincipal(), a = T.S.lanc.find(l => l.desc === 'Supermercado Bom Preço'), r = T.S.lanc.find(l => l.desc === 'Pix de Fulana');
    return {a:!!a && a.valor === 87.4 && a.cartaoId === c.id && a.meio === 'credito' && a.mes === T.mesFatura('2026-12-07', c) && a.cat === 'Mercado', r:!!r && r.tipo === 'receita' && r.valor === 150, txt:document.querySelector('#chatlog').innerText}; });
  ok(g.a && g.r && /Lançado/.test(g.txt) && /Desfazer/.test(g.txt), `Lançar grava no cartão principal (fatura certa, Mercado) e a entrada do Pix, com Desfazer (${JSON.stringify({a:g.a, r:g.r})})`);
  // o mesmo comprovante de novo: avisa que parece já lançado e vem desmarcado
  await p.evaluate(async () => { await window.__T.lerArquivoLanc(new File([new Blob(['x'], {type:'image/png'})], 'cupom.png', {type:'image/png'})); }); await p.waitForTimeout(300);
  ok(await p.evaluate(() => /Parece já lançado/.test(document.querySelector('#chatlog').innerText) && [...document.querySelectorAll('#chatlog [data-arqsel]')].every(x => !x.checked)), 'o mesmo comprovante de novo vem desmarcado ("parece já lançado")');
  await p.click('#chatlog [data-a=arqNao]'); await p.waitForTimeout(200);
  // PDF: vai como PDF para a IA; grande demais é recusado sem chamar a IA
  const k0 = await p.evaluate(() => window.__T.S._pedidos.length);
  await p.evaluate(async () => { await window.__T.lerArquivoLanc(new File([new Uint8Array(5e6)], 'fatura.pdf', {type:'application/pdf'})); }); await p.waitForTimeout(200);
  await p.evaluate(async () => { await window.__T.lerArquivoLanc(new File([new Blob(['%PDF-1.4'])], 'comprovante.pdf', {type:'application/pdf'})); }); await p.waitForTimeout(300);
  const pd = await p.evaluate(() => window.__T.S._pedidos.slice(-1)[0]);
  ok(await p.evaluate(k0 => window.__T.S._pedidos.length === k0 + 1, k0) && pd.tipo === 'application/pdf' && /cupom fiscal/.test(pd.pr), 'PDF vai para a IA como PDF; PDF grande demais é recusado antes');
  await p.click('#chatlog [data-a=arqNao]').catch(() => {}); await p.evaluate(() => window.__T.closeSheet && window.__T.closeSheet()); await p.waitForTimeout(200);
  // compartilhar uma foto do celular: o service worker guardou o arquivo; o app abre o Lançar e lê
  await p.evaluate(() => { const T = window.__T, store = {'/__compartilhado':{b:new Blob(['x'], {type:'image/jpeg'}), n:'comprovante%20pix.jpg'}};
    Object.defineProperty(window, 'caches', {configurable:true, value:{open:async () => ({match:async k => store[k] ? new Response(store[k].b, {headers:{'content-type':'image/jpeg', 'x-nome':store[k].n}}) : undefined, delete:async k => delete store[k]})}});
    T.S._pedidos = []; T.S.sample.json = async (pr, o) => { T.S._pedidos.push(o.images[0].name); return {itens:[{tipo:'despesa', valor:33, desc:'Padaria Sol', data:'2026-12-08', meio:'pix'}]}; }; T.S.compArq = true; });
  await p.evaluate(() => window.__T.abrirArquivoCompartilhado()); await p.waitForTimeout(900);
  ok(await p.evaluate(() => /Padaria Sol/.test((document.querySelector('#chatlog') || {}).innerText || '') && !!document.querySelector('#chatlog [data-a=arqLancar]') && !window.__T.S.lanc.some(l => l.desc === 'Padaria Sol')), 'foto compartilhada pelo celular abre o Lançar, lê e espera o Lançar');
  ok(!erros.length, 'sem erro na página: ' + erros.join(' | ')); await p.close();
}
async function repetidosRitmo(b) {
  const {p, erros} = await abrir(b, '2026-12-08');
  await p.evaluate(async () => { const T = window.__T;
    for (const [m, d] of [['2026-09', 27], ['2026-10', 27], ['2026-11', 27]]) { await T.criarLanc({tipo:'despesa', valor:54.9, desc:'Clube do Livro Ler Mais', cat:'Outros', data:`${m}-${d}`, meio:'pix', nparc:1}); await T.criarLanc({tipo:'despesa', valor:120, desc:'Estacionamento Centro', cat:'Transporte', data:`${m}-19`, meio:'pix', nparc:1}); }
    for (const m of ['2026-09', '2026-10', '2026-11']) await T.criarLanc({tipo:'despesa', valor:400, desc:'Lazer', cat:'Lazer', data:`${m}-05`, meio:'pix', nparc:1});
    await T.criarLanc({tipo:'despesa', valor:10, desc:'Loja Qualquer', cat:'Compras', data:'2026-11-03', meio:'pix', nparc:1});
    await new Promise(r => setTimeout(r, 600)); });
  const R = await p.evaluate(() => window.__T.repetidos().map(x => x.desc));
  ok(R.includes('Clube do Livro Ler Mais') && R.includes('Estacionamento Centro') && !R.includes('Loja Qualquer') && !R.includes('Lazer'), `acha os gastos que se repetem todo mês (${R.join(', ')})`);
  await p.evaluate(() => { location.hash = '#fixos'; }); await p.waitForTimeout(600);
  ok(await p.evaluate(() => !!document.querySelector('#repetidos [data-a=repSim]')), 'Contas fixas mostra "Achamos gastos que se repetem" com Sim / Não é');
  await p.evaluate(() => [...document.querySelectorAll('#repetidos [data-a=repSim]')].find(b => b.closest('div').parentElement.innerText.includes('Clube')).click()); await p.waitForTimeout(800);
  const f = await p.evaluate(() => { const T = window.__T, fx = T.S.fixos.find(x => x.desc === 'Clube do Livro Ler Mais'); return {fx:!!fx && fx.valor === 54.9 && fx.dia === 27, ligado:T.S.lanc.some(l => l.desc === 'Clube do Livro Ler Mais' && l.data === '2026-11-27' && l.fixoId === (fx && fx.id)), some:!T.repetidos().some(x => /Clube/.test(x.desc))}; });
  ok(f.fx && f.ligado && f.some, `"Sim, todo mês" vira conta fixa (valor e dia) e sai da lista (${JSON.stringify(f)})`);
  await p.evaluate(() => document.querySelector('#repetidos [data-a=repNao]').click()); await p.waitForTimeout(700);
  ok(await p.evaluate(() => !window.__T.repetidos().some(x => /Estacionamento/.test(x.desc)) && !window.__T.S.fixos.some(x => /Estacionamento/.test(x.desc))), '"Não é" não pergunta mais e não cria nada');
  ok(await p.evaluate(() => { const T = window.__T; return T.ritmoDia(400, 700, '2026-12') === 15 && T.ritmoDia(100, 700, '2026-12') === null && T.ritmoDia(800, 700, '2026-12') === null; }), 'no ritmo de agora: R$ 400 em 8 dias passa de R$ 700 no dia 15; devagar ou já passou não avisa');
  ok(!erros.length, 'sem erro na página: ' + erros.join(' | ')); await p.close();
}
// De onde sai cada item do plano: a mesma conta em Hoje, Guia, Mês, Ano, vale e lembrete; rateio por linha; vale que falta passa para a conta
async function origemDosItens(b) {
  const {p, erros} = await abrir(b, '2026-12-10');
  await p.evaluate(async () => { const T = window.__T, c = T.S.cartoes[0].id; await T.put(T.COLS.objs, 'obj-serra', {nome:'Férias na serra (05/12 a 04/01)', tipo:'viagem', alvo:'2026-12', status:'ativo', movs:[], passos:[], itens:[
      {id:'c', cat:'Comida', prev:1000, meio:'va', quando:'todo dia'}, {id:'g', cat:'Gasolina', prev:600}, {id:'h', cat:'Hotel', prev:900, meio:'cc:' + c, quando:'20/12'}, {id:'t', cat:'Trilha', prev:200, quando:'02/01'}]});
    await T.saveCfg({saldoVA:{v:5000, d:T.hoje(), em:new Date().toISOString()}}); }); await p.waitForTimeout(700);
  const conf = () => p.evaluate(() => { const T = window.__T, o = T.S.objs.find(x => x.id === 'obj-serra'), G = T.origemPlano(o), s = fn => G.filter(fn).reduce((a, g) => a + g.v, 0), dif = [];
    T.fluxo().slice(0, 4).forEach(({m}) => { const x = T.planosDoMes(m).find(y => y.o && y.o.id === o.id) || {}, c = s(g => g.f === '' && g.m === m), v = s(g => g.f === 'vale' && g.m === m), k = s(g => /^cc:/.test(g.f) && g.m === m); if (Math.abs(c - (x.conta || 0)) > 0.02 || Math.abs(v - (x.vale || 0)) > 0.02 || Math.abs(k - (x.cred || 0)) > 0.02) dif.push([m, c, x.conta, v, x.vale, k, x.cred].join(' ')); });
    const om = T.origemMes(), R = T.objResumo(o), vv = T.valeViagem(o); return {dif, tot:s(() => 1), resta:T.objRestante(o), fontes:Object.values(R.porFonte).reduce((a, v) => a + v, 0), mes:om.slice(0, -1).reduce((a, r) => a + r.v, 0) - om[om.length - 1].v, item:id => 0, c:G.filter(g => g.iid === 'c').reduce((a, g) => { a[g.f || 'conta'] = (a[g.f || 'conta'] || 0) + g.v; return a; }, {}), auto:s(g => g.auto), falta:vv ? vv.falta : 0, fim:T.fluxo().slice(0, 3).map(x => x.livre)}; });
  const okk = r => !r.dif.length && Math.abs(r.tot - r.resta) < 0.05 && Math.abs(r.fontes - r.resta) < 0.05 && Math.abs(r.mes) < 0.05;
  const r0 = await conf(); ok(okk(r0) && !r0.auto, `de onde sai: a soma das fontes é o ainda previsto, e cada mês bate com o Mês e o Ano (${JSON.stringify(r0.dif)})`);
  await ir(p, '#inicio'); await p.waitForTimeout(500);
  const hj = await p.evaluate(() => { const T = window.__T, o = T.S.objs.find(x => x.id === 'obj-serra'), n = e => +e.innerText.replace(/[^\d]/g, ''), box = document.querySelector('.plF[data-o=obj-serra]'); box.querySelectorAll('details').forEach(d => { d.open = true; });
    const linhas = [...box.querySelectorAll('.li .am')].reduce((a, e) => a + n(e), 0), dez = T.origemPlano(o).filter(g => g.mc === '2026-12').reduce((a, g) => a + g.v, 0); return {linhas, dez:Math.round(dez), t:box.innerText, og:document.querySelector('#origMes').innerText, vh:document.querySelector('#vhOrig').innerText}; });
  ok(hj.linhas === hj.dez && /sai do vale/.test(hj.t) && /da conta|do salário/.test(hj.t) && /fatura/.test(hj.t) && !/Trilha/.test(hj.t) && /Trilha|jan\/27/.test(hj.vh), `Hoje: cada item da viagem que sai em dezembro na lista, com a fonte, e as linhas somam (${hj.linhas} = ${hj.dez})`);
  ok(await p.evaluate(() => { const n = (sel, t) => [...document.querySelectorAll(sel + ' .kc > *')].filter(e => e.innerText.includes(t)).map(e => Math.abs(+e.querySelector('.num').dataset.k)); const v = n('#viagemHoje', 'Ainda previsto'); return v.length >= 1 && new Set(v).size === 1; }), 'o "Ainda previsto" é o mesmo número nos dois quadros da viagem');
  // rateio na tela: Comida 1.000 → 600 do vale e o resto da conta
  await p.evaluate(() => { const b = document.createElement('button'); b.dataset.a = 'rateio'; b.dataset.o = 'obj-serra'; b.dataset.i = 'c'; document.body.appendChild(b); b.click(); b.remove(); }); await p.waitForTimeout(500);
  const tot = await p.evaluate(() => +document.querySelector('form[data-f=rateio] [name=tot]').value);
  await p.fill('form[data-f=rateio] [data-rt="va"]', String(tot * 0.6).replace('.', ',')); await p.fill('form[data-f=rateio] [data-rt=""]', String(tot * 0.4).replace('.', ','));
  ok(/fecha com o previsto/.test(await p.innerText('#rtSoma')), 'rateio: a ficha soma na hora e diz se fecha com o previsto');
  await p.click('form[data-f=rateio] button[type=submit]'); await p.waitForTimeout(900);
  const r1 = await conf(); ok(okk(r1) && Math.abs(r1.c.vale - tot * 0.6) < 0.05 && Math.abs(r1.c.conta - tot * 0.4) < 0.05 && Math.abs(r0.fim[0] + r0.fim[1] - r1.fim[0] - r1.fim[1]) > 1, `rateio vale + conta muda Hoje, Mês e Ano juntos (vale ${Math.round(r1.c.vale)}, conta ${Math.round(r1.c.conta)})`);
  // gasto na conta desconta da parte da conta, a do vale fica
  await p.evaluate(async () => { const T = window.__T; await T.criarLanc({tipo:'despesa', valor:100, desc:'Jantar', cat:'Viagens', data:T.hoje(), meio:'pix', nparc:1, objId:'obj-serra', objItem:'c'}); T.render(); }); await p.waitForTimeout(700);
  const r2 = await conf(); ok(okk(r2) && Math.abs(r2.c.conta / r2.c.vale - (tot * 0.4 - 100) / (tot * 0.6)) < 0.001, `gasto na conta desconta só da parte da conta (${Math.round(r2.c.conta)} e ${Math.round(r2.c.vale)})`);
  // vale curto: o que ele não cobre sai da conta na projeção; ou vai para o cartão, se a pessoa quiser
  await p.evaluate(async () => { const T = window.__T, v = T.S.objs.find(x => x.id === 'obj-serra'), {id, ...x} = v; await T.put(T.COLS.objs, id, {...x, itens:x.itens.map(i => { const n = {...i}; delete n.rateio; return n; })}); await T.saveCfg({saldoVA:{v:50, d:T.hoje(), em:new Date().toISOString()}}); T.render(); }); await p.waitForTimeout(800);
  const r3 = await conf(); ok(okk(r3) && r3.falta > 1 && Math.abs(r3.auto - r3.falta) < 0.05 && r3.c.conta > 1, `vale que não alcança a data: ${Math.round(r3.falta)} passam para a conta em todas as telas`);
  await p.evaluate(() => { const b = document.createElement('button'); b.dataset.a = 'objGuia'; b.dataset.id = 'obj-serra'; document.body.appendChild(b); b.click(); b.remove(); }); await p.waitForTimeout(500);
  ok(await p.locator('#vgOrig').count() === 1 && /o vale não cobre/.test(await p.innerText('#vgOrig')) && await p.evaluate(() => { const n = e => +e.textContent.replace(/\D/g, ''), so = L => L.reduce((a, e) => a + n(e), 0), G = [...document.querySelectorAll('#vgOrig .gor')]; return G.length > 1 && G.every(g => { const t = n(g.querySelector('.row .num')); return so([...g.querySelectorAll('.cxs .num')]) === t && so([...g.querySelectorAll('.ln .num')]) === t; }) && so(G.map(g => g.querySelector('.row .num'))) === n(document.querySelector('#vgOrig .lsh .num')); }), 'Guia › De onde: cada fonte soma os meses e os itens dela, e as fontes somam o total');
  await p.click('#sheet .gi-toca'); await p.waitForTimeout(300); ok(await p.locator('#sheet .gi-orig').count() === 1, 'a linha do Guia diz de onde ela sai'); await p.click('#sheet .sh-body [data-a=objGuia]'); await p.waitForTimeout(400);
  await p.click('#sheet #vgOrig [data-a=faltaVale]'); await p.waitForTimeout(900);
  const r4 = await conf(); ok(okk(r4) && !(r4.c.conta > 0.05) && Math.abs(r4.auto - r4.falta) < 0.05, 'o que o vale não cobre vai para o cartão quando a pessoa escolhe');
  ok(!erros.length, 'de onde sai cada item: sem erro na página ' + erros.join(' | ')); await p.close();
}
// Toda tela que troca de mês tem o botão de voltar para o mês atual, só quando está em outro mês
async function voltarMesAtual(b) {
  const {p, erros} = await abrir(b, '2026-12-10');
  const vai = async (h, abas) => { for (const ab of abas || [null]) { await p.evaluate(([x, a]) => { const T = window.__T; T.S.calMes = null; T.S.anoSel = null; if (a) T.S.contasAba = a; location.hash = x; T.render(); }, [h, ab]); await p.waitForTimeout(400);
      const nome = h + (ab ? ' ' + ab : ''), rot = () => p.evaluate(() => (document.querySelector('main .mesnav-l, main .mesz span, #anoGrafico [aria-pressed=true]') || {}).innerText), nb = () => p.locator('main .vmes').count(), r0 = await rot(), n0 = await nb();
      for (let i = 0; i < 2; i++) { if (h === '#planos') await p.locator('#anoGrafico button').nth(i + 2).click(); else await p.locator('main .mesnav button[data-d="1"], main .mesz button[data-d="1"]').first().click(); await p.waitForTimeout(250); }
      const r1 = await rot(), n1 = await nb(), larg = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (n1) await p.locator('main .vmes').click(); await p.waitForTimeout(300);
      ok(!!r0 && n0 === 0 && r1 !== r0 && n1 === 1 && larg <= 0 && await rot() === r0 && await nb() === 0, `${nome}: em outro mês aparece "Voltar para…", e ele volta para o atual`); } };
  await vai('#contas', ['contas', 'calendario', 'gastos', 'cartoes']); await vai('#planos');
  const hs = await p.evaluate(async () => { const r = []; for (const v of ['mes', 'extrato', 'anual', 'carteiras', 'planejamento', 'analise', 'fixos', 'cartoes', 'dividas', 'relatorios', 'categorias', 'limites', 'orcamento']) { location.hash = '#' + v; await new Promise(z => setTimeout(z, 250)); if (window.__T.S.view === v && document.querySelector('main .mesnav')) r.push('#' + v); } return r; });
  ok(['#mes', '#extrato', '#anual', '#carteiras', '#planejamento'].every(h => hs.includes(h)), `telas com troca de mês: ${hs.join(' ')}`);
  for (const h of hs) await vai(h);
  // Planejamento com mudança sem salvar: pergunta antes de voltar
  await p.evaluate(() => { const T = window.__T; T.S.plMes = '2027-02'; location.hash = '#planejamento'; T.render(); }); await p.waitForTimeout(400); await p.evaluate(() => { window.__T.S.plEd = {Lazer:10}; window.__q = 0; window.confirm = () => { window.__q++; return false; }; document.querySelector('main .vmes').click(); });
  ok(await p.evaluate(() => window.__q === 1 && window.__T.S.plMes === '2027-02'), 'Planejamento com mudança sem salvar: pergunta antes de voltar');
  ok(!erros.length, 'voltar para o mês atual: sem erro na página ' + erros.join(' | ')); await p.close();
}
// Viagem: em que mês e dia sai cada coisa, com a data marcada na hora; tudo segue o dia marcado
async function quandoCadaItem(b) {
  const {p, erros} = await abrir(b, '2026-12-10');
  await p.evaluate(async () => { const T = window.__T, c = T.S.cartoes[0].id; await T.put(T.COLS.objs, 'obj-serra', {nome:'Férias na serra (05/12 a 04/01)', tipo:'viagem', alvo:'2026-12', status:'ativo', movs:[], passos:[], itens:[
      {id:'r', cat:'Roupas', prev:1000, quando:'06/12'}, {id:'x', cat:'Extras', prev:300, quando:'quando precisar'}, {id:'o', cat:'Ônibus', prev:100, quando:'até 01/12'}, {id:'i', cat:'Imprevistos', prev:150, quando:'só se precisar'}, {id:'g', cat:'Gasolina', prev:600, quando:'todo dia'}, {id:'t', cat:'Trilha', prev:200, quando:'02/01'}, {id:'m', cat:'Mala', prev:400, quando:'comprar em janeiro'}]});
    await T.put(T.COLS.objs, 'obj-foz', {nome:'Viagem ao sul', tipo:'viagem', alvo:'2027-06', status:'ativo', movs:[], passos:[], itens:[{id:'p', cat:'Passagens', prev:1600, quando:'comprar em março'}, {id:'h', cat:'Hotel (17 a 21/06)', prev:900, quando:'reservar em abril; pagar na chegada'}]});
    await T.criarLanc({tipo:'despesa', valor:300, desc:'Blusa', cat:'Viagens', data:'2026-12-06', meio:'pix', nparc:1, objId:'obj-serra', objItem:'r'}); }); await p.waitForTimeout(700);
  const le = id => p.evaluate(id => { const T = window.__T, o = T.S.objs.find(x => x.id === id), Q = T.quandoPlano(o), L = Q.meses.flatMap(g => g.L.map(y => ({i:y.it.id, m:g.m, v:y.v, d:y.ds}))); return {L, sem:Q.sem.map(y => [y.it.id, y.sd].join(':')).sort().join(' '), soma:Q.meses.reduce((a, g) => a + g.v, 0) + Q.sem.reduce((a, y) => a + y.v, 0), resta:T.objRestante(o), conta:T.origemPlano(o).reduce((a, g) => { const k = g.iid + g.mc; a[k] = (a[k] || 0) + g.v; return a; }, {})}; }, id);
  const s0 = await le('obj-serra'), f0 = await le('obj-foz');
  ok(s0.sem === 'o:passou r:passou x:sem' && Math.abs(s0.soma - s0.resta) < 0.05 && s0.L.some(y => y.i === 't' && y.d.join() === '2027-01-02') && s0.L.filter(y => y.i === 'm').every(y => y.m === '2027-01'), `quando cada coisa sai: por mês e dia, soma o ainda previsto; pede o dia do que passou ou não tem (${s0.sem})`);
  ok(f0.L.find(y => y.i === 'p').m === '2027-03' && f0.L.find(y => y.i === 'h').d.join() === '2027-06-17', '"comprar em março" sai em março e "pagar na chegada" no primeiro dia');
  const abre = (a, i) => p.evaluate(([a, i]) => { const b = document.createElement('button'); b.dataset.a = a; b.dataset.o = 'obj-serra'; b.dataset.id = 'obj-serra'; if (i) b.dataset.i = i; document.body.appendChild(b); b.click(); b.remove(); }, [a, i]);
  await abre('objGuia'); await p.waitForTimeout(500);
  const som = await p.evaluate(() => { const n = e => +e.textContent.replace(/[^\d]/g, ''), g = [...document.querySelectorAll('#vgQuando .vgq-g')], t = x => n(x.querySelector('.lsh .num')); return g.length > 1 && g.every(x => [...x.querySelectorAll('.ln .lv .num')].reduce((a, e) => a + n(e), 0) === t(x)) && g.reduce((a, x) => a + t(x), 0) === n(document.querySelector('#vgQuando .vgq-t .num')); });
  ok(som && /3 itens sem dia/.test(await p.innerText('#vgQuando')), 'Guia: cada mês soma as linhas dele e o total soma os meses');
  // dois dias, com o valor de cada um
  await p.click('#vgQuando [data-a=diaItem][data-i=r]'); await p.waitForTimeout(500); await p.click('[data-a=diaMais]');
  const põe = async (n, d, v) => { await p.locator('[data-dqd]').nth(n).fill(d); await p.locator('[data-dqv]').nth(n).fill(v); };
  await põe(0, '2026-12-01', '500'); await põe(1, '2027-01-03', '150'); await p.click('form[data-f=diaItem] button[type=submit]'); await p.waitForTimeout(400);
  ok(await p.locator('form[data-f=diaItem]').count() === 1, 'dia que já passou não é aceito'); await põe(0, '2026-12-20', '500'); await p.click('form[data-f=diaItem] button[type=submit]'); await p.waitForTimeout(900);
  const s1 = await le('obj-serra'), R = s1.L.filter(y => y.i === 'r').map(y => `${y.d.join()}=${Math.round(y.v)}`).join(' ');
  const cal = await p.evaluate(() => { const T = window.__T, d = (m, k) => T.itensMes(m).G.filter(x => x.o && x.o.id === 'obj-serra' && x.dia === k && /Roupas/.test(x.desc)).reduce((a, x) => a + x.valor, 0); return [d('2026-12', 20), d('2027-01', 3)].map(Math.round).join(); });
  ok(R === '2026-12-20=500 2027-01-03=150' && cal === '500,150' && Math.abs(s1.conta['r2026-12'] - 500) < 0.01 && Math.abs(s1.soma - s1.resta) < 0.05 && s1.sem === 'o:passou x:sem', `marcar dois dias: a lista, o calendário e a projeção seguem (${R}; calendário ${cal})`);
  // um mês, sem dia certo
  await abre('diaItem', 'x'); await p.waitForTimeout(400); await p.selectOption('#dq-q', 'mes'); await p.fill('form[data-f=diaItem] [name=m]', '2027-01'); await p.click('form[data-f=diaItem] button[type=submit]'); await p.waitForTimeout(900);
  const s2 = await le('obj-serra'); ok(s2.sem === 'o:passou' && s2.L.filter(y => y.i === 'x').every(y => y.m === '2027-01') && Math.abs(s2.conta['x2027-01'] - 300) < 0.01, 'marcar só o mês: sai naquele mês');
  // comprou no dia: desconta do que estava marcado e o outro dia fica
  await p.evaluate(async () => { const T = window.__T; await T.criarLanc({tipo:'despesa', valor:500, desc:'Vestido', cat:'Viagens', data:T.hoje(), meio:'pix', nparc:1, objId:'obj-serra', objItem:'r'}); T.render(); }); await p.waitForTimeout(600);
  const s3 = await le('obj-serra'); ok(Math.abs(s3.L.filter(y => y.i === 'r').reduce((a, y) => a + y.v, 0) - 150) < 0.05, 'o que comprar desconta do valor marcado');
  // Editar o plano sem mexer no "quando" mantém o dia marcado
  await abre('editObj'); await p.waitForTimeout(500); await p.click('form[data-f=obj] button[type=submit]'); await p.waitForTimeout(900);
  ok(await p.evaluate(() => { const i = window.__T.S.objs.find(x => x.id === 'obj-serra').itens.find(x => x.id === 'r'); return i.qd && i.qd.ds.length === 2 && i.quando === '20/12 e 03/01'; }), 'Editar a viagem mantém o dia marcado');
  ok(!erros.length, 'quando cada coisa sai: sem erro na página ' + erros.join(' | ')); await p.close();
}
// Nenhum mês e nenhum dia negativo: quando falta e não há de onde tirar, o app pergunta de onde vai sair, e cada saída resolve de verdade
async function deOndeSai(b) {
  const novo = async () => { const p = await b.newPage({viewport:{width:390, height:844}}); await p.addInitScript(() => localStorage.setItem('bolso:anim', '0')); await p.clock.setFixedTime(new Date('2026-12-08T10:00:00')); await p.goto(ARQ); await p.waitForTimeout(5500); return p; };
  const p = await novo(), erros = []; p.on('pageerror', e => erros.push(e.message));
  ok(await p.evaluate(() => { const T = window.__T, R = T.ritmar([100, 60, -5, 500, 480], 200), dia = R.dia, sd = [100, 60, -5, 500, 480]; let g = 0; const a = dia.map((v, i) => sd[i] - (g += v));
    const S2 = T.ritmar([300, 300, 300], 90), Z = T.ritmar([50, 40, 30, 900], 300); let z = 0; return a.filter((v, i) => i !== 2).every(v => v > -0.01) && dia[0] === 0 && Math.abs(g - 200) < 0.01 && S2.partes.length === 1 && S2.dia.every(v => v === 30) && Z.dia.every((v, i) => (z += v) <= [50, 40, 30, 900][i] + 0.01) && Math.abs(z - 300) < 0.01; }), 'ritmo por dia: divide igual quando dá; quando aperta, gasta menos até o dinheiro entrar e nenhum dia fica negativo');
  ok(await p.evaluate(() => !window.__T.primeiraFalta() && !document.querySelector('#cobrirHoje')), 'sem falta, o app não pergunta nada');
  // aluguel no dia 5 e pouco saldo: a conta não aguenta até o dia 10
  const cena = async q => { await q.evaluate(async () => { const T = window.__T, fx = async (id, d) => { const {id:_, ...x} = T.S.fixos.find(f => f.id === id); await T.put(T.COLS.fixos, id, {...x, ...d}); };
    await fx('fx-aluguel', {dia:5, valor:1900}); await fx('rec-sal25', {valor:2300}); await fx('rec-bonus', {valor:200}); await fx('fx-carro', {ajustes:{}});
    for (const o of T.S.objs.slice()) { const {id, ...x} = o; await T.put(T.COLS.objs, id, {...x, status:'concluido'}); } await T.put(T.COLS.objs, 'geladeira', {nome:'Geladeira', tipo:'compra', alvo:'2027-03', itens:[{id:'g1', cat:'Geladeira', prev:200}], movs:[], status:'ativo'}); await T.saveCfg({saldo:{v:2500, d:'2026-12-01', em:'2026-12-01T10:00:00.000Z'}}); }); await q.waitForTimeout(700); await q.evaluate(() => { location.hash = '#inicio'; window.__T.render(); }); await q.waitForTimeout(500); };
  await cena(p);
  const r = await p.evaluate(() => { const T = window.__T, f = T.primeiraFalta(); if (!f) return null; const antes = JSON.stringify([T.S.cfg, T.S.objs, T.S.fixos]), R = T.opcoesCobrir(f.m);
    return {m:f.m, tipo:f.tipo, dia:f.dia, v:f.v, igual:JSON.stringify([T.S.cfg, T.S.objs, T.S.fixos]) === antes, de_novo:(T.faltaMes(f.m) || {}).v, ops:R.ops.map(o => ({k:o.k, t:o.t, v:o.v, ok:T.comMudanca(o.w, () => { const x = T.faltaMes(f.m), lm = T.linhaMes(f.m); return (!x || x.duro < 1) && Object.values(lm.saldoD).every(v => v > -0.51); })})), botao:!!document.querySelector('#cobrirHoje')}; });
  ok(r && r.tipo === 'dia' && r.botao, `dia que a conta não aguenta: a Hoje pergunta de onde vai sair (${r && `${r.m}, dia ${r.dia}, ${Math.round(r.v)}`})`);
  ok(r && r.igual && r.de_novo === r.v, 'testar as saídas não grava nem muda nada');
  ok(r && ['dia', 'cartao'].every(k => r.ops.some(o => o.k === k && o.v < 1)) && r.ops.filter(o => o.v < 1).every(o => o.ok), `as saídas que dizem "Resolve" resolvem, sem nenhum dia negativo: ${r && r.ops.map(o => `${o.t} (${Math.round(o.v)})`).join(' | ')}`);
  await p.evaluate(() => document.querySelector('#cobrirHoje').click()); await p.waitForTimeout(900);
  const i = r ? r.ops.findIndex(o => o.k === 'dia') : 0; await p.click(`.cobop[data-i="${i}"]`); await p.waitForTimeout(1500);
  ok(await p.evaluate(m => !((window.__T.faltaMes(m) || {}).duro >= 1) && /fecha/.test(document.querySelector('#cobrir-b').innerText), r.m), 'escolher a saída grava e a ficha confirma que o mês fecha');
  await p.click('[data-a=cobreDesfaz]'); await p.waitForTimeout(1500);
  ok(await p.evaluate(x => Math.abs((window.__T.faltaMes(x.m) || {}).v - x.v) < 0.05, r), 'Desfazer volta como estava');
  // gastar menos por dia: num mês em que só o dia a dia estoura antes do dinheiro entrar
  const rit = await p.evaluate(async () => { const T = window.__T; const poe = async v => { await T.saveCfg({saldo:{v, d:'2026-12-01', em:'2026-12-01T10:00:00.000Z'}}); T.render(); await new Promise(z => setTimeout(z, 400)); }; await poe(2500 + T.faltaMes('2026-12').v - 20); const f = T.faltaMes('2026-12'), R = f && T.opcoesCobrir('2026-12'), o = R && R.ops.find(k => k.k === 'ritmo'); if (!o) return {f:f && f.v, ops:R && R.ops.map(k => k.t)};
    const fim = T.fluxo()[0].livre; return {f:f.v, v:o.v, sub:o.sub, x:T.comMudanca(o.w, () => ({fim:T.fluxo()[0].livre, neg:Object.values(T.linhaMes('2026-12').saldoD).filter(v => v < -0.51).length, cred:T.linhaMes('2026-12').usoP.cred})), fim}; });
  ok(rit.x && rit.v < 1 && rit.x.neg === 0 && rit.x.cred < 0.5 && Math.abs(rit.x.fim - rit.fim) < 0.05, `gastar menos por dia até o dinheiro entrar resolve sem mudar o total do mês (${rit.sub || JSON.stringify(rit)})`);
  // mês que não fecha, sem cartão: compra grande
  await p.evaluate(async () => { const T = window.__T; await T.put(T.COLS.objs, 'geladeira', {nome:'Geladeira', tipo:'compra', alvo:'2027-03', itens:[{id:'g1', cat:'Geladeira', prev:8000}], movs:[], status:'ativo'}); await T.saveCfg({saldo:{v:4000, d:'2026-12-01', em:'2026-12-01T10:00:00.000Z'}}); }); await p.waitForTimeout(900);
  const g = await p.evaluate(() => { const T = window.__T, f = T.faltaMes('2027-03'), R = f && T.opcoesCobrir('2027-03'); return {t:f && f.tipo, v:f && f.duro, livre:T.fluxo().find(x => x.m === '2027-03').livre, ops:R && R.ops.map(o => ({k:o.k, t:o.t, v:o.v, nova:o.nova}))}; });
  ok(g.t === 'mes' && g.livre < -1 && g.v >= -g.livre - 1 && g.ops.some(o => o.k === 'adiar' && !o.nova), `mês que não fecha: oferece adiar a compra para o primeiro mês em que cabe (${JSON.stringify(g.ops)})`);
  for (const h of ['#contas', '#planos']) { await p.evaluate(x => { const T = window.__T; T.S.anoSel = '2027-03'; T.S.calMes = '2027-03'; T.S.contasAba = 'contas'; location.hash = x; T.render(); }, h); await p.waitForTimeout(600); ok(await p.locator('.faltaM [data-a=cobrir]').count() >= 1, `${h}: o mês que falta tem o botão De onde vai sair?`); }
  await p.click('.faltaM [data-a=cobrir]'); await p.waitForTimeout(900); await p.fill('form[data-f=cobreEntra] [name=v]', '12000'); await p.click('form[data-f=cobreEntra] button[type=submit]'); await p.waitForTimeout(1500);
  ok(await p.evaluate(() => !window.__T.faltaMes('2027-03') || window.__T.faltaMes('2027-03').duro < 1), 'dinheiro a mais previsto entra na conta do mês e cobre a falta');
  ok(!erros.length, 'de onde vai sair: sem erro na página ' + erros.join(' | ')); await p.close();
}
async function visualDoBolso(b) {
  const p = await b.newPage({viewport:{width:390, height:844}}); const erros = []; p.on('pageerror', e => erros.push(e.message));
  await p.addInitScript(() => { localStorage.setItem('bolso:anim', '0'); });
  await p.clock.setFixedTime(new Date('2026-12-08T10:00:00')); await p.goto(ARQ); await p.waitForTimeout(6000);
  const num = t => { const x = String(t || '').match(/([-−–]?)\s*R\$\s*([-−–]?)\s*([\d.]+)/); return x ? (x[1] || x[2] ? -1 : 1) * +x[3].replace(/\./g, '') : null; };
  ok(await p.evaluate(() => document.body.classList.contains('vbolso') && !!document.querySelector('.bolso-p')), 'o app abre com o visual do bolso');
  ok(num(await p.evaluate(() => document.querySelector('.topo [data-cnt=pode]').textContent)) === await p.evaluate(() => Math.round(window.__T.podeGastar().total)), 'o número grande é o pode gastar');
  const contas = await p.evaluate(() => { const T = window.__T, ruins = []; T.fluxo().forEach(x => { const L = T.linhasDoMes(x.m), s = L.slice(0, -1).reduce((a, r) => a + r.v, 0); if (Math.abs(s - x.livre) > 0.05 || Math.abs(L[L.length - 1].v - x.livre) > 0.05 || L.some(r => r.t === 'Outros')) ruins.push(x.m);
    L.forEach(r => { if (r.its && r.its.length && Math.abs(r.its.reduce((a, i) => a + i.v, 0) - r.v) > 1.01) ruins.push(x.m + ' ' + r.t); }); }); return {n:T.fluxo().length, ruins}; });
  ok(contas.n >= 12 && !contas.ruins.length, `a conta de cada mês soma até o fim do mês da projeção, nos ${contas.n} meses ${contas.ruins.join()}`);
  // Ano: o guardado de cada mês (começo, usa ou guarda, fica), o plano aberto por item e o dia a dia já contado
  const anoD = await p.evaluate(() => { const T = window.__T, F = T.fluxo(), ruins = [], so = a => a.reduce((s, r) => s + r.v, 0), viu = {plano:0, usa:0, guarda:0, cartao:0};
    F.forEach((x, i) => { const L = T.linhasDoMes(x.m), g = T.guardadoDoMes(x.m), d = T.diaDoMes(x.m), P = T.partesMes(x, i);
      if (L.some(r => /Planos e reservas/.test(r.t))) ruins.push(x.m + ' plano sem nome'); if (L.some(r => r.plano)) viu.plano++;
      if (!g || Math.abs(so(g.rows.slice(0, -1)) - x.livre) > 0.05 || (i && Math.abs(g.g0 - F[i - 1].livre) > 0.05) || Math.abs(x.cx + x.contaFim - x.livre) > 0.05) ruins.push(x.m + ' guardado');
      if (g && (Math.abs(so(g.mes.slice(0, -1)) - x.sobra) > 0.05 || Math.abs(g.sobra - (x.entra - x.sai - x.cobre)) > 0.05)) ruins.push(x.m + ' mês sozinho'); if (x.sobra < -0.5) viu.usa++; if (x.sobra > 0.5) viu.guarda++;
      if (d) { const r = t => (d.find(k => k.t === t) || {v:0}).v; if (Math.abs(so(d.slice(0, -1)) - d[d.length - 1].v) > 0.05 || Math.abs(r('Pago na conta') + x.cobre - P.dia) > 0.05) ruins.push(x.m + ' dia a dia');
        const fat = L.find(k => k.t === 'Faturas'), dc = fat ? -so(fat.its.filter(k => /dia a dia previsto/.test(k.n))) : 0; if (Math.abs(dc - r('Na fatura do cartão')) > 0.05) ruins.push(x.m + ' dia a dia na fatura ' + dc); if (dc > 1) viu.cartao++; }
      T.planosDoMes(x.m).forEach(y => { const v = -so(L.filter(r => r.plano === y.k)); if (Math.abs(v - y.conta) > 0.05) ruins.push(x.m + ' ' + y.k); }); }); return {ruins, viu}; });
  ok(!anoD.ruins.length && anoD.viu.plano && anoD.viu.guarda, `Ano: em todo mês o guardado soma (começo ± usa ou guarda = fica), o plano tem linha própria e o dia a dia já está descontado ${anoD.ruins.join()} ${JSON.stringify(anoD.viu)}`);
  const usaG = await p.evaluate(async () => { const T = window.__T, a = JSON.parse(JSON.stringify(T.S.cfg.orcMes || {})); await T.saveCfg({orcMes:{...a, '2027-06':{Lazer:6000}}}); T.render(); const F = T.fluxo(), i = F.findIndex(x => x.m === '2027-06'), g = T.guardadoDoMes('2027-06');
    const r = {ant:F[i - 1].livre, cx:F[i].livre, mov:F[i].sobra, t:g.rows.map(y => y.t), v:g.rows.map(y => y.v)}; await T.saveCfg({orcMes:a}); T.render(); return r; });
  ok(usaG.mov < -100 && usaG.t[1] === 'Usa do guardado' && Math.abs(usaG.ant + usaG.v[1] - usaG.cx) < 0.05, `Ano: mês que gasta mais mostra quanto usa do guardado e quanto fica (${usaG.v.map(Math.round).join(' ')})`);
  await p.evaluate(() => { location.hash = '#planos'; }); await p.waitForTimeout(500);
  const comPl = await p.evaluate(() => { const T = window.__T; return (T.fluxo().find(x => T.linhasDoMes(x.m).some(r => r.plano)) || {}).m; });
  await p.click(`#anoGrafico [data-m="${comPl}"]`); await p.waitForTimeout(400);
  const telaA = await p.evaluate(() => ({seg:!!document.querySelector('#anoGrafico .gd, #anoGrafico .us'), lin:document.querySelectorAll('#anoMeses button').length, n:window.__T.fluxo().length, g:[...document.querySelectorAll('#anoGuardado .kc [data-k]')].map(e => +e.dataset.k), d:!!document.querySelector('#anoDia'), mk:[...document.querySelectorAll('#anoGrafico .mk')].some(e => e.textContent.trim()), t:document.querySelector('#anoGuardado').innerText}));
  ok(telaA.g.length > 1 && telaA.g.slice(0, -1).reduce((a, x) => a + x, 0) === telaA.g[telaA.g.length - 1] && telaA.d && telaA.mk && /Fica guardado|Vai faltar/.test(telaA.t) && telaA.seg && telaA.lin === telaA.n, `Ano, ${comPl}: a tela mostra o guardado em linhas que somam (${telaA.g.join(' ')}), o dia a dia e o sinal do plano na barra`);
  // em todos os meses, na tela: entra − sai = sobra ou usa, e guardado antes + isso = fica guardado (inteiros)
  const telaT = await p.evaluate(async () => { const T = window.__T, ruins = [], n = e => +e.textContent.replace(/[^\d]/g, ''), k = s => [...document.querySelectorAll(s + ' .kc [data-k]')].map(e => +e.dataset.k);
    for (const x of T.fluxo()) { T.S.anoSel = x.m; T.render(); const [e, s, u] = [...document.querySelectorAll('#anoTiles .num')].map(n), sg = /Usa/.test(document.querySelector('#anoTiles').innerText) ? -1 : 1, g = k('#anoGuardado'), c = k('#anoConta');
      if (Math.abs(e - s - sg * u) > 0 || g[1] !== sg * u || g[0] + g[1] !== g[2] || c[c.length - 1] !== sg * u || c.slice(0, -1).reduce((a, v) => a + v, 0) !== c[c.length - 1]) ruins.push(x.m + ' ' + [e, s, u, g, c].join('/')); } return ruins; });
  ok(!telaT.length, `Ano: em todos os meses os números da tela fecham (entra − sai = usa ou guarda = conta do mês = guardado) ${telaT.join(' ; ')}`);
  await p.evaluate(() => { location.hash = '#inicio'; }); await p.waitForTimeout(500);
  // cada cartão do bolso mostra a conta dele, e as linhas inteiras na tela fecham com o total
  for (const k of ['cx', 'cc', 'va', 'ct']) { const c = p.locator(`.ctz[data-k=${k}]`); if (!await c.count()) continue; await c.click({position:{x:60, y:12}}); await p.waitForTimeout(250);
    const v = await p.evaluate(() => [...document.querySelectorAll('#bolsoConta .conta-l, #bolsoConta [data-k]')].map(e => +e.dataset.k).filter(x => !isNaN(x)));
    ok(v.length > 1 && v.slice(0, -1).reduce((a, x) => a + x, 0) === v[v.length - 1], `bolso, cartão ${k}: as linhas somam o total (${v.join(' ')})`); }
  // comida zerada só neste mês: a Hoje não pode mostrar comida pela média (a projeção já contava zero)
  await p.evaluate(async () => { const T = window.__T; await T.saveCfg({orcMes:{'2026-12':{'Mercado':0, 'Restaurantes e lanches':0, 'Delivery':0}}}); }); await p.waitForTimeout(400);
  ok(await p.evaluate(() => { const T = window.__T; return T.comidaMes('2026-12').falta === 0 && T.fluxo()[0].vaS < 0.5; }), 'comida zerada só em dezembro: Hoje e projeção contam zero');
  await p.evaluate(async () => { const T = window.__T; await T.saveCfg({orcMes:{}}); }); await p.waitForTimeout(400);
  // mercado da viagem não gasta o previsto da comida de casa
  const vg = await p.evaluate(async () => { const T = window.__T, o = T.S.objs[0], a = T.fluxo()[0].vaS, c = T.comidaMes('2026-12').falta; await T.criarLanc({tipo:'despesa', valor:80, desc:'Mercado da viagem', cat:'Mercado', data:'2026-12-08', meio:'pix', nparc:1, objId:o.id}); await new Promise(r => setTimeout(r, 400)); return [a, T.fluxo()[0].vaS, c, T.comidaMes('2026-12').falta]; });
  ok(Math.abs(vg[0] - vg[1]) < 0.05 && Math.abs(vg[2] - vg[3]) < 0.05, `mercado da viagem não diminui a comida de casa prevista (${vg.join(' ')})`);
  for (const [h, sel] of [['#contas', '#contaMes'], ['#planos', '#anoConta']]) { await p.evaluate(x => { location.hash = x; }, h); await p.waitForTimeout(500); ok(await p.locator(sel).count() === 1, `${h}: mostra a conta em linhas`); }
  await p.locator('.anoz button').nth(2).click(); await p.waitForTimeout(300);
  ok(num(await p.evaluate(() => document.querySelector('.topo .pode, .topo .num').textContent)) === await p.evaluate(() => Math.round(window.__T.fluxo()[2].livre)), 'Ano: tocar num mês mostra com quanto ele termina');
  await p.evaluate(() => { location.hash = '#contas'; }); await p.waitForTimeout(500);
  const abas = await p.locator('.abaz button').count(); let largo = [];
  for (let i = 0; i < abas; i++) { await p.locator('.abaz button').nth(i).click(); await p.waitForTimeout(300); if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) largo.push(i); if (i === 1) { await p.locator('.cd[data-d="10"]').click(); await p.waitForTimeout(250); ok(/10/.test(await p.locator('#calDiaDet').innerText()), 'calendário: tocar no dia mostra o que entra e sai'); } }
  ok(abas === 4 && !largo.length, 'Mês: Contas, Calendário, Gastos e Cartões abrem sem passar da largura');
  // o fim do mês dividido entre conta e caixinha, e o que o mês seguinte precisa aberto em contas: tudo soma
  const R$ = "const inteiro = e => (/^\\s*[−-]/.test(e.textContent) ? -1 : 1) * +e.textContent.replace(/\\D/g, '');";
  await p.evaluate(() => { window.__T.S.calMes = null; window.__T.S.contasAba = 'contas'; window.__T.render(); }); await p.waitForTimeout(300);
  let divs = 0, ruim = [];
  for (let i = 0; i < 12; i++) { const x = await p.evaluate(c => { eval(c.replace('const inteiro', 'window.__int')); const T = window.__T, m = T.S.calMes || T.ymNow(), f = T.fluxo().find(y => y.m === m), v = [...document.querySelectorAll('#ondeFica > div')].filter(d => /^Fica na/.test(d.textContent)).map(d => window.__int(d.querySelector('.num')));
      const its = [...document.querySelectorAll('#aMais .dest-d')].map(d => { const k = [...d.querySelectorAll('.kc [data-k]')].map(e => +e.dataset.k); return {b:window.__int(d.querySelector('summary b')), k}; }); return {m, l:Math.round(f.livre), v, its}; }, R$);
    if (x.v.length) { divs++; if (x.v.length !== 2 || x.v[0] + x.v[1] !== x.l) ruim.push(x.m + ' conta/caixinha ' + x.v); }
    x.its.forEach(d => { if (d.k.length < 2 || d.k.slice(0, -1).reduce((t, y) => t + y, 0) !== d.k[d.k.length - 1] || Math.abs(d.k[d.k.length - 1] - d.b) > 1) ruim.push(`${x.m} destino ${d.b}: ${d.k}`); });
    await p.click('[data-a="calMes"][data-d="1"]'); await p.waitForTimeout(150); }
  ok(divs > 0 && !ruim.length, `Mês: "fica na conta" + "fica na caixinha" = fim do mês (${divs} meses), e as contas que usam o dinheiro a mais somam ${ruim.join(' | ')}`);
  await p.evaluate(() => { window.__T.S.calMes = null; window.__T.render(); }); await p.waitForTimeout(200);
  ok(await p.evaluate(() => { const n = q => +(q.textContent.replace(/\D/g, '')), L = [...document.querySelectorAll('#comprometido .kc [data-k]')].map(e => +e.dataset.k); return L.length > 2 && n(document.querySelector('#comprPct b')) === Math.round((L[0] - L[L.length - 1]) / L[0] * 100); }), 'Já sai comprometido: a porcentagem bate com as linhas');
  await p.evaluate(() => { location.hash = '#planos'; }); await p.waitForTimeout(400);
  ok(await p.evaluate(() => { const T = window.__T, F = T.fluxo(), pior = F.reduce((a, b) => b.livre < a.livre ? b : a); return [...document.querySelectorAll('.anoz button')].every((b, i) => { const y = F[i]; return b.classList.contains('aperta') === (y.livre >= -0.5 && y !== pior && y.livre < T.colchao(y.m) - 0.5); }) && /aperta no começo/.test(document.querySelector('.anol').textContent) === !!document.querySelector('.anoz .aperta'); }), 'Ano: amarelo só no mês que não deixa o que o seguinte precisa até o dinheiro entrar, com legenda');
  // agenda de amanhã dos planos volta para a Hoje
  await p.evaluate(async () => { const o = window.__T.S.objs[0]; await window.__T.S.db.doc('objetivos/' + o.id).set({...o, passos:[{d:'2026-12-09', t:'Comprar as passagens de teste'}]}); location.hash = '#inicio'; }); await p.waitForTimeout(700);
  ok(/Comprar as passagens de teste/.test(await p.evaluate(() => (document.querySelector('#agAmanha') || {}).innerText || '')), 'Hoje: a agenda de amanhã dos planos aparece');
  // em janeiro a projeção tem 24 meses: as barras não ficam umas em cima das outras
  { const q = await b.newPage({viewport:{width:360, height:800}}); await q.clock.setFixedTime(new Date('2027-01-02T10:00:00')); await q.goto(ARQ + '#planos'); await q.waitForTimeout(5000); await q.evaluate(() => { location.hash = '#planos'; }); await q.waitForTimeout(600);
    const z = await q.evaluate(() => { const B = [...document.querySelectorAll('.anoz button')].map(e => e.getBoundingClientRect()); return {n:B.length, ok:B.every((x, i) => !i || x.left >= B[i - 1].right - 0.5) && B.every(x => x.width >= 19.5), larg:document.documentElement.scrollWidth <= innerWidth + 1}; });
    ok(z.n > 13 && z.ok && z.larg, `Ano com ${z.n} meses: barras lado a lado, rolando sem estourar a tela`); await q.close(); }
  // só existe este visual: as chaves antigas do aparelho não mudam nada e o menu não oferece voltar
  await p.evaluate(() => { localStorage.setItem('bolso:layoutNovo', '0'); localStorage.setItem('bolso:visual', '0'); location.hash = '#inicio'; window.__T.render(); }); await p.waitForTimeout(500);
  ok(await p.evaluate(() => { document.querySelector('[data-a="menu"]').click(); return document.body.classList.contains('vbolso') && !!document.querySelector('.bolso-p') && !document.querySelector('[data-a=layoutNovo], [data-a=visualBolso]'); }), 'só existe este visual, em qualquer aparelho');
  ok(!erros.length, 'visual do bolso: sem erro na página ' + erros.join(' | ')); await p.close();
}
async function animacoes(b) {
  const p = await b.newPage({viewport:{width:390, height:844}}); const erros = []; p.on('pageerror', e => erros.push(e.message));
  await p.clock.setFixedTime(new Date('2026-12-08T10:00:00')); await p.goto(ARQ); await p.waitForTimeout(6000);
  ok(await p.evaluate(() => document.body.classList.contains('anim')), 'animações ligadas');
  await p.evaluate(() => { location.hash = '#contas'; }); await p.waitForTimeout(500);
  ok(await p.evaluate(() => document.querySelector('#main').classList.contains('entra')), 'trocar de tela anima de novo');
  await p.evaluate(() => { location.hash = '#inicio'; }); await p.waitForTimeout(500);
  const antes = await p.evaluate(() => document.querySelector('[data-cnt=pode]').textContent);
  await p.evaluate(async () => { await window.__T.criarLanc({tipo:'despesa', valor:200, desc:'Cinema', cat:'Lazer', data:'2026-12-08', meio:'pix', nparc:1}); });
  await p.waitForTimeout(250);
  const meio = await p.evaluate(() => document.querySelector('[data-cnt=pode]').textContent); await p.waitForTimeout(900);
  const depois = await p.evaluate(() => document.querySelector('[data-cnt=pode]').textContent);
  const n = t => +t.replace(/[^\d,-]/g, '').replace(',', '.');
  ok(n(antes) - n(depois) > 150 && n(meio) !== n(depois), `o pode gastar anda do valor antigo até o novo (${antes} → ${meio} → ${depois})`);
  ok(await p.evaluate(() => !document.querySelector('#main').classList.contains('entra')), 'atualizar os dados na mesma tela não anima a tela inteira de novo');
  await p.evaluate(() => window.__T.toast('Lançado · teste', 3000)); await p.waitForTimeout(100);
  ok(await p.evaluate(() => !!document.querySelector('#toast .tt') && !!document.querySelector('#toast .ok-ic')), 'aviso com o ✓ desenhado e a barrinha do tempo');
  await p.evaluate(() => window.__T.A.animToggle()); await p.waitForTimeout(300);
  ok(await p.evaluate(() => !document.body.classList.contains('anim') && document.body.classList.contains('novo')), 'a chave Animações desliga só o movimento');
  await p.evaluate(() => window.__T.A.animToggle()); await p.waitForTimeout(200);
  ok(!erros.length, 'sem erro na página: ' + erros.join(' | ')); await p.close();
}
// O padrão de quem usa: o principal aberto, o resto fechado com o valor ao lado; o que a pessoa abre fica aberto; nada some nem muda de valor
async function telasLimpas(b) {
  const {p, erros} = await abrir(b, '2026-12-08', 6000, false);
  const v = q => p.evaluate(q => { const e = document.querySelector(q); return !!e && e.checkVisibility(); }, q);
  await ir(p, '#inicio');
  const hj = await p.evaluate(() => { const T = window.__T, vis = e => e.checkVisibility(), li = [...document.querySelectorAll('#faltaGastar .li')], n = e => +(e.querySelector('.am') || {textContent:''}).textContent.replace(/\D/g, ''), t = document.querySelector('main').innerText;
    return {zero:li.filter(vis).filter(e => n(e) === 0 && !/passou/.test(e.innerText)).length, soma:li.filter(e => /do salário/.test(e.textContent)).reduce((s, e) => s + n(e), 0), pode:Math.round(T.podeGastar().total), prox:document.querySelectorAll('#proximos .pp').length, baixo:!!document.querySelector('#mesBaixo'), repete:/sobrou dos meses anteriores cobre/.test(t), pj:/projetad/i.test(t), pal:t.split(/\s+/).length}; });
  ok(hj.zero === 0 && !hj.baixo && !hj.repete && hj.prox <= 3, `Hoje: sem linhas de R$ 0, sem repetir o que está no Ano e no bolso, 3 próximos pagamentos (${hj.pal} palavras)`);
  ok(hj.soma === hj.pode, `Hoje: mesmo com partes fechadas, a lista continua somando o pode gastar (${hj.soma} × ${hj.pode})`);
  await ir(p, '#contas');
  const CP = '#comprometido > :nth-child(2)', CT = '#comprometido > :first-child'; ok(await v('#contaMes .kc') && !(await v(CP)) && await v(CT), 'Mês: a conta do mês fica aberta; Já sai comprometido fica só no título');
  await p.click(CT); await p.waitForTimeout(200);
  ok(await v(CP), 'tocar no título abre a parte');
  await ir(p, '#inicio'); await ir(p, '#contas');
  ok(await v(CP) && !(await v('#entradasMes > :nth-child(2)')), 'o que a pessoa abriu continua aberto ao voltar, e o resto continua fechado');
  await p.click(CT); await p.waitForTimeout(200); await p.evaluate(() => window.__T.render()); await p.waitForTimeout(300);
  ok(!(await v(CP)), 'tocar de novo fecha');
  await ir(p, '#planos');
  const an = await p.evaluate(() => { const n = e => Math.round(+((e || {textContent:''}).textContent.replace(/[^\d]/g, ''))), g = document.querySelector('#anoGuardado'), k = g && [...g.querySelectorAll('.kc [data-k]')].map(e => +e.dataset.k).pop(); return {fora:g && !g.querySelector('.kc').checkVisibility(), v:n(g && g.querySelector('.dob-v')), k:Math.abs(Math.round(k)), conta:document.querySelector('#anoConta .kc').checkVisibility(), obj:[...document.querySelectorAll('.plano')].every(e => e.querySelector('.pbar').checkVisibility() && !e.querySelector('.pleg').checkVisibility())}; });
  ok(an.conta && an.fora && an.v === an.k, `Ano: "tirando tudo" aberto; O guardado fechado mostra o mesmo valor da conta de dentro (${an.v} × ${an.k})`);
  ok(an.obj, 'Ano: cada objetivo numa barra e uma linha; o resto em Ver mais');
  // Guia: itens abertos com o essencial; terminados, agenda e "de onde sai" no toque; abrir um detalhe não abre a linha
  const gd = await p.evaluate(async () => { const T = window.__T, o = T.S.objs.find(x => (x.itens || []).length > 1), its = o.itens.map((it, i) => i ? it : {...it, fechado:true}); o.itens = its; T.A.objGuia({dataset:{id:o.id}}); await new Promise(r => setTimeout(r, 500));
    const g = document.querySelector('#sheet .gitens'), ab = [...g.querySelectorAll('.gi')].filter(e => !e.closest('[data-dob=vgFim]')), fim = g.querySelector('[data-dob=vgFim]'), pn = k => document.querySelector(`#sheet .gpn[data-p=${k}]`), vis = k => !!pn(k) && pn(k).checkVisibility(), n = e => +e.textContent.replace(/\D/g, '');
    const so = [...g.querySelectorAll('.gig')].every(x => [...x.querySelectorAll('.ln .lv .num')].reduce((a, e) => a + n(e), 0) === n(x.querySelector('.lsh .num')));
    const r0 = {ab:ab.length, n:its.filter(i => !i.fechado).length, fim:!!fim && !fim.open && fim.querySelectorAll('.gi').length === its.length - ab.length, so, so1:vis('itens') && !vis('dias') && !vis('onde')};
    document.querySelector('#sheet [data-a=gAba][data-v=onde]').click(); r0.onde = vis('onde') && !vis('itens'); T.A.itemLancs({dataset:{o:o.id, i:its[1].id}}); await new Promise(r => setTimeout(r, 150)); document.querySelector('#sheet .sh-body [data-a=objGuia]').click(); await new Promise(r => setTimeout(r, 200)); r0.volta = vis('onde') && !vis('itens'); return r0; });
  ok(gd.ab === gd.n && gd.fim && gd.so, `Guia: ${gd.ab} itens abertos à vista em grupos que somam; os terminados no toque`);
  ok(gd.so1 && gd.onde && gd.volta, 'Guia: uma aba por vez (Itens, Dias, De onde, Mais), e ela continua ao ir e voltar de um item');
  await p.evaluate(() => window.__T.closeSheet());
  for (const h of ['#inicio', '#contas', '#planos']) for (const w of [360, 390]) { await p.setViewportSize({width:w, height:800}); await ir(p, h); const l = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (l > 1) ok(false, `${h} passa da largura em ${w}px (${l})`); }
  // tema escuro: o cartão da viagem é claro, então botões e links dele têm que continuar legíveis (contraste de 4,5 ou mais)
  await p.emulateMedia({colorScheme:'dark'}); await ir(p, '#inicio');
  const cts = await p.evaluate(() => { const d = document.createElement('section'); if (!document.querySelector('#viagemHoje')) { d.className = 'vgz'; d.id = 'viagemHoje'; d.innerHTML = '<div><button class="lnk small">Encerrar</button><button class="btn sm pri">Guia</button><button class="btn sm">Lançar gasto</button></div>'; document.querySelector('#main .vh2').appendChild(d); }
    const rgb = c => (c.match(/[\d.]+/g) || []).map(Number), lum = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
    const fundo = e => { for (; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c.length === 3 || c[3] > .9) return c; } return [255, 255, 255]; };
    return [...document.querySelectorAll('#viagemHoje .btn, #viagemHoje .lnk')].map(e => { const a = lum(rgb(getComputedStyle(e).color)), b = lum(fundo(e)); return +((Math.max(a, b) + .05) / (Math.min(a, b) + .05)).toFixed(1); }); });
  ok(cts.length >= 2 && cts.every(x => x >= 4.5), `cartão da viagem legível no tema escuro (contraste ${cts.join(', ')})`);
  ok(!erros.length, `Telas limpas: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}
async function destaques(b) {
  const p = await b.newPage({viewport:{width:390, height:844}}); const erros = []; p.on('pageerror', e => erros.push(e.message));
  await p.clock.setFixedTime(new Date('2026-12-08T10:00:00')); await p.goto(ARQ); await p.waitForTimeout(6000);
  await p.evaluate(() => { location.hash = '#planos'; }); await p.waitForTimeout(700);
  const pm = await p.evaluate(() => { const T = window.__T, n = e => +e.textContent.replace(/\D/g, ''); return [...document.querySelectorAll('#mesBaixo button.mbx')].map(b => { const m = b.dataset.m, f = T.fluxo().find(x => x.m === m), lm = T.linhaMes(m), [mn, fim] = [...b.querySelectorAll('.num')].map(n);
    let v = Infinity, d0 = 0; for (let d = lm.d1 || 1; d <= lm.nd; d++) { const x = lm.saldoD[d]; if (x != null && x < v) { v = x; d0 = d; } }
    return {m, t:b.querySelector('small').textContent, ok:Math.abs(fim - Math.round(f.livre)) <= 1 && Math.abs(mn - Math.max(0, v)) <= 1 && b.textContent.includes('dia ' + d0) && (v < 0.5) === /conta zera/.test(b.textContent)}; }); });
  ok(pm.length === 6 && pm.every(x => x.ok), 'Ano › Quando a conta aperta: em cada mês, o dia mais baixo da conta e com quanto termina, os mesmos números das telas Mês e Ano (' + pm.map(x => x.m.slice(5) + ' ' + x.t).join('; ') + ')');
  ok(await p.evaluate(() => (document.querySelector('#mesBaixo').innerText.match(/▼ [a-z]{3}/g) || []).length <= 1), 'o mês mais justo vem marcado');
  await p.click('#mesBaixo button.mbx >> nth=1'); await p.waitForTimeout(600);
  ok(await p.evaluate(() => location.hash === '#contas' && window.__T.S.calMes === '2027-01' && /Janeiro/i.test(document.querySelector('#main').innerText)), 'tocar num mês abre o Mês dele');
  await p.evaluate(() => { window.__T.S.calMes = null; location.hash = '#inicio'; }); await p.waitForTimeout(400);
  await p.evaluate(() => { location.hash = '#contas'; }); await p.waitForTimeout(700);
  await p.evaluate(() => { window.__T.S.contasAba = 'gastos'; window.__T.render(); }); await p.waitForTimeout(300);
  const dq = await p.evaluate(() => ['#gastosMes', '#destaques'].map(q => (document.querySelector(q) || {}).innerText || '').join(' '));
  await p.evaluate(() => { window.__T.S.contasAba = 'contas'; window.__T.render(); }); await p.waitForTimeout(300);
  const m = await p.evaluate(() => ({c:(document.querySelector('#comprometido') || {}).innerText || '', e:(document.querySelector('#entradasMes') || {}).innerText || ''})); m.d = dq;
  ok(/Destaques de dezembro/.test(m.d) && /no mesmo período de novembro/.test(m.d), 'Mês › Gastos: compara com o mesmo período do mês passado, e os destaques');
  ok(/Já sai comprometido/.test(m.c) && /Contas fixas/.test(m.c), 'Mês: já sai comprometido (contas fixas, assinaturas, parcelas)');
  ok(/do esperado já entrou/.test(m.e), 'Mês: entradas, % do esperado que já entrou');
  const r = await p.evaluate(() => window.__T.ritmoObj ? window.__T.ritmoObj({alvo:'2027-12', movs:[{d:'2026-10-05', v:300}, {d:'2026-11-05', v:300}, {d:'2026-09-05', v:300}]}, 3600) : '');
  ok(/No seu ritmo \(R\$\s?300\/mês\), chega em/.test(r) && /guarde <b>R\$\s?300<\/b>/.test(r), 'objetivo: no seu ritmo chega em…, e quanto guardar por mês para o prazo: ' + r.replace(/<[^>]+>/g, ''));
  ok(!erros.length, 'sem erro na página: ' + erros.join(' | ')); await p.close();
}
async function telasNovas(b) {
  const p = await b.newPage({viewport:{width:390, height:844}}); const erros = []; p.on('pageerror', e => erros.push(e.message));
  await p.clock.setFixedTime(new Date('2026-12-08T10:00:00')); await p.goto(ARQ); await p.waitForTimeout(6000);
  const grava = (id, d) => p.evaluate(async ([id, d]) => { const db = await window.claude.use('db'); await db.collection('lanc').doc(id).set(d); await new Promise(r => setTimeout(r, 900)); await window.__T.processarCapturas(); await new Promise(r => setTimeout(r, 700)); }, [id, d]);
  const cap = (data, em) => ({tipo:'despesa', valor:100, desc:'Pix Vivo Fibra', data, mes:data.slice(0, 7), meio:'pix', nparc:1, revisar:true, cap:{app:'Nubank', titulo:'Pix enviado', texto:'', banco:'nubank', final:'', em}, criado:em});
  // captura vira pergunta: é a sua conta fixa Internet?
  await grava('cap-q1', cap('2026-12-08', '2026-12-08T12:00:00.000Z'));
  const q = await p.evaluate(() => (document.querySelector('#capPergunta') || {}).innerText || '');
  ok(/É a sua conta fixa Internet\?/.test(q) && /Sim, e as próximas/.test(q), 'Hoje: o que chegou pela notificação vira pergunta (é a conta fixa Internet?)');
  await p.click('#capPergunta [data-a=capFixo][data-s="1"]'); await p.waitForTimeout(900);
  const l1 = await p.evaluate(() => { const l = window.__T.S.lanc.find(x => x.id === 'cap-q1'); return l && {f:l.fixoId, r:l.refMes, rv:!!l.revisar}; });
  ok(l1 && l1.f === 'fx-internet' && l1.r === '2026-12' && !l1.rv, 'Sim: a captura paga a Internet de dezembro e sai da conferência');
  await grava('cap-q2', cap('2027-01-08', '2027-01-08T12:00:00.000Z'));
  const l2 = await p.evaluate(() => { const l = window.__T.S.lanc.find(x => x.id === 'cap-q2'); return l && {f:l.fixoId, r:l.refMes, rv:!!l.revisar}; });
  ok(l2 && l2.f === 'fx-internet' && l2.r === '2027-01' && !l2.rv, '"e as próximas": a do mês seguinte já entra como Internet, sem perguntar');
  await grava('cap-q3', {...cap('2026-12-08', '2026-12-08T13:00:00.000Z'), valor:37.5, desc:'Compra Padaria Trigo Bom', meio:'debito', cat:'Restaurantes e lanches'});
  ok(/É gasto de/.test(await p.evaluate(() => (document.querySelector('#capPergunta') || {}).innerText || '')), 'gasto que não é conta fixa: pergunta a categoria');
  // cartões em pilha, com a fatura vencida marcada
  await p.evaluate(() => { location.hash = '#cartoes'; }); await p.waitForTimeout(700);
  const st = await p.evaluate(() => ({tiras:document.querySelectorAll('.cc-tira').length, frente:(document.querySelector('.cstack .ccard b') || {}).textContent, atr:!!document.querySelector('.cstack .cc-atr, .cstack p.neg')}));
  ok(st.tiras >= 1 && st.frente, 'Cartões: em pilha no celular (' + (st.tiras + 1) + ' cartões)');
  ok(st.atr, 'fatura vencida e não paga aparece em vermelho');
  ok(await p.evaluate(() => { const T = window.__T, c = T.S.cartoes[0], s0 = T.S.cfg.saldo; T.S.cfg.saldo = {...s0, d:'2026-12-31'}; const r = T.faturaAtrasada(c); T.S.cfg.saldo = s0; return r === null; }), 'fatura que venceu antes do saldo informado não aparece como vencida (o saldo já considera paga)');
  const nome = await p.evaluate(() => document.querySelector('.cc-tira b').textContent); await p.click('.cc-tira'); await p.waitForTimeout(400);
  ok(await p.evaluate(() => document.querySelector('.cstack .ccard b').textContent) === nome, 'tocar num cartão de trás traz ele para a frente');
  // organizar a Hoje
  await p.evaluate(() => { location.hash = '#inicio'; }); await p.waitForTimeout(700);
  const ord0 = await p.evaluate(() => [...document.querySelectorAll('#main .vh2 > section')].map(e => e.id || (e.querySelector('h2') || {}).textContent));
  await p.click('[data-a=organizar]'); await p.waitForTimeout(300);
  await p.evaluate(() => { const b = [...document.querySelectorAll('.org-i')].find(x => /Próximos pagamentos/.test(x.innerText)); b.querySelector('[data-d="-1"]').click(); }); await p.waitForTimeout(300);
  await p.evaluate(() => { const b = [...document.querySelectorAll('.org-i')].find(x => /Seu dinheiro até/.test(x.innerText)); [...b.querySelectorAll('button')].find(x => /Esconder/.test(x.textContent)).click(); }); await p.waitForTimeout(300);
  { const box = async t => p.evaluate(t => { const r = [...document.querySelectorAll('.org-i')].find(x => x.innerText.includes(t)); const b = r.querySelector('.org-h').getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; }, t);
    const [x0, y0] = await box('Fazer hoje'), [, y1] = await box('Chegou pela notificação');
    await p.mouse.move(x0, y0); await p.mouse.down(); await p.mouse.move(x0, y1 + 25, {steps:6}); await p.mouse.up(); await p.waitForTimeout(300);
    const ord = await p.evaluate(() => JSON.parse(localStorage.getItem('bolso:ordemHoje')));
    ok(ord.indexOf('h:fazer hoje') > ord.indexOf('capPergunta'), 'Organizar: arrastar pelo ⠿ muda a ordem (' + ord.join(', ') + ')'); }
  await p.evaluate(() => { window.__T.closeSheet && window.__T.closeSheet(); location.hash = '#contas'; }); await p.waitForTimeout(500); await p.evaluate(() => { location.hash = '#inicio'; }); await p.waitForTimeout(700);
  const ord1 = await p.evaluate(() => [...document.querySelectorAll('#main .vh2 > section')].filter(e => !e.hidden).map(e => e.id || (e.querySelector('h2') || {}).textContent));
  ok(ord1.indexOf('proximos') >= 0 && !ord1.includes('ateEntrar') && ord0.includes('ateEntrar'), 'Organizar: a ordem e o que foi escondido continuam depois de trocar de tela (' + ord1.join(', ') + ')');
  // resumo do mês em imagem
  const img = await p.evaluate(() => { const cv = window.__T.resumoCanvas('2026-11'); return [cv.width, cv.height, cv.toDataURL().length]; });
  ok(img[0] === 1080 && img[1] === 1350 && img[2] > 20000, 'Mês: resumo do mês vira imagem para mandar no WhatsApp');
  ok(!erros.length, 'sem erro na página: ' + erros.join(' | ')); await p.close();
}
async function parte3(b) {
  const p = await b.newPage({viewport:{width:390, height:844}}); const erros = []; p.on('pageerror', e => erros.push(e.message));
  await p.clock.setFixedTime(new Date('2026-12-08T10:00:00')); await p.goto(ARQ); await p.waitForTimeout(6000);
  const h = await p.evaluate(() => ({posso:!!document.querySelector('#main [data-a=posso]'), pode:!!document.querySelector('.topo [data-cnt=pode]'), bolso:!!document.querySelector('.topo #bolsoConta')}));
  ok(h.posso && h.pode && h.bolso, 'Hoje: o topo tem o pode gastar e o bolso; o Posso comprar vem embaixo');
  const pp = await p.evaluate(() => [...document.querySelectorAll('#proximos .pp')].map(x => ({t:x.innerText, cc:!!x.querySelector('.cc-ic'), emo:!!x.querySelector('.cic.emo')})));
  ok(pp.length >= 3 && pp.every(x => x.emo) && pp.every(x => /A pagar|Entra|Atrasada/.test(x.t)), 'Próximos pagamentos com data, ícone, valor e "A pagar"/"Entra"');
  ok(await p.evaluate(() => /cic emo/.test(window.__T.catIco('Mercado', 'despesa'))), 'ícones das categorias com figura');
  // desafios
  const sug = await p.evaluate(() => [...document.querySelectorAll('#desafios .des.sug .t1')].map(x => x.textContent));
  ok(sug.some(x => /sem compras/.test(x)), 'Desafios: o app propõe (' + sug.join(' · ') + ')');
  await p.evaluate(() => { const i = [...document.querySelectorAll('#desafios .des.sug')].findIndex(x => /sem compras/.test(x.innerText)); document.querySelectorAll('#desafios .des.sug [data-a=desAceitar]')[i].click(); }); await p.waitForTimeout(800);
  ok(/0 de 5 dias/.test(await p.evaluate(() => document.querySelector('#desafios').innerText)), 'aceitou: o desafio aparece com o andamento (0 de 5 dias) e a frase de incentivo');
  await p.evaluate(async () => { await window.__T.criarLanc({tipo:'despesa', valor:80, desc:'Loja Teste Desafio', cat:'Compras', data:'2026-12-08', meio:'pix', nparc:1}); }); await p.waitForTimeout(800);
  ok(/não deu/.test(await p.evaluate(() => document.querySelector('#desafios').innerText)), 'gastou com compras no dia: o desafio mostra "não deu"');
  await p.click('#desafios [data-a=desCriar]'); await p.waitForTimeout(300);
  await p.evaluate(() => { const f = document.querySelector('form[data-f=desNovo]'); f.tipo.value = 'cat'; f.cat.value = 'Lazer'; f.lim.value = '5000'; f.fim.value = '2026-12-31'; f.requestSubmit(); }); await p.waitForTimeout(900);
  const meu = await p.evaluate(() => { const d = [...document.querySelectorAll('#desafios .des')].find(x => /Lazer até/.test(x.innerText)); return d ? d.innerText : ''; });
  const gl = await p.evaluate(() => window.__T.S.lanc.filter(l => l.tipo === 'despesa' && l.cat === 'Lazer' && !l.objId && l.cat !== 'Repasse' && l.data >= '2026-12-08' && l.data <= '2026-12-31').reduce((a, l) => a + +l.valor, 0));
  ok(/seu/.test(meu) && meu.includes('de R$') && meu.replace(/\s/g, ' ').includes(new Intl.NumberFormat('pt-BR', {style:'currency', currency:'BRL'}).format(gl).replace(/\s/g, ' ')), 'Criar meu desafio: "Lazer até R$ 5.000", marcado como seu, contando o que já foi gasto: ' + meu.split('\n').join(' | '));
  // ficha do cartão
  await p.evaluate(() => { location.hash = '#cartoes'; }); await p.waitForTimeout(900);
  const cd = await p.evaluate(() => { const T = window.__T, d = document.querySelector('#cartaoDet'), nome = d && d.querySelector('h2').textContent, c = T.S.cartoes.find(x => x.nome === nome), mm = T.proxFatura(c);
    return d && {txt:d.innerText, nome, fat:Math.round(T.faturaPrev(c, mm).total * 100) / 100, frente:document.querySelector('.cstack .ccard b').textContent}; });
  ok(cd && cd.nome === cd.frente && /Fatura de/.test(cd.txt) && cd.txt.replace(/\s/g, ' ').includes(new Intl.NumberFormat('pt-BR', {style:'currency', currency:'BRL'}).format(cd.fat).replace(/\s/g, ' ')), 'Cartões: a ficha do cartão da frente mostra a mesma fatura do app');
  ok(/Últimas compras/.test(cd.txt), 'a ficha mostra as últimas compras do cartão');
  ok(!erros.length, 'sem erro na página: ' + erros.join(' | ')); await p.close();
}
async function fixoPergunta(b) {
  const {p, erros} = await abrir(b, '2026-11-22'); await ir(p, '#inicio');
  const L = await p.evaluate(() => window.__T.lembretesHoje().filter(x => x.k === 'saida').map(x => ({id:x.f.id, m:x.m, d:x.d, v:x.v, txt:x.txt, cartao:!!x.f.cartaoId})));
  ok(L.length >= 3 && L.every(x => x.d <= '2026-11-22'), `contas fixas que já deviam ter saído viram pergunta na Hoje (${L.length}: ${L.slice(0, 3).map(x => x.txt).join(' | ')})`);
  ok(await p.evaluate(() => /Já saiu\?/.test(document.querySelector('#lembHoje').innerText)), 'a Hoje mostra "Já saiu?" com o botão Responder');
  // 1) saiu em outro dia e com outro valor
  const a = L[0];
  await p.evaluate(x => { const b = document.createElement('button'); b.dataset.a = 'pagar'; b.dataset.kind = 'fixo'; b.dataset.id = x.id; b.dataset.m = x.m; document.body.appendChild(b); b.click(); b.remove(); }, a); await p.waitForTimeout(300);
  const fic = await p.evaluate(() => document.querySelector('#sheet').innerText);
  ok(/Saiu assim/.test(fic) && /Não saiu só em/.test(fic) && /Não tenho mais esta conta/.test(fic), 'a pergunta deixa informar o valor e o dia, dizer que não saiu só neste mês ou que a conta acabou');
  await p.evaluate(() => { const f = document.querySelector('form[data-f=pagar]'); f.valor.value = '77,70'; f.data.value = '2026-11-03'; f.requestSubmit(); }); await p.waitForTimeout(900);
  const l = await p.evaluate(x => { const T = window.__T, f = T.S.fixos.find(y => y.id === x.id), q = T.pagoFixo(f, x.m); return q && {v:+q.valor, d:q.data, ainda:T.lembretesHoje().some(y => y.f && y.f.id === x.id)}; }, a);
  ok(l && Math.abs(l.v - 77.7) < .01 && l.d === '2026-11-03' && !l.ainda, `"Saiu assim": grava com o dia e o valor informados e a pergunta some (${JSON.stringify(l)})`);
  // 2) não saiu só neste mês
  const c = L[1];
  await p.evaluate(x => { const b = document.createElement('button'); b.dataset.a = 'fixoPular'; b.dataset.id = x.id; b.dataset.m = x.m; document.body.appendChild(b); b.click(); b.remove(); }, c); await p.waitForTimeout(900);
  const r2 = await p.evaluate(x => { const T = window.__T; return {mes:T.fixosAtivos(x.m).some(f => f.id === x.id), prox:T.fixosAtivos('2026-12').some(f => f.id === x.id), ainda:T.lembretesHoje().some(y => y.f && y.f.id === x.id)}; }, c);
  ok(!r2.mes && r2.prox && !r2.ainda, `"Não saiu só neste mês": sai só deste mês e continua nos próximos (${JSON.stringify(r2)})`);
  // 3) não tenho mais esta conta
  const e = L[2];
  await p.evaluate(x => { const b = document.createElement('button'); b.dataset.a = 'fixoEncerrar'; b.dataset.id = x.id; b.dataset.m = x.m; document.body.appendChild(b); b.click(); window.__conf = b.textContent; b.click(); b.remove(); }, e); await p.waitForTimeout(900);
  const r3 = await p.evaluate(x => { const T = window.__T; return {mes:T.fixosAtivos(x.m).some(f => f.id === x.id), prox:T.fixosAtivos('2027-01').some(f => f.id === x.id), ainda:T.lembretesHoje().some(y => y.f && y.f.id === x.id)}; }, e);
  ok(!r3.mes && !r3.prox && !r3.ainda && /Confirmar: some de nov/.test(await p.evaluate(() => window.__conf)), `"Não tenho mais esta conta": pede confirmação e some deste mês em diante (${JSON.stringify(r3)})`);
  ok(!erros.length, 'sem erro na página: ' + erros.join(' | ')); await p.close();
}
async function extratoSemana(b) {
  const {p, erros} = await abrir(b, '2026-11-22'); await ir(p, '#inicio');
  ok(await p.evaluate(() => /Extrato da semana/.test((document.querySelector('#extSemana') || {}).innerText || '')), 'Hoje pede o extrato da semana (o Pix não avisa sozinho)');
  await p.click('#extSemana [data-a=extratoAdiar]'); await p.waitForTimeout(400);
  ok(!(await p.$('#extSemana')), '"Agora não" esconde o pedido');
  await p.evaluate(() => localStorage.removeItem('bolso:extratoAdiar')); await ir(p, '#contas'); await ir(p, '#inicio');
  await p.click('#extSemana [data-a=importarExtrato]'); await p.waitForTimeout(300);
  ok(await p.evaluate(() => document.querySelector('#imp-orig').value === 'conta' && /pdf/.test(document.querySelector('#imp-file').accept)), 'Mandar extrato abre já na conta e aceita PDF');
  const ja = await p.evaluate(() => window.__T.S.lanc.find(l => l.tipo === 'despesa' && !l.cartaoId && l.meio === 'pix' && l.data >= '2026-11-15' && l.data <= '2026-11-22' && !l.fixoId));
  // parecido: lançado à mão com outro valor (o banco cobrou 2% a mais) e 5 dias de diferença
  await p.evaluate(async () => { await window.__T.criarLanc({tipo:'despesa', valor:100, desc:'Farmacia Parecida', cat:'Farmácia', data:'2026-11-12', meio:'pix', nparc:1}); }); await p.waitForTimeout(500);
  const csv = `Data;Descrição;Valor\n20/11/2026;Pix enviado Padaria Teste Extrato;-23,50\n${ja.data.split('-').reverse().join('/')};Pix enviado ${ja.desc};-${String(ja.valor).replace('.', ',')}\n21/11/2026;Pagamento de fatura;-500,00\n17/11/2026;Pix enviado Drogaria X;-102,00`;
  await p.evaluate(t => { const f = document.querySelector('form[data-f=impLer]'); f.txt.value = t; f.requestSubmit(); }, csv); await p.waitForTimeout(900);
  const conf = await p.evaluate(() => document.querySelector('#sheet').innerText);
  ok(/novo/.test(conf) && /já lançado/.test(conf) && /ignorado: pagamento de fatura/.test(conf) && /Nada é lançado sem você/.test(conf), 'o extrato mostra o novo, o que já estava lançado e ignora o pagamento da fatura; nada é lançado sem você');
  const sel = await p.evaluate(() => window.__T.S.imp.itens.map(x => `${x.desc}:${x.sel ? 'marcado' : 'desmarcado'}${x.parece ? ':parece ' + x.parece.desc : ''}`));
  ok(sel.some(t => /Drogaria X:desmarcado:parece /.test(t)) && sel.some(t => /Padaria Teste Extrato:marcado/.test(t)) && /parece com [\s\S]*é o mesmo\?/.test(conf), `o que parece com algo lançado à mão (valor perto, até 7 dias) vem desmarcado e pergunta se é o mesmo (${sel.join(' · ')})`);
  ok(/Lançar os 1 marcado/.test(await p.evaluate(() => document.querySelector('#imp-go').textContent)), 'o botão lança só o que está marcado');
  await p.click('[data-a=impGravar]'); await p.waitForTimeout(900);
  const r = await p.evaluate(() => { const T = window.__T; return {novo:T.S.lanc.filter(l => /Padaria Teste Extrato/.test(l.desc)).length, ult:T.S.cfg.extratoUlt, card:!!document.querySelector('#extSemana')}; });
  ok(r.novo === 1 && r.ult === '2026-11-21' && !(await p.evaluate(() => window.__T.S.lanc.some(l => /Drogaria X/.test(l.desc)))), `grava só o que faltava e lembra até que dia veio o extrato (${JSON.stringify(r)})`);
  await ir(p, '#contas'); await ir(p, '#inicio');
  ok(!(await p.$('#extSemana')), 'com o extrato da semana mandado, o pedido some até a semana seguinte');
  ok(!erros.length, 'sem erro na página: ' + erros.join(' | ')); await p.close();
}
async function planejamento(b) {
  const {p, erros} = await abrir(b, '2026-11-22');
  await p.evaluate(() => document.querySelector('[data-a="menu"]').click()); await p.waitForTimeout(300);
  ok(await p.evaluate(() => !!document.querySelector('.mgrid a[href="#planejamento"]')), 'menu ☰ tem o botão Planejamento');
  await ir(p, '#contas'); await p.evaluate(() => { window.__T.S.contasAba = 'gastos'; window.__T.render(); }); await p.waitForTimeout(300); ok(await p.evaluate(() => !!document.querySelector('#cortar [data-a=irPlan]')), 'Mês › Dá para cortar tem o atalho Planejamento');
  await ir(p, '#planejamento');
  const d = await p.evaluate(() => { const T = window.__T, PP = T.projPool('2026-11'), CM = T.comidaMes('2026-11'), v = c => +document.querySelector(`input[data-pl="${CSS.escape(c)}"]`).value;
    const dia = PP.cats.filter(c => (PP.proj[c] || 0) > 0.5), com = CM.lista;
    return {ok:dia.every(c => Math.abs(v(c) - Math.round(PP.proj[c])) <= 1) && com.every(x => Math.abs(v(x.c) - Math.round(x.base)) <= 1), n:dia.length + com.length,
      tot:document.querySelector('#pl-tot').textContent, soma:Math.round(T.S && (dia.reduce((a, c) => a + PP.proj[c], 0) + com.reduce((a, x) => a + x.base, 0))), hist:!!document.querySelector('.pl-h'), media:document.body.innerText.includes('média')}; });
  ok(d.ok && d.n >= 4 && d.hist && d.media, `Planejamento já vem preenchido com o previsto de cada categoria (média ou o valor de vocês), com a média e os últimos meses (${d.n} categorias, total ${d.tot})`);
  const a0 = await p.evaluate(() => window.__T.podeGastar().total);
  const c = await p.evaluate(() => window.__T.projPool('2026-11').cats.find(c => window.__T.projPool('2026-11').proj[c] > 50));
  await p.click(`[data-a=plPasso][data-c="${c}"][data-d="10"]`); await p.waitForTimeout(200);
  const vis = await p.evaluate(() => !document.querySelector('#pl-foot').hidden && /1 mudança/.test(document.querySelector('#pl-foot-t').textContent));
  ok(vis, 'mexer num valor mostra "1 mudança" e o botão Salvar planejamento');
  await p.click('[data-a=plSalvar]'); await p.waitForTimeout(900);
  const r = await p.evaluate(c => ({orc:(window.__T.S.cfg.orc || {})[c], proj:window.__T.projPool('2026-11').proj[c], pode:window.__T.podeGastar().total, toast:(document.querySelector('#toast') || {}).textContent || ''}), c);
  ok(r.orc != null && Math.abs(r.pode - a0 - 10) < 1.5 && /Pode gastar/.test(r.toast), `Salvar grava em todos os meses e o pode gastar sobe 10 (${Math.round(a0)} → ${Math.round(r.pode)}; ${r.toast})`);
  // só em um mês à frente
  await p.click('[data-a=plMes][data-d="1"]'); await p.waitForTimeout(400);
  await p.evaluate(() => { document.querySelector('input[name=plesc][value=mes]').click(); }); await p.waitForTimeout(100);
  await p.evaluate(c => { const i = document.querySelector(`input[data-pl="${CSS.escape(c)}"]`); i.value = '7'; i.dispatchEvent(new Event('input', {bubbles:true})); }, c);
  await p.click('[data-a=plSalvar]'); await p.waitForTimeout(900);
  const r2 = await p.evaluate(c => ({dez:((window.__T.S.cfg.orcMes || {})['2026-12'] || {})[c], todos:(window.__T.S.cfg.orc || {})[c], pode:window.__T.podeGastar().total}), c);
  ok(r2.dez === 7 && r2.todos === r.orc && Math.abs(r2.pode - r.pode) < 0.5, `"Só em dez/26" muda só dezembro e não mexe no pode gastar de hoje (${JSON.stringify(r2)})`);
  // usar a média
  await p.click('[data-a=plMes][data-d="-1"]'); await p.waitForTimeout(400);
  await p.click(`[data-a=plMedia][data-c="${c}"]`); await p.click('[data-a=plSalvar]'); await p.waitForTimeout(900);
  ok(await p.evaluate(c => !(c in (window.__T.S.cfg.orc || {})), c), '"usar a média" volta a categoria para a média');
  ok(!erros.length, 'sem erro na página: ' + erros.join(' | ')); await p.close();
}
// O saldo depois de lançar, mudar, pagar e conferir: conta e vale sempre = conferido + entrou − saiu
async function saldoCerto(b) {
  const {p, erros} = await abrir(b, '2026-11-22'), H = '2026-11-22'; let mi = 0; const passa = () => p.clock.setFixedTime(new Date(new Date('2026-11-22T13:00:00').getTime() + ++mi * 6e4));
  const L = async o => { await passa(); return p.evaluate(async o => { const ids = await window.__T.criarLanc({tipo:'despesa', cat:'Lazer', meio:'pix', nparc:1, ...o}); await new Promise(z => setTimeout(z, 350)); return ids[0]; }, o); };
  const sal = () => p.evaluate(() => [window.__T.saldoHoje(), window.__T.saldoVAHoje()].map(x => Math.round(x * 100) / 100).join('/'));
  const clica = async (a, d = {}) => { await passa(); await p.evaluate(([a, d]) => { const b = document.createElement('button'); b.dataset.a = a; Object.assign(b.dataset, d); document.body.appendChild(b); b.click(); b.remove(); }, [a, d]); await p.waitForTimeout(500); };
  const cfg = async o => { await p.evaluate(async o => { await window.__T.saveCfg(o); }, o); await p.waitForTimeout(400); };
  const edita = async (id, o) => { await clica('editLanc', {id}); await p.evaluate(o => { const f = document.querySelector('form[data-f=lanc]'); Object.entries(o).forEach(([k, v]) => { f[k].value = v; }); f.requestSubmit(); }, o); await p.waitForTimeout(900); };
  const fecha = async () => { await clica('closeSheet'); };
  const em = await p.evaluate(() => new Date(Date.now() - 6e4).toISOString()), velho = '2026-11-20T09:00:00.000Z';
  await cfg({saldo:{v:1000, d:'2026-11-20', em:velho}, saldoVA:{v:500, d:'2026-11-20', em:velho}, faturasPagas:{}});
  await p.evaluate(async () => { const T = window.__T; for (const l of T.S.lanc.filter(l => l.data >= '2026-11-20' && l.data <= '2026-11-22')) await T.put(T.COLS.lanc, l.id, {...l, data:'2026-11-10', noSd:'ja'}); }); await p.waitForTimeout(500);
  const s0 = await sal(); ok(s0 === '1000/500', `parte do conferido (${s0})`);
  // 1) cada tipo de lançamento, uma vez só
  await L({valor:10, desc:'Pix', data:H}); await L({valor:20, desc:'Débito', data:H, meio:'debito'}); await L({valor:30, desc:'Vale', data:H, meio:'va', cat:'Mercado'}); await L({valor:5, desc:'VR', data:H, meio:'vr', cat:'Mercado'}); await L({tipo:'receita', valor:100, desc:'Entrou', data:H, cat:'Outras receitas'}); await L({tipo:'receita', valor:50, desc:'Vale caiu', data:H, meio:'va', cat:'Vale alimentação'});
  await L({valor:77, desc:'Crédito', data:H, meio:'credito', cartaoId:await p.evaluate(() => window.__T.S.cartoes[0].id)}); await L({valor:88, desc:'Agendado', data:'2026-11-29'});
  const s1 = await sal(); ok(s1 === '1070/515', `Pix, débito, VA, VR, entrada e vale que cai: cada um uma vez; crédito e agendado não mexem (${s1})`);
  // 2) mudou só a conta: o vale não vira "conferido", e o gasto do vale de ontem lançado hoje desconta
  await clica('saldoEdit'); const como = await p.innerText('#comoSaldo');
  ok(/Conferido em 20/.test(como) && /Entrou depois/.test(como) && /No vale agora/.test(como), 'Conferir saldo mostra como chegou: conferido + entrou − saiu');
  await p.fill('#sd-v', '900'); await p.click('form[data-f=saldo] button[type=submit]'); await p.waitForTimeout(700);
  const v2 = await L({valor:64.8, desc:'Almoço de ontem', data:'2026-11-21', meio:'vr', cat:'Restaurantes e lanches'}), s2 = await sal();
  ok(s2 === '900/450.2', `conferir só a conta não trava o vale: o almoço de ontem no VR desconta (${s2})`);
  // 3) lançado depois, com data de antes do conferido: não mexe calado, pergunta
  const a1 = await L({valor:40, desc:'Uber de ontem', data:'2026-11-21'}), a2 = await L({valor:15, desc:'Pão de ontem', data:'2026-11-21'}); await ir(p, '#hoje'); await p.waitForTimeout(300);
  ok(await sal() === '900/450.2' && /2 lançamentos já estavam no saldo/.test(await p.innerText('.foraSd')), 'gasto de antes do saldo conferido: a Hoje pergunta se já estava no saldo');
  await p.click(`.foraSd [data-a=sdResp][data-ids="${a1}"][data-r=tira]`); await p.waitForTimeout(900); await p.click(`.foraSd [data-a=sdResp][data-ids="${a2}"][data-r=ja]`); await p.waitForTimeout(900);
  const s3 = await sal(); ok(s3 === '860/450.2' && !(await p.$('.foraSd')), `"Tirar" desconta, "Já estava" não (${s3})`);
  // 4) mudar só a data não mexe no saldo, para trás e para frente
  const m1 = await L({valor:33, desc:'Troca de data', data:H}); const s4 = await sal(); await edita(m1, {data:'2026-11-19'}); await fecha(); const s5 = await sal(); await edita(m1, {data:'2026-11-21'}); await fecha(); const s6 = await sal();
  ok(s4 === '827/450.2' && s5 === s4 && s6 === s4, `mudar a data de um gasto que descontou não muda o saldo (${s4} → ${s5} → ${s6})`);
  await edita(a2, {data:H}); const aberto = await p.evaluate(() => /O saldo da conta muda/.test(document.querySelector('#sheet').innerText) && !document.querySelector('#sheet').hidden); await fecha();
  ok(await sal() === s4 && !aberto, 'mudar a data de um que já estava no saldo também não muda nem pergunta');
  await edita(m1, {valor:'43'}); await fecha(); ok(await sal() === '817/450.2', `depois de mudar a data, corrigir o valor desconta só a diferença (${await sal()})`);
  await edita(v2, {data:'2026-11-18'}); await fecha(); ok(await sal() === '817/450.2', 'no vale, mudar a data também não mexe no saldo');
  // 5) apagar volta certo na conta e no vale
  await p.evaluate(async ([a, b]) => { const T = window.__T; await T.S.db.collection(T.COLS.lanc).doc(a).delete(); await T.S.db.collection(T.COLS.lanc).doc(b).delete(); }, [m1, v2]); await p.waitForTimeout(700);
  ok(await sal() === '860/515', `apagar devolve o valor inteiro para a conta e para o vale (${await sal()})`);
  const va = await L({valor:12, desc:'Vale antigo', data:'2026-11-12', meio:'va', cat:'Mercado', noSd:'ja'}); await clica('editLanc', {id:va}); await p.click('[data-a=delLanc]'); await p.waitForTimeout(200); await p.click('[data-a=delLancS][data-s="1"]'); await p.waitForTimeout(900);
  ok(await sal() === '860/527', `apagar um gasto antigo do vale: pergunta e devolve ao vale (${await sal()})`);
  // 6) fatura: paga antes de conferir não sai de novo; paga hoje sai uma vez
  const c = await p.evaluate(() => window.__T.S.cartoes[0].id), paga = async d => { await clica('pagarFatura', {id:c, m:'2026-11'}); await p.fill('#pf-v', '200'); await p.fill('form[data-f=pagarFatura] [name=d]', d); await p.click('form[data-f=pagarFatura] button[type=submit]'); await p.waitForTimeout(700); };
  await paga('2026-11-20'); const f1 = await sal(); await paga(H); const f2 = await sal(); ok(f1 === '860/527' && f2 === '660/527', `fatura paga antes de conferir não sai duas vezes; paga hoje sai uma (${f1}, ${f2})`);
  // 7) conferir de novo com o mesmo valor não muda nada
  await clica('saldoEdit'); await p.click('form[data-f=saldo] button[type=submit]'); await p.waitForTimeout(700); ok(await sal() === '660/527', 'conferir sem mudar nada: o saldo fica igual');
  ok(!erros.length, 'saldo certo: sem erro na página ' + erros.join(' | ')); await p.close();
}
async function saldoApagar(b) {
  const {p, erros} = await abrir(b, '2026-11-22');
  // conferiu o saldo hoje; um Pix de antes já estava dentro dele
  await p.evaluate(async () => { const T = window.__T; await T.criarLanc({tipo:'despesa', valor:40, desc:'Pix Antes Conferir', cat:'Lazer', data:'2026-11-20', meio:'pix', nparc:1}); await T.criarLanc({tipo:'despesa', valor:60, desc:'Pix Errado Antes', cat:'Lazer', data:'2026-11-19', meio:'pix', nparc:1}); await T.criarLanc({tipo:'despesa', valor:25, desc:'Pix Corrigir Antes', cat:'Lazer', data:'2026-11-18', meio:'pix', nparc:1});
    await new Promise(r => setTimeout(r, 400)); await T.saveCfg({saldo:{v:1000, d:'2026-11-22', em:new Date().toISOString()}}); await new Promise(r => setTimeout(r, 400)); });
  await p.clock.setFixedTime(new Date(await p.evaluate(() => Date.now() + 6e4)));   // lançou um minuto depois de conferir
  await p.evaluate(async () => { const T = window.__T; await T.criarLanc({tipo:'despesa', valor:30, desc:'Pix Depois Conferir', cat:'Lazer', data:'2026-11-22', meio:'pix', nparc:1}); });
  await p.waitForTimeout(800);
  const sal = () => p.evaluate(() => window.__T.saldoHoje());
  const s0 = await sal(); ok(Math.abs(s0 - 970) < .01, `saldo = conferido 1.000 − Pix de depois 30 (${s0})`);
  const abre = async d => { await p.evaluate(d => { const l = window.__T.S.lanc.find(x => x.desc === d); const b = document.createElement('button'); b.dataset.a = 'editLanc'; b.dataset.id = l.id; document.body.appendChild(b); b.click(); b.remove(); }, d); await p.waitForTimeout(300); };
  // 1) apagar um de depois do saldo: volta sozinho, sem perguntar
  await abre('Pix Depois Conferir'); await p.click('[data-a=delLanc]'); await p.waitForTimeout(150);
  ok(!(await p.$('[data-a=delLancS]')), 'lançamento de depois do saldo conferido: só pede para tocar de novo');
  await p.click('[data-a=delLanc]'); await p.waitForTimeout(800); const s1 = await sal();
  ok(Math.abs(s1 - 1000) < .01, `apagou o de depois: o valor volta para o saldo sozinho (${s0} → ${s1})`);
  // 2) apagar um de antes: pergunta; "devolver" volta o valor
  await abre('Pix Antes Conferir'); await p.click('[data-a=delLanc]'); await p.waitForTimeout(200);
  const perg = await p.evaluate(() => document.querySelector('#sheet').innerText);
  ok(/já estava dentro do saldo/.test(perg) && /Excluir e devolver R\$\s*40,00 ao saldo/.test(perg) && /Excluir sem mexer no saldo/.test(perg), 'lançamento de antes do saldo conferido: pergunta se o dinheiro volta para a conta');
  await p.click('[data-a=delLancS][data-s="1"]'); await p.waitForTimeout(900); const s2 = await sal();
  ok(Math.abs(s2 - 1040) < .01 && !(await p.evaluate(() => window.__T.S.lanc.some(l => l.desc === 'Pix Antes Conferir'))), `"Excluir e devolver": some dos lançamentos e o saldo sobe 40 (${s1} → ${s2}); a Hoje, o Mês e o Ano usam esse mesmo saldo`);
  // 3) "sem mexer no saldo" (estava duplicado)
  await abre('Pix Errado Antes'); await p.click('[data-a=delLanc]'); await p.waitForTimeout(200); await p.click('[data-a=delLancS][data-s="0"]'); await p.waitForTimeout(900);
  ok(Math.abs(await sal() - s2) < .01, '"Excluir sem mexer no saldo": o saldo do banco fica como estava');
  // 4) corrigir o valor de um de antes: pergunta a diferença
  await abre('Pix Corrigir Antes'); await p.evaluate(() => { const f = document.querySelector('form[data-f=lanc]'); f.valor.value = '15'; f.requestSubmit(); }); await p.waitForTimeout(900);
  const q = await p.evaluate(() => document.querySelector('#sheet').innerText);
  ok(/O saldo da conta muda/.test(q) && /Devolver R\$\s*10,00 ao saldo/.test(q), 'mudou o valor de um lançamento de antes do saldo: pergunta se a diferença volta');
  await p.click('[data-a=saldoAj]'); await p.waitForTimeout(900);
  ok(Math.abs(await sal() - (s2 + 10)) < .01, `"Devolver R$ 10": o saldo sobe 10 (${await sal()})`);
  // 5) pelo chat: "apaga o último" de um gasto de antes oferece devolver
  await p.evaluate(async () => { const T = window.__T; await T.criarLanc({tipo:'despesa', valor:12, desc:'Pix Chat Antes', cat:'Lazer', data:'2026-11-21', meio:'pix', nparc:1}); });
  await p.waitForTimeout(500);
  await p.evaluate(async () => { const T = window.__T, l = T.S.lanc.find(x => x.desc === 'Pix Chat Antes'); await T.put(T.COLS.lanc, l.id, {...l, criado:'2026-11-21T10:00:00.000Z'}); }); await p.waitForTimeout(600);
  const r = await p.evaluate(async () => { const T = window.__T; T.abrirLancarChat && T.abrirLancarChat(); await new Promise(r => setTimeout(r, 300)); await T.enviarChat('apaga o último'); await new Promise(r => setTimeout(r, 1200)); return [...document.querySelectorAll('.bub.ai')].pop().innerText; });
  ok(/Devolver R\$\s*[\d.,]+ ao saldo/.test(r) && /já estava dentro do saldo/.test(r), `"apaga o último" no chat: oferece devolver ao saldo (${r.replace(/\n/g, ' ').slice(0, 160)})`);
  ok(!erros.length, 'sem erro na página: ' + erros.join(' | ')); await p.close();
}
async function lancExtras(b) {
  const {p, erros} = await abrir(b, '2026-12-08');
  const grava = (id, d) => p.evaluate(async ([id, d]) => { const db = await window.claude.use('db'); await db.collection('lanc').doc(id).set(d); await new Promise(r => setTimeout(r, 900)); await window.__T.processarCapturas(); await new Promise(r => setTimeout(r, 600)); }, [id, d]);
  // compra cancelada pelo banco: a notificação de estorno tira a compra e não vira entrada
  await p.evaluate(async () => { await window.__T.criarLanc({tipo:'despesa', valor:80, desc:'Loja Bela Moda', cat:'Compras', data:'2026-12-06', meio:'pix', nparc:1}); }); await p.waitForTimeout(400);
  await grava('cap-e1', {tipo:'receita', valor:80, desc:'Estorno Loja Bela Moda', data:'2026-12-08', mes:'2026-12', meio:'pix', nparc:1, cat:'Reembolso', revisar:true, cap:{app:'Nubank', titulo:'', texto:'', banco:'nubank', final:'', em:'2026-12-08T15:00:00.000Z'}, criado:'2026-12-08T15:00:00.000Z'});
  ok(await p.evaluate(() => !window.__T.S.lanc.some(l => /Bela Moda/.test(l.desc))), 'compra cancelada pelo banco sai sozinha (a compra e o estorno somem)');
  await grava('cap-e2', {tipo:'receita', valor:55, desc:'Estorno Loja Nunca Vista', data:'2026-12-08', mes:'2026-12', meio:'pix', nparc:1, cat:'Reembolso', revisar:true, cap:{app:'Nubank', titulo:'', texto:'', banco:'nubank', final:'', em:'2026-12-08T16:00:00.000Z'}, criado:'2026-12-08T16:00:00.000Z'});
  ok(await p.evaluate(() => window.__T.S.lanc.some(l => l.id === 'cap-e2')), 'estorno sem a compra correspondente continua como entrada para conferir');
  // várias compras para um cartão de uma vez
  await p.evaluate(async () => { const T = window.__T; for (const [d, v] of [['Sapato A', 41], ['Sapato B', 42]]) await T.criarLanc({tipo:'despesa', valor:v, desc:d, cat:'Compras', data:'2026-12-07', meio:'pix', nparc:1}); }); await p.waitForTimeout(400);
  await p.evaluate(() => { location.hash = '#extrato'; }); await p.waitForTimeout(500);
  await p.click('[data-a=extMais]'); await p.click('[data-a=selIni]'); await p.waitForTimeout(300);
  for (const d of ['Sapato A', 'Sapato B']) { await p.evaluate(d => [...document.querySelectorAll('[data-a=selLanc]')].find(x => x.innerText.includes(d)).click(), d); await p.waitForTimeout(250); }
  await p.click('[data-a=selMandar]'); await p.waitForTimeout(800);
  const mv = await p.evaluate(() => { const T = window.__T, c = T.cartaoPrincipal(); return T.S.lanc.filter(l => /^Sapato/.test(l.desc)).map(l => l.cartaoId === c.id && l.meio === 'credito' && l.mes === T.mesFatura('2026-12-07', c)); });
  ok(mv.length === 2 && mv.every(Boolean), 'marcar várias compras e mandar para o cartão: cada uma vai para a fatura certa');
  // cartão novo no meio do lançamento
  await p.evaluate(() => window.__T.formLanc()); await p.waitForTimeout(400);
  await p.fill('#l-valor', '99'); await p.fill('#l-desc', 'Fone'); await p.selectOption('#l-meio', 'novoCC'); await p.waitForTimeout(200);
  ok(await p.evaluate(() => !document.querySelector('#w-ncc').hidden), 'escolher "+ Novo cartão" mostra os campos do cartão ali mesmo');
  await p.fill('[name=ncNome]', 'Cartão Lilás'); await p.fill('[name=ncFecha]', '5'); await p.fill('[name=ncVence]', '12');
  await p.click('form[data-f=lanc] [type=submit]'); await p.waitForTimeout(900);
  const nc = await p.evaluate(() => { const T = window.__T, c = T.S.cartoes.find(x => x.nome === 'Cartão Lilás'), l = T.S.lanc.find(x => x.desc === 'Fone'); return {c:!!c, l:!!(l && c && l.cartaoId === c.id), lx:l ? l.cartaoId + '/' + l.meio : null, cid:c && c.id, sh:!!document.querySelector('form[data-f=lanc]'), t:(document.querySelector('.toast')||{}).innerText}; });
  ok(nc.c && nc.l, `cadastrar cartão no meio do lançamento: cria o cartão e lança nele (${JSON.stringify(nc)})`);
  ok(!erros.length, 'sem erro na página: ' + erros.join(' | '));
  await p.close();
}
async function variasContas(b) {
  const {p, erros} = await abrir(b, '2026-12-08');
  const s0 = await p.evaluate(() => window.__T.saldoHoje());
  ok(await p.evaluate(() => !window.__T.temContas()), 'sem conta extra: o saldo é o de sempre');
  await p.evaluate(async () => { const T = window.__T, em = '2026-12-08T00:00:00.000Z'; await T.saveCfg({contas:{inter:{nome:'Inter', tipo:'banco', saldo:{v:300, d:T.hoje(), em}}, cart:{nome:'Carteira', tipo:'dinheiro', saldo:{v:100, d:T.hoje(), em}}}}); await new Promise(r => setTimeout(r, 300)); });
  const s1 = await p.evaluate(() => window.__T.saldoHoje());
  ok(Math.abs(s1 - (s0 + 400)) < 0.01, `o saldo do app soma as contas (${s0} + 300 + 100 = ${s1})`);
  const pr = await p.evaluate(() => { const T = window.__T; return [T.parseRapido('padaria 12 no inter'), T.parseRapido('pipoca 8 em dinheiro')].map(x => ({c:x.contaId, m:x.meio, d:x.desc})); });
  ok(pr[0].c === 'inter' && pr[0].d === 'Padaria' && pr[1].c === 'cart' && pr[1].m === 'dinheiro', `escrever o nome da conta ou "em dinheiro" escolhe a conta (${JSON.stringify(pr)})`);
  await p.evaluate(async () => { await new Promise(r => setTimeout(r, 20)); const T = window.__T; await T.criarLanc({...T.parseRapido('padaria 12 no inter'), valor:12}); await new Promise(r => setTimeout(r, 400)); });
  const s2 = await p.evaluate(() => ({inter:window.__T.saldoContaId('inter'), tot:window.__T.saldoHoje(), pr:window.__T.saldoContaId('principal')}));
  ok(Math.abs(s2.inter - 288) < 0.01 && Math.abs(s2.tot - (s1 - 12)) < 0.01, `o gasto sai só do Inter (${s2.inter}) e do total (${s2.tot})`);
  // uma conta fixa que sai do Inter e é maior que o saldo dele: o app diz quanto passar
  const pt = await p.evaluate(async () => { const T = window.__T, f = T.S.fixos.find(x => x.tipo !== 'receita' && !x.cartaoId && T.valorFixo(x, T.ymNow()) > 300 && !T.pagoFixo(x, T.ymNow()) && +x.dia > 8);
    if (!f) return {semFixo:true}; const db = await window.claude.use('db'), {id, ...resto} = f; await db.collection('fixos').doc(id).set({...resto, contaId:'inter'}); await new Promise(r => setTimeout(r, 400));
    const r = T.planTransf(); return {f:f.desc, v:T.valorFixo(f, T.ymNow()), moves:r && r.moves}; });
  ok(pt.moves && pt.moves.length && pt.moves[0].para === 'inter' && pt.moves[0].de === 'principal' && Math.abs(pt.moves[0].v - Math.ceil(pt.v - 288)) <= 1, `quanto transferir: ${JSON.stringify(pt).slice(0, 220)}`);
  await p.evaluate(async () => { const T = window.__T; await T.saveCfg({transf:{t1:{de:'principal', para:'inter', v:5000, d:T.hoje(), em:new Date().toISOString()}}}); await new Promise(r => setTimeout(r, 300)); });
  const s3 = await p.evaluate(() => ({tot:window.__T.saldoHoje(), inter:window.__T.saldoContaId('inter'), mv:(window.__T.planTransf() || {moves:[]}).moves.filter(m => m.para === 'inter').length}));
  ok(Math.abs(s3.tot - s2.tot) < 0.01 && Math.abs(s3.inter - 5288) < 0.01 && s3.mv === 0, `transferir entre contas não muda o total nem vira gasto (${JSON.stringify(s3)})`);
  await p.evaluate(() => { location.hash = '#carteiras'; }); await p.waitForTimeout(600);
  const tela = await p.evaluate(() => document.querySelector('#main').innerText);
  ok(/Inter/.test(tela) && /Carteira/.test(tela) && /De qual conta sai cada uma/.test(tela), 'tela Contas e carteiras mostra as contas e de qual conta sai cada uma');
  ok(!erros.length, 'sem erro na página: ' + erros.join(' | '));
  await p.close();
}
async function telasMesAno(b) {
  const {L} = {L: (await import(require('url').pathToFileURL(require('path').join(__dirname, '..', 'app', 'lib', 'notificacao.js')).href)).lerNotificacao};
  ok(/transfer/.test(L({app:'Nubank', titulo:'Transferência enviada', texto:'Você transferiu R$ 500,00 para você mesmo no Banco Inter.'}).ignorar || ''), 'notificação de Pix para você mesmo não vira gasto');
  ok(L({app:'Nubank', titulo:'Pix recebido', texto:'Você recebeu um Pix de R$ 80,10 de Fulana de Tal para sua conta.'}).tipo === 'receita', 'Pix recebido de outra pessoa continua entrada');
  const {p, erros} = await abrir(b, '2026-12-08');
  ok(!(await p.$('.topo [data-a=falarLancar]')), 'Hoje: sem botão Falar no topo (o microfone fica no Lançar)');
  ok(!!(await p.$('#waFloat')), 'botão do WhatsApp flutuando aparece');
  await p.click('#waFloat'); await p.waitForTimeout(400);
  const nW = await p.evaluate(() => window.__T.S.lanc.length);
  await p.fill('.wa-box #s-rapido', 'padaria 12 no pix'); await p.press('.wa-box #s-rapido', 'Enter'); await p.waitForTimeout(1500);
  const wa = await p.evaluate(() => ({top: !!document.querySelector('.wa-top'), eu: [...document.querySelectorAll('.wa-box .bub.eu')].map(x => x.innerText).pop(), n: window.__T.S.lanc.length}));
  ok(wa.top && wa.eu === 'padaria 12 no pix' && wa.n === nW + 1, `botão do WhatsApp abre a conversa com cara de WhatsApp e lança ali (${wa.n - nW} lançamento)`);
  await p.evaluate(() => document.querySelector('[data-a=closeSheet]').click()); await p.waitForTimeout(300);
  await p.evaluate(() => { location.hash = '#contas'; }); await p.waitForTimeout(700);
  await p.evaluate(() => { window.__T.S.contasAba = 'calendario'; window.__T.render(); }); await p.waitForTimeout(300);
  const cal = await p.evaluate(() => { const T = window.__T, m = T.ymNow(), cel = [...document.querySelectorAll('#calDinheiro .cd[data-d]')], ult = cel[cel.length - 1], lm = T.linhaMes(m);
    return {n: cel.length, ult: ult && +ult.dataset.v, fim: lm.saldoD ? Math.round(lm.saldoD[lm.nd]) : null, cores: cel.some(c => /cd-(ok|warn|neg)/.test(c.className))}; });
  ok(cal.n > 0 && cal.cores, `Mês: calendário do dinheiro colorido (${cal.n} dias)`);
  ok(cal.fim != null && Math.abs(cal.ult - cal.fim) <= 1, `calendário: o último dia é o fim do mês do app (${cal.ult} × ${cal.fim})`);
  await p.click('[data-a=calMes][data-d="-1"]'); await p.waitForTimeout(500);
  await p.evaluate(() => { window.__T.S.contasAba = 'gastos'; window.__T.render(); }); await p.waitForTimeout(300);
  const rk = await p.evaluate(() => { const T = window.__T, m = T.S.calMes, isF = l => !!(l.fixoId || l.empId || l.fixo); const L = T.S.lanc.filter(l => l.tipo === 'despesa' && String(l.data || '').slice(0, 7) === m && !isF(l) && !l.grupo && !l.objId && l.cat !== 'Repasse');
    const by = {}; L.forEach(l => { by[l.cat] = (by[l.cat] || 0) + (+l.valor || 0); }); const top = Object.entries(by).sort((a, b) => b[1] - a[1])[0]; const e = document.querySelector('#ranking .rk');
    return {m, n: L.length, top: top && top[0], prim: e ? e.dataset.c : null}; });
  ok(rk.n > 0 && rk.prim === rk.top, `Mês: ranking das categorias de ${rk.m} começa pela maior (${rk.prim} × ${rk.top}, ${rk.n} gastos)`);
  await p.click('[data-a=calMes][data-d="1"]'); await p.waitForTimeout(400);
  await p.evaluate(() => { window.__T.S.contasAba = 'calendario'; window.__T.render(); }); await p.waitForTimeout(300);
  await p.click('#calDinheiro .cd[data-d]'); await p.waitForTimeout(300);
  await p.evaluate(() => { window.__T.S.contasAba = 'cartoes'; window.__T.render(); }); await p.waitForTimeout(400);
  const cc = await p.evaluate(() => [...document.querySelectorAll('.ccard')].map(x => x.innerText.replace(/\s+/g, ' ')));
  ok(cc.length > 0 && cc.every(t => /Fatura de/.test(t) && /vence/.test(t)), `cartões com a cor do banco: ${cc[0] || 'nenhum'}`);
  await p.evaluate(() => { location.hash = '#planos'; }); await p.waitForTimeout(700);
  const rg = await p.evaluate(() => { const e = document.querySelector('#regra503020'); return e ? e.innerText.replace(/\s+/g, ' ') : ''; });
  ok(/Essencial/.test(rg) && /Estilo de vida/.test(rg) && /(Sobrou|Faltou)/.test(rg), `Ano: 50/30/20 (${rg.slice(0, 120)})`);
  const n0 = await p.evaluate(() => window.__T.S.lanc.length);
  await p.evaluate(() => window.__T.enviarChat ? window.__T.enviarChat('transferi 500 para minha conta do inter') : null); await p.waitForTimeout(800);
  const tr = await p.evaluate(() => window.__T.S.chat ? window.__T.S.chat.slice(-1)[0].h : '');
  ok(/não é gasto/.test(tr || '') && await p.evaluate(() => window.__T.S.lanc.length) === n0, 'escrever "transferi 500 para minha conta do inter" não vira gasto');
  ok(!erros.length, 'sem erro na página: ' + erros.join(' | '));
  await p.close();
}
async function possoComprar(b) {
  const {p, erros} = await abrir(b, '2026-12-08');
  const sal = await p.evaluate(() => { const c = window.__T.podeGastar().cx; return {txt: document.querySelector('#bolsoConta').innerText, fim: c.fim}; });
  ok(sal.txt.includes('Fica no fim do mês') && sal.txt.replace(/\s/g, '').includes(('R$' + Math.round(sal.fim).toLocaleString('pt-BR')).replace(/\s/g, '')), `os saldos fecham no mesmo "fica no fim do mês" do app (${Math.round(sal.fim)})`);
  const n0 = await p.evaluate(() => window.__T.S.lanc.length), a = await p.evaluate(() => window.__T.podeGastar().total);
  await p.click('[data-a=posso]'); await p.fill('#ps-d', 'Lazer'); await p.fill('#ps-v', '50'); await p.waitForTimeout(600);
  const r = await p.evaluate(() => document.querySelector('#ps-res').innerText);
  const esp = Math.round(Math.max(0, a - 50)).toLocaleString('pt-BR');
  ok(r.includes('Pode gastar') && r.replace(/\s/g, '').includes(('→R$' + esp).replace(/\s/g, '')), `Posso comprar: Lazer 50 à vista baixa o pode gastar de ${Math.round(a)} para ${esp}: ${r.split('\n').slice(0, 2).join(' ')}`);
  ok(await p.evaluate(() => window.__T.S.lanc.length) === n0 && Math.abs(await p.evaluate(() => window.__T.podeGastar().total) - a) < 0.01, 'simular não grava nada e não muda o pode gastar');
  await p.click('[data-a=possoComo][data-v=parc]'); await p.waitForTimeout(600);
  ok((await p.evaluate(() => document.querySelector('#ps-res').innerText)).includes('não muda o pode gastar'), 'parcelado: o pode gastar não muda');
  await p.fill('#ps-v', '3000'); await p.waitForTimeout(600); await p.click('[data-a=possoMelhor]'); await p.waitForFunction(() => /Melhor|Nenhum jeito/.test((document.querySelector('#ps-melhor') || {}).innerText || ''), null, {timeout:30000});
  const mel = await p.evaluate(() => ({t:document.querySelector('#ps-melhor').innerText, n:document.querySelectorAll('#ps-melhor .sl-r').length, lanc:window.__T.S.lanc.length}));
  ok(mel.n >= 5 && mel.lanc === n0 && /À vista em|1x|x de/.test(mel.t), `melhor dia e jeito de pagar compara ${mel.n} opções sem gravar: ${mel.t.split('\n').slice(0, 2).join(' ')}`);
  ok(!erros.length, 'sem erro na página: ' + erros.join(' | '));
  await p.close();
}
async function capturaBanco(b) {
  const {lerNotificacao: L} = await import(require('url').pathToFileURL(require('path').join(__dirname, '..', 'app', 'lib', 'notificacao.js')).href);
  let r = L({app:'Nubank', titulo:'Compra aprovada', texto:'Compra de R$ 45,90 APROVADA em PADARIA PAO QUENTE para o cartão com final 1234.'});
  ok(r.tipo === 'despesa' && r.valor === 45.9 && r.meio === 'credito' && r.final === '1234' && r.desc === 'Padaria Pao Quente', `compra no crédito do Nubank: ${JSON.stringify(r)}`);
  r = L({app:'Nubank', titulo:'Pix recebido', texto:'Você recebeu um Pix de R$ 80,10 de Fulana de Tal.'});
  ok(r.tipo === 'receita' && r.valor === 80.1 && r.meio === 'pix', 'Pix recebido vira entrada');
  r = L({app:'Nubank', titulo:'Pix enviado', texto:'Você enviou um Pix de R$ 50,00 para Maria da Silva.'});
  ok(r.tipo === 'despesa' && r.meio === 'pix' && r.desc === 'Maria da Silva', 'Pix enviado vira gasto na conta');
  r = L({app:'Pluxee', titulo:'Compra realizada', texto:'Compra aprovada de R$ 30,00 em RESTAURANTE SABOR. Saldo disponível: R$ 500,00'});
  ok(r.valor === 30 && r.meio === 'va', 'vale: pega o valor da compra (não o saldo) e sai do vale');
  ok(['Sua fatura fechou|A fatura de R$ 1.200,00 vence dia 01/01.', 'Compra recusada|Compra de R$ 300,00 recusada em LOJA X.', 'Pix agendado|Seu Pix de R$ 200,00 para Ana está agendado para 10/12.']
    .every(x => L({app:'Nubank', titulo:x.split('|')[0], texto:x.split('|')[1]}).ignorar), 'fatura, compra recusada e Pix agendado não viram lançamento');
  const {p, erros} = await abrir(b, '2026-12-08');
  const grava = (id, d) => p.evaluate(async ([id, d]) => { const db = await window.claude.use('db'); await db.collection('lanc').doc(id).set(d); await new Promise(r => setTimeout(r, 900)); await window.__T.processarCapturas(); await new Promise(r => setTimeout(r, 600)); }, [id, d]);
  const cap = (app, valor, desc, meio, extra = {}) => ({tipo:'despesa', valor, desc, data:'2026-12-08', mes:'2026-12', meio, nparc:1, cat:'Outros', revisar:true, cap:{app, titulo:'', texto:'', banco:'nubank', final:'', em:'2026-12-08T15:00:00.000Z'}, criado:'2026-12-08T15:00:00.000Z', ...extra});
  await grava('cap-a1', cap('Nubank', 45.9, 'Padaria Pao Quente', 'credito'));
  let l = await p.evaluate(() => { const T = window.__T, x = T.S.lanc.find(y => y.id === 'cap-a1'), c = T.cartaoPrincipal(); return x && {cartaoId:x.cartaoId, mes:x.mes, ok:x.cap.ok, rev:x.revisar, cat:x.cat, esp:c && c.id, mesEsp:c && T.mesFatura('2026-12-08', c)}; });
  ok(l && l.ok && l.rev && l.cartaoId && l.cartaoId === l.esp && l.mes === l.mesEsp, `compra no crédito vai para o cartão principal, na fatura certa (${l && l.mes}), e fica para revisar`);
  await p.evaluate(async () => { await window.__T.criarLanc({tipo:'despesa', valor:33.33, desc:'Mercado do bairro', cat:'Mercado', data:'2026-12-08', meio:'pix', nparc:1}); }); await p.waitForTimeout(400);
  await grava('cap-a2', cap('Nubank', 33.33, 'Mercado Bairro Ltda', 'pix', {criado:'2026-12-08T23:00:00.000Z', cap:{app:'Nubank', titulo:'', texto:'', banco:'nubank', final:'', em:'2026-12-08T23:00:00.000Z'}}));
  ok(await p.evaluate(() => !window.__T.S.lanc.some(y => y.id === 'cap-a2') && window.__T.S.lanc.filter(y => y.valor === 33.33).length === 1), 'o que já foi lançado à mão não duplica: a notificação é juntada');
  await p.evaluate(() => { location.hash = '#hoje'; window.__T.render(); }); await p.waitForTimeout(300);
  ok(/chegou pela notificação/.test(await p.evaluate(() => (document.querySelector('#cap-hoje') || {}).textContent || '')), 'a tela Hoje avisa que chegou lançamento pela notificação para conferir');
  // assistente: depois de gerar a chave, o app espera a primeira notificação e avisa "Funcionou!"
  await p.evaluate(() => { window.__T.S.capEspera = Date.now(); });
  const em1 = await p.evaluate(() => new Date().toISOString());
  await grava('cap-a3', cap('VR Benefícios', 21.5, 'Restaurante Sabor', 'vr', {cap:{app:'VR Benefícios', titulo:'', texto:'', banco:'', final:'', em:em1}}));
  ok(await p.evaluate(() => !window.__T.S.capEspera && /Funcionou/.test(document.body.innerText)), 'a primeira notificação que chega depois de ligar mostra "Funcionou!"');
  r = L({app:'VR Benefícios', titulo:'Compra aprovada', texto:'Compra de R$ 31,20 no cartão VR Refeição em RESTAURANTE SABOR'});
  ok(r.meio === 'vr' && r.valor === 31.2, 'notificação do vale refeição sai do VR, não do VA');
  ok(!erros.length, `captura: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 11) Mais de um controle no mesmo e-mail (ex.: ver o da família e cuidar da casa da mãe): o topo mostra qual está aberto e o menu troca,
//     inclusive para quem só vê (o botão Abrir funciona no modo "só ver")
async function controles(b) {
  const {p, erros} = await abrir(b, '2026-11-22', 2500);
  await p.evaluate(() => { window.__trocouPara = null; window.__casa = {papel:() => 've', whats:() => null, casas:() => [{id:'fam', nome:'Controle da família', papel:'ve', ativa:true}, {id:'mae', nome:'Casa da mãe', papel:'dono'}], casaAtual:() => ({id:'fam', nome:'Controle da família'}), trocar:async id => { window.__trocouPara = id; }}; window.__T.render(); });
  await ir(p, '#inicio');
  ok(/Controle da família ▾/.test(await p.evaluate(() => document.querySelector('.topo').innerText)), 'o topo mostra qual controle está aberto');
  await p.click('.topo [data-a="menu"]'); await p.waitForTimeout(300);
  const menu = await p.evaluate(() => document.querySelector('#sheet').innerText);
  ok(/CONTROLES/.test(menu) && /Casa da mãe/.test(menu) && /você controla/.test(menu) && /só ver/.test(menu), 'o menu ☰ lista os controles e o papel em cada um');
  const bt = p.locator('#sheet [data-a="trocarCasa"]');
  ok(await bt.count() === 1 && await bt.isVisible(), 'quem só vê o controle da família ainda vê o botão Abrir da Casa da mãe');
  await bt.click(); await p.waitForTimeout(300);
  ok(await p.evaluate(() => window.__trocouPara) === 'mae', 'Abrir troca para a Casa da mãe');
  ok(!erros.length, `controles: sem erro na página${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// 12) As correções únicas combinadas com o dono para a casa dele (limites dele, dia 1, Nubank…) nunca mexem no controle de um cliente;
//     e o aviso de mês apertado diz quanto falta para o mês seguinte não usar o cartão (e não "livre de só R$ X")
async function controleCliente(b) {
  const roda = async cliente => { const p = await b.newPage({viewport:{width:390, height:844}}), erros = []; p.on('pageerror', e => erros.push(e.message));
    await p.clock.setFixedTime(new Date('2026-11-22T10:00:00'));
    if (cliente) await p.addInitScript(() => { window.__casa = {papel:() => 'dono', email:() => 'cliente@teste.com', dono:() => 'cliente@teste.com', whats:() => null}; });   // abre já como controle de cliente
    await p.goto(ARQ); await p.waitForTimeout(1500);
    await p.evaluate(async () => { const S = window.__T.S;
      const cfg = {...S.cfg, orc:{Mercado:500, Lazer:80}}; ['ajLim2611', 'ajDias2611', 'ajPago2611', 'ajMedia2611', 'ajCart2611', 'cartaoPrincipal'].forEach(k => { delete cfg[k]; });
      await S.db.doc('config/geral').set(cfg); window.__T.render(); });
    await p.waitForTimeout(9000);
    const r = await p.evaluate(() => { const o = window.__T.S.cfg.orc || {}; return {merc:o.Mercado, lazer:o.Lazer}; }); await p.close(); return {r, erros}; };
  const dono = await roda(false), cli = await roda(true);
  ok(dono.r.merc === 1700 && dono.r.lazer === undefined, `na casa do dono as correções combinadas rodam (Mercado ${dono.r.merc}, Lazer pela média)`);
  ok(cli.r.merc === 500 && cli.r.lazer === 80, `no controle de um cliente nada é trocado (Mercado ${cli.r.merc}, Lazer ${cli.r.lazer})`);
  const {p, erros} = await abrir(b, '2026-11-22', 1500);
  await p.evaluate(() => { const S = window.__T.S; return S.db.doc('config/geral').set({...S.cfg, folgaExtra:50000}); }); await p.waitForTimeout(300);
  const av = await p.evaluate(() => { window.__T.render(); return window.__T.alertasMes(window.__T.ymNow()).map(a => a.h).join(' | '); });
  ok(/não usar o cartão, faltam/.test(av) && !/fecha apertado: livre no fim de só/.test(av), `aviso de mês apertado diz quanto falta para o mês seguinte (${av.replace(/<[^>]+>/g, '').slice(0, 110)}…)`);
  ok(![...dono.erros, ...cli.erros, ...erros].length, `controle de cliente: sem erro na página${[...dono.erros, ...cli.erros, ...erros][0] ? ' → ' + [...dono.erros, ...cli.erros, ...erros][0] : ''}`); await p.close();
}

// Lançamentos, Contas fixas, Guardado, Planejamento e Ajustes no desenho novo: tudo soma e tudo é alcançado
async function telasMenu(b) {
  const {p, erros} = await abrir(b, '2026-12-08', 6000, false);
  await ir(p, '#extrato'); await p.click('main .mesnav [data-d="-1"]'); await p.waitForTimeout(300);
  const ex = await p.evaluate(() => { const T = window.__T, S = T.S, n = t => Math.round(+String(t || '0').replace(/[^\d,]/g, '').replace(',', '.') * 100), D = [...document.querySelectorAll('.exd')], tot = {e:0, s:0};
    const ok = D.every(d => { let e = 0, s = 0; d.querySelectorAll('.ln .lv .num').forEach(x => { if (x.textContent.trim()[0] === '+') e += n(x.textContent); else s += n(x.textContent); }); const h = [...d.querySelectorAll('.exv .num')].map(x => x.textContent), he = n(h.find(x => x[0] === '+')), hs = n(h.find(x => x[0] !== '+')); tot.e += e; tot.s += s; return e === he && s === hs; });
    const rep = S.lanc.filter(l => T.noExtrato(l, S.mes) && l.cat === 'Repasse'), topo = [...document.querySelectorAll('.phd .num')].map(x => n(x.textContent)), re = q => Math.round(rep.filter(q).reduce((a, l) => a + +l.valor, 0) * 100);
    return {ok, n:D.length, e:Math.abs(topo[0] - (tot.e - re(l => l.tipo === 'receita'))) <= 100, s:Math.abs(topo[1] - (tot.s - re(l => l.tipo !== 'receita'))) <= 100, prev:!!document.querySelector('[data-dob=extPrev]')}; });
  ok(ex.ok && ex.n > 1 && ex.e && ex.s, `Lançamentos: cada dia soma as linhas dele, e os dias somam o Entrou e o Saiu do topo (${ex.n} grupos) ${JSON.stringify(ex)}`);
  await p.click('[data-a=extF]'); await p.click('[data-a=fTipo][data-v=receita]'); await p.waitForTimeout(200);
  ok(await p.evaluate(() => /Filtrar \(1\)/.test(document.querySelector('[data-a=extF]').textContent) && [...document.querySelectorAll('#ext-list .ln .lv .num')].every(x => x.textContent.trim()[0] === '+')), 'Lançamentos: o filtro mostra quantos estão ligados e só as entradas'); await p.click('[data-a=fTipo][data-v=""]'); await p.click('main .vmes'); await p.waitForTimeout(300);
  await ir(p, '#fixos');
  const fx = await p.evaluate(async () => { const n = t => Math.round(+String(t || '0').replace(/[^\d,]/g, '').replace(',', '.') * 100), so = (q, r) => [...document.querySelectorAll(q)].reduce((a, e) => a + n(e.textContent), 0), le = () => { const t = n((document.querySelector('#fxTot .big1') || {}).textContent), G = ['#fxFalta', '#fxFoi'].filter(q => document.querySelector(q)); return {t, ok:G.length > 0 && G.every(q => so(q + ' .ln .lv .num') === n(document.querySelector(q + ' .lsh .num').textContent)) && G.reduce((a, q) => a + n(document.querySelector(q + ' .lsh .num').textContent), 0) === t}; };
    const c = le(); document.querySelector('[data-a=fxAba][data-v=rendas]').click(); await new Promise(r => setTimeout(r, 200)); const r = le(); document.querySelector('[data-a=fxAba][data-v=contas]').click(); await new Promise(r => setTimeout(r, 200)); return {c, r}; });
  ok(fx.c.ok && fx.r.ok && fx.c.t > 0 && fx.r.t > 0, `Contas fixas: falta sair + já saíram = todo mês, nas contas e nas rendas ${JSON.stringify(fx)}`);
  await ir(p, '#contas');
  ok(await p.evaluate(t => Math.abs(+document.querySelector('a.ln[href="#fixos"] .num').textContent.replace(/\D/g, '') - t / 100) <= 1, fx.c.t), 'Mês e Contas fixas mostram o mesmo total de contas fixas');
  await ir(p, '#guardado');
  const gd = await p.evaluate(async () => { const n = e => +e.textContent.replace(/\D/g, ''), T = window.__T, r = []; const bs = [...document.querySelectorAll('.gdg button')].map(b => b.dataset.m); for (const m of bs.slice(0, 8)) { document.querySelector(`.gdg [data-m="${m}"]`).click(); await new Promise(z => setTimeout(z, 30)); const L = [...document.querySelectorAll('.gdd > div:not(.tt) .num')].reduce((a, e) => a + n(e), 0), t = n(document.querySelector('.gdd .tt .num')); r.push(L === t && Math.abs(t - T.guardadoMesAMes().out.find(x => x.m === m).total) <= 1); }
    return {n:r.length, ok:r.every(Boolean), cx:document.querySelectorAll('#gdCx .ln').length, objs:T.S.objs.filter(o => o.status !== 'concluido').length}; });
  ok(gd.n > 3 && gd.ok && gd.cx === gd.objs, `Guardado: em cada mês as caixinhas somam o fim do mês, e nenhuma caixinha some da lista (${gd.n} meses, ${gd.cx} × ${gd.objs})`);
  await ir(p, '#planejamento');
  const pl = await p.evaluate(() => { const n = q => +document.querySelector(q).textContent.replace(/\D/g, ''), so = q => [...document.querySelectorAll(q + ' input[data-pl]')].reduce((a, e) => a + +e.value, 0), k = document.querySelectorAll('input[data-pl]').length; return {t:n('#pl-tot'), d:n('#pl-td'), c:n('#pl-tc'), ok:Math.abs(so('#plDia') - n('#pl-td')) <= k && Math.abs(so('#plCom') - n('#pl-tc')) <= k}; });
  ok(pl.ok && Math.abs(pl.t - pl.d - pl.c) <= 1, `Planejamento: as categorias somam o dia a dia e a comida, e os dois somam o total ${JSON.stringify(pl)}`);
  // Ajustes: cada linha abre só o assunto dela; o botão de voltar do celular funciona
  await ir(p, '#ajustes'); const subs = await p.evaluate(() => [...document.querySelectorAll('main a.ln')].map(a => a.getAttribute('href'))), ruins = [];
  for (const h of subs) { await ir(p, h); if (!await p.evaluate(h => window.__T.S.view === 'ajustes' && !!document.querySelector('#aj-' + h.split('/')[1]) && document.querySelector('[id^="aj-"]').innerText.trim().length > 20 && document.querySelectorAll('main a.ln[href^="#ajustes/"]').length === 0, h)) ruins.push(h); }
  await p.goBack(); await p.waitForTimeout(300);
  ok(subs.length >= 6 && !ruins.length && ['conta', 'meta', 'categorias', 'cor', 'backup', 'dicas'].every(k => subs.includes('#ajustes/' + k)), `Ajustes: ${subs.length} assuntos, cada um na sua tela ${ruins.join(' ')}`);
  await ir(p, '#ajustes/conta'); await p.fill('form[data-f=plano] [name=chequeDias]', '7'); await p.click('form[data-f=plano] button[type=submit]'); await p.waitForTimeout(500);
  ok(await p.evaluate(() => { const c = window.__T.S.cfg.cheque || {}; return +c.dias === 7; }), 'Ajustes › Conta e cheque especial: salvar grava');
  for (const w of [360, 375, 1200]) { await p.setViewportSize({width:w, height:800}); for (const h of ['#extrato', '#fixos', '#guardado', '#planejamento', '#ajustes']) { await ir(p, h); const l = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (l > 1) ok(false, `${h} passa da largura em ${w}px (${l})`); } }
  ok(!erros.length, 'telas do menu: sem erro na página ' + erros.join(' | ')); await p.close();
}

// 13) Todas as telas abrem sem erro
async function telas(b) {
  const {p, erros} = await abrir(b, '2026-11-22', 2500);
  for (const v of ['inicio', 'contas', 'planos', 'ajuda', 'extrato', 'guardado', 'mes', 'fixos', 'cartoes', 'emprestimos', 'ajustes']) await ir(p, '#' + v);
  await ir(p, '#contas'); for (let i = 0; i < 4; i++) { await p.click('[data-a="calMes"][data-d="1"]'); await p.waitForTimeout(200); }
  await ir(p, '#inicio'); await p.locator('[data-a="porDiaDet"]').first().click(); await p.waitForTimeout(300);
  ok(!erros.length, `todas as telas abrem sem erro${erros.length ? ' → ' + erros[0] : ''}`); await p.close();
}

// Auditoria de 22/12: fatura adiantada, viagem no crédito depois do fechamento, repasse na fatura, parcelas pagas, viagem fora da casa, conta fixa em dobro
async function auditoriaDez(b) {
  const {p, erros} = await abrir(b, '2026-11-22'); const esp = ms => p.waitForTimeout(ms);
  const fecha = () => p.evaluate(() => { const T = window.__T; T.render(); const f = T.fluxo().find(x => x.m === '2026-12'), lm = T.linhaMes('2026-12'); return {livre:f.livre, conta:f.contaFim, mes:lm.saldoD[lm.nd], saldo:T.saldoHoje()}; });
  // compra no cartão verde (fatura de dezembro) e repasse no cartão azul: Mês e Ano fecham dezembro igual
  await p.evaluate(async () => { const T = window.__T; await T.put(T.COLS.lanc, 'aud-verde', {tipo:'despesa', valor:300, desc:'Loja Verde', cat:'Compras', data:'2026-11-05', mes:'2026-12', meio:'credito', cartaoId:'verde', grupo:'aud-g', parc:1, nparc:2, criado:'2026-11-05T12:00:00.000Z'});
    await T.put(T.COLS.lanc, 'aud-verde2', {tipo:'despesa', valor:300, desc:'Loja Verde', cat:'Compras', data:'2026-12-05', mes:'2027-01', meio:'credito', cartaoId:'verde', grupo:'aud-g', parc:2, nparc:2, criado:'2026-11-05T12:00:00.000Z'}); }); await esp(500);
  const a = await fecha();
  await p.evaluate(async () => { const T = window.__T; await T.put(T.COLS.lanc, 'aud-rep', {tipo:'despesa', valor:80, desc:'Compra do amigo', cat:'Repasse', data:'2026-11-06', mes:'2026-12', meio:'credito', cartaoId:'azul', criado:'2026-11-06T12:00:00.000Z'}); }); await esp(500);
  const r = await fecha();
  ok(Math.abs(a.livre - r.livre - 80) < 1 && Math.abs(r.conta - r.mes) < 1.5, `repasse no cartão sai com a fatura no Ano e no Mês (Ano ${Math.round(r.conta)}, Mês ${Math.round(r.mes)})`);
  // paga a fatura de dezembro adiantada: sai da conta hoje e não sai de novo em dezembro
  await p.evaluate(async () => { const T = window.__T, c = T.S.cartoes.find(x => x.id === 'verde'), v = T.faturaPrev(c, '2026-12').lanc; await T.saveCfg({faturasPagas:{...(T.S.cfg.faturasPagas || {}), 'verde_2026-12':{v, em:new Date().toISOString()}}}); }); await esp(500);
  const g = await fecha();
  ok(g.saldo < r.saldo - 299 && Math.abs(g.livre - r.livre) < 1 && Math.abs(g.conta - g.mes) < 1.5, `fatura do mês que vem paga adiantado não é descontada de novo (dezembro: ${Math.round(r.livre)} → ${Math.round(g.livre)})`);
  await ir(p, '#cartoes');
  ok(await p.evaluate(() => { const el = [...document.querySelectorAll('main .row')].find(x => /Loja Verde/.test(x.innerText) && /parcela/.test(x.innerText)); return !!el && /parcela 2 de 2/.test(el.innerText) && /faltam R\$\s*300,00/.test(el.innerText); }), 'parcela de fatura já paga não conta mais como dívida');
  // viagem no crédito com dias depois do fechamento (25): vai para a fatura seguinte
  const f = await p.evaluate(async () => { const T = window.__T, c = T.S.cartoes.find(x => x.id === 'azul'), pl = m => Math.round(T.faturaPrev(c, m).plano), d0 = pl('2026-12'), j0 = pl('2027-01');
    await T.S.db.doc('objetivos/aud-v').set({nome:'Serra (20/11 a 30/11)', tipo:'viagem', alvo:'2026-11', status:'ativo', passos:[], movs:[], itens:[{id:'s1', cat:'Gasolina', prev:400, meio:'cc:azul', quando:'27/11 a 30/11'}, {id:'s2', cat:'Passeio', prev:200, meio:'cc:azul', quando:'23/11'}, {id:'s3', cat:'Mercado da serra', prev:100}]});
    await new Promise(r => setTimeout(r, 500)); T.render(); return {dez:pl('2026-12') - d0, jan:pl('2027-01') - j0}; });
  ok(f.dez === 200 && f.jan === 400, `gasto da viagem no cartão cai na fatura do dia dele: dezembro ${f.dez}, janeiro ${f.jan}`);
  // viagem que passou do plano: a Hoje diz que passou; e o mercado da viagem não vira aviso do mercado de casa
  await p.evaluate(async () => { await window.__T.criarLanc({tipo:'despesa', valor:2500, desc:'Mercado da serra', cat:'Mercado', data:'2026-11-22', meio:'pix', nparc:1, objId:'aud-v', objItem:'s3'}); }); await esp(500); await ir(p, '#contas'); await ir(p, '#inicio');
  const v = await p.evaluate(() => ({t:(document.getElementById('viagemHoje') || {}).innerText || '', rw:window.__T.resumoWhats().viagem, merc:window.__T.resumo('2026-11').porCatVar.Mercado || 0, al:window.__T.alertasMes('2026-11').map(x => x.h).filter(h => /<b>Mercado<\/b>/.test(h)).join(' ')}));
  ok(/Passou do plano\s*−\s*R\$\s*1\.800/.test(v.t) && !/ainda pode|Sobra do plano/.test(v.t) && v.rw.passou === 1800, `viagem acima do plano: a Hoje e o lembrete dizem quanto passou (${v.t.replace(/\s+/g, ' ').slice(0, 90)})`);
  ok(v.merc < 2500 && !/2\.[5-9]\d\d/.test(v.al), `o mercado da viagem não conta no mercado de casa (${Math.round(v.merc)})`);
  // conta fixa lançada à mão: pergunta e, no "É a mesma", para de contar duas vezes
  const n0 = await p.evaluate(async () => { const T = window.__T; await T.put(T.COLS.fixos, 'aud-fx', {ativo:true, inicio:'2026-11', tipo:'despesa', desc:'Robô (assinatura)', valor:114.4, cat:'Assinaturas', dia:25, meio:'credito', cartaoId:'azul'});
    await T.criarLanc({tipo:'despesa', valor:110, desc:'Robô ia', cat:'Assinaturas', data:'2026-11-20', meio:'credito', cartaoId:'azul', nparc:1}); await new Promise(r => setTimeout(r, 500)); return T.faturaPrev(T.S.cartoes.find(x => x.id === 'azul'), '2027-01').assin; });
  await ir(p, '#contas'); await ir(p, '#inicio');
  ok(/Você lançou "Robô ia"[\s\S]*É a conta fixa Robô \(assinatura\)\?/.test(await p.evaluate(() => (document.querySelector('#lembHoje') || {}).innerText || '')), 'conta fixa lançada à mão: a Hoje pergunta se é a mesma');
  await p.click('#lembHoje [data-a=fixoIgual]'); await esp(600);
  const n1 = await p.evaluate(() => { const T = window.__T; return {a:T.faturaPrev(T.S.cartoes.find(x => x.id === 'azul'), '2027-01').assin, q:!!document.querySelector('#lembHoje [data-a=fixoIgual]'), l:T.S.lanc.find(x => x.desc === 'Robô ia')}; });
  ok(Math.abs(n0 - n1.a - 114.4) < 0.01 && !n1.q && n1.l.fixoId === 'aud-fx' && n1.l.valor === 110, `"É a mesma" liga à conta fixa e tira a conta em dobro (${n0} → ${n1.a})`);
  ok(!(await p.$('#tetoConvite')), 'quem já tem média não recebe o convite de calcular quanto dá para gastar');
  ok(!erros.length, 'sem erro na página: ' + erros.join(' | ')); await p.close();
}
(async () => {
  const b = await chromium.launch();
  // os testes leem os números de todas as partes, então abrem todas; o padrão (partes fechadas) tem a seção "Telas limpas"
  const nova = b.newPage.bind(b); b.newPage = async ({tudoAberto = true, ...o} = {}) => { const p = await nova(o); if (tudoAberto) await p.addInitScript(() => localStorage.setItem('bolso:dob', '["todas"]')); return p; };
  try {
    secao('As contas batem'); for (const d of ['2026-11-22', '2026-11-26', '2026-12-31', '2027-02-28']) await contasBatem(b, d);
    secao('Cada gasto mexe no número certo'); await gastos(b);
    secao('Gasto com data futura é agendado'); await agendado(b);
    secao('Mês à frente não mexe no pode gastar'); await futuroNaoMexe(b);
    secao('Categoria estourada ainda desconta'); await estourada(b);
    secao('Confirmação mostra o efeito'); await confirmacao(b);
    secao('Pode gastar pela média e pelo dinheiro'); await regrasPode(b);
    secao('Tela Hoje clara e regra proporcional única'); await hojeClara(b);
    secao('Contas e Planos claros'); await contasPlanos(b);
    secao('Senha do aparelho'); await seguranca(b);
    secao('Celular'); await celular(b);
    secao('Abrir rápido com internet lenta'); await swRapido();
    secao('Começar do zero e menu que cresce'); await comecarZero(b);
    secao('Auditoria: teto, frases, só ver e ajustes por caminho'); await auditoria2(b);
    secao('Hoje, Mês e Ano'); await telasNovas(b);
    secao('O que ainda enganava, teto calculado e WhatsApp'); await auditoria3(b);
    secao('Mês e Ano: o mesmo dinheiro a mais'); await mesmoDinheiro(b);
    secao('Controle da viagem e calendário por dia'); await viagemControle(b);
    secao('Viagem no Mês, uma semana antes, Ajuda e resultado'); await viagemAvisos(b);
    secao('Viagem: previsão das linhas abertas'); await viagemPrevisao(b);
    secao('Trocar minha senha'); await trocarSenha(b);
    secao('Olhinho esconde os valores'); await olhinho(b);
    secao('Linha da viagem de cada gasto'); await linhasViagem(b);
    secao('Guardado cobre mês negativo'); await guardadoCobre(b);
    secao('Cheque especial até o dinheiro entrar'); await chequeEspecial(b);
    secao('Viagem: não previsto vai para Imprevistos'); await imprevistosViagem(b);
    secao('Datas no chat'); await datasChat(b);
    secao('Reserva do carro'); await reserva(b);
    secao('Mudar valor no mês seguinte'); await mudarMes(b);
    secao('Folga calculada e média em todos os meses'); await folgaMedia(b);
    secao('Crédito previsto só no cartão principal'); await cartaoPrincipal(b);
    secao('Mudar o previsto na hora'); await projManual(b);
    secao('Mudar pelo texto (chat)'); await mudarTexto(b);
    secao('Lançamentos do mês'); await lancMes(b);
    secao('Lançar sozinho pelas notificações'); await capturaBanco(b);
    secao('WhatsApp: entender a frase'); await whatsFrase();
    secao('Layout novo: saldos e Posso comprar'); await possoComprar(b);
    secao('Calendário, cartões, ranking, 50/30/20, WhatsApp e transferência'); await telasMesAno(b);
    secao('Várias contas: soma, conta pelo nome, carteira de dinheiro e quanto transferir'); await variasContas(b);
    secao('Lançamentos: compra cancelada, várias para um cartão, cartão novo no meio'); await lancExtras(b);
    secao('Lembretes: fatura 1 dia antes (Já paguei) e entrada do dia (Caiu)'); await lembretesApp(b);
    secao('Foto, print, PDF e comprovante viram lançamento (só grava no Lançar)'); await arquivoLanc(b);
    secao('Gastos que se repetem viram conta fixa; no ritmo de agora passa do previsto no dia X'); await repetidosRitmo(b);
    secao('Animações do layout novo'); await animacoes(b);
    secao('Destaques do layout novo'); await destaques(b);
    secao('Telas novas: cartões, perguntas, organizar, imagem'); await telasNovas(b);
    secao('Layout novo: topo, próximos pagamentos, desafios, ficha do cartão'); await parte3(b);
    secao('Contas fixas perguntam se já saíram'); await fixoPergunta(b);
    secao('Extrato da semana (Pix não avisa)'); await extratoSemana(b);
    secao('De onde vai sair'); await deOndeSai(b);
    secao('Quando cada coisa da viagem sai'); await quandoCadaItem(b);
    secao('Voltar para o mês atual'); await voltarMesAtual(b);
    secao('De onde sai cada item do plano'); await origemDosItens(b);
    secao('Visual do bolso'); await visualDoBolso(b);
    secao('Planejamento por categoria'); await planejamento(b);
    secao('Saldo certo depois de cada lançamento'); await saldoCerto(b);
    secao('Apagar ou mudar lançamento de antes do saldo conferido'); await saldoApagar(b);
    secao('Auditoria de dezembro: fatura adiantada, viagem no cartão, parcelas, em dobro'); await auditoriaDez(b);
    secao('Mais de um controle no mesmo e-mail'); await controles(b);
    secao('Controle de cliente e aviso de mês apertado'); await controleCliente(b);
    secao('Telas limpas: cada informação num lugar só, o detalhe no toque'); await telasLimpas(b);
    secao('Telas'); await telas(b);
    secao('Telas do menu no desenho novo'); await telasMenu(b);
  } catch (e) { ok(false, 'o teste quebrou: ' + e.message); }
  await b.close();
  console.log(R.join('\n')); console.log(`\n${falhas ? `❌ ${falhas} falha(s)` : '✅ tudo certo'}`); process.exit(falhas ? 1 : 0);
})();
