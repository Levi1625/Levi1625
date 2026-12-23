// Teste do servidor: um e-mail em mais de um controle (ex.: a parceira vê o controle da família e é dona do controle da casa da mãe).
// Só e-mails fictícios. Rode com o servidor local num banco novo (pasta temporária), em app/:
//   npx wrangler@4 pages dev public --d1 DB=bolso-local --persist-to /tmp/bolso-teste --port 8789 --binding EMAILS_PERMITIDOS=dono@teste.com --binding ADMIN_EMAIL=dono@teste.com
// (para o teste dos lembretes e do WhatsApp, junte --binding LEMBRETES_CHAVE=chave-teste --binding LEMBRETES_EMAIL=dono@teste.com --binding WA_APP_SECRET=segredo-wa --binding WA_TOKEN=tk --binding WA_PHONE_ID=123 --binding WA_VERIFY=verifica --binding WA_API=http://localhost:9998)
// e depois: node controle-financeiro/testes/servidor-controles.mjs
const U = process.env.URL_TESTE || 'http://localhost:8789';
const R = []; const ok = (c, m) => R.push((c ? 'OK   ' : 'ERRO ') + m);
const cli = () => { let ck = ''; return async (path, opt = {}) => { const r = await fetch(U + path, {...opt, headers:{'content-type':'application/json', origin:U, ...(ck ? {cookie:ck} : {})}}); const sc = r.headers.get('set-cookie'); if (sc) ck = sc.split(';')[0]; let j = null; try { j = await r.json(); } catch (_) {} return {s:r.status, j}; }; };
const post = (f, p, b) => f(p, {method:'POST', body:JSON.stringify(b)}), put = (f, path, data) => f('/api/doc', {method:'PUT', body:JSON.stringify({path, data})});
const paths = r => (r.j && r.j.docs || []).filter(d => !d.del).map(d => d.path);
const dono = cli(), par1 = cli(), par2 = cli();
let r = await post(dono, '/api/criar', {email:'dono@teste.com', senha:'123456', nome:'Dono'}); ok(r.s === 400, `senha nova com menos de 8 é recusada (${r.s})`);
r = await post(dono, '/api/criar', {email:'dono@teste.com', senha:'senha-do-dono', nome:'Dono'}); ok(r.s === 200, `dono cria a conta (${r.s})`);
const casaFam = (await dono('/api/eu')).j.casa.id; await put(dono, 'lanc/da-familia', {desc:'Mercado da família', valor:100});
r = await post(dono, '/api/casa', {acao:'add', email:'parceira@teste.com', papel:'ve'}); ok(r.s === 200, 'dono libera a parceira só para ver');
r = await post(par1, '/api/criar', {email:'parceira@teste.com', senha:'senha-da-parceira', nome:'Parceira'}); ok(r.s === 200, 'parceira cria a senha');
r = await post(dono, '/api/admin', {acao:'add', email:'parceira@teste.com', nome:'Casa da mãe'}); ok(r.s === 200, `o mesmo e-mail vira cliente "Casa da mãe" (antes: "Esse e-mail já tem um controle") (${r.s})`);
r = await par1('/api/eu'); const mae = (r.j.casas || []).find(c => c.nome === 'Casa da mãe');
ok((r.j.casas || []).length === 2 && mae && mae.papel === 'dono' && r.j.casa.id === casaFam, 'ela passa a ter os 2 controles e continua no da família');
r = await post(par2, '/api/entrar', {email:'parceira@teste.com', senha:'senha-da-parceira'}); ok(((await par2('/api/eu')).j.casas || []).length === 2, 'entrar de novo não apaga o controle vazio da mãe');
r = await post(par1, '/api/trocar', {id:'naoexiste'}); ok(r.s === 403, 'não abre controle de que não faz parte');
r = await post(par1, '/api/trocar', {id:mae.id}); ok(r.s === 200 && (await par1('/api/eu')).j.papel === 'dono', 'troca para a Casa da mãe, onde é dona');
r = await put(par1, 'lanc/da-mae', {desc:'Luz da casa da mãe', valor:150}); ok(r.s === 200, 'lança na Casa da mãe');
r = await par1('/api/sync?since=0'); ok(paths(r).join() === 'lanc/da-mae', 'a Casa da mãe só tem o que é dela');
r = await par2('/api/sync?since=0'); ok(paths(r).includes('lanc/da-familia') && !paths(r).includes('lanc/da-mae'), 'o outro aparelho continua no da família, sem misturar');
r = await dono('/api/sync?since=0'); ok(!paths(r).includes('lanc/da-mae'), 'o dono não vê os dados da Casa da mãe');
r = await post(dono, '/api/casa', {acao:'remove', email:'parceira@teste.com'}); ok(r.s === 200 && (await par1('/api/eu')).s === 200, 'tirar a parceira do controle da família não apaga a conta nem a Casa da mãe');
r = await post(dono, '/api/casa', {acao:'add', email:'parceira@teste.com', papel:'ve'}); ok(r.s === 200, 'dá para pôr de volta mesmo ela usando outro controle');
const idMae = (await dono('/api/admin')).j.casas.find(c => c.cliente === 'Casa da mãe').id;
await post(dono, '/api/admin', {acao:'pausar', id:idMae, valor:true}); r = await par1('/api/eu'); ok(r.s === 200 && r.j.casa.id === casaFam, 'controle aberto pausado: abre o outro sozinho');
await post(dono, '/api/admin', {acao:'pausar', id:idMae, valor:false}); await post(par1, '/api/trocar', {id:idMae});
r = await post(dono, '/api/admin', {acao:'remover', id:idMae}); const par3 = cli(); await post(par3, '/api/entrar', {email:'parceira@teste.com', senha:'senha-da-parceira'});
ok(r.s === 200 && (await par3('/api/eu')).j.casa.id === casaFam, 'remover o cliente apaga a Casa da mãe, e ela continua com a conta da família');
// Ajustes gravados por campo: dois aparelhos mudando ao mesmo tempo não apagam a mudança um do outro
const ap1 = cli(), ap2 = cli(); await post(ap1, '/api/entrar', {email:'dono@teste.com', senha:'senha-do-dono'}); await post(ap2, '/api/entrar', {email:'dono@teste.com', senha:'senha-do-dono'});
const campos = (f, patch) => f('/api/doc', {method:'PUT', body:JSON.stringify({path:'config/geral', patch})});
const cfgDe = async f => ((await f('/api/sync?since=0')).j.docs.find(d => d.path === 'config/geral' && !d.del) || {}).data || {};
await put(ap1, 'config/geral', {orc:{Mercado:500, Lazer:100}, saldo:{v:1000}});
const [c1, c2] = await Promise.all([campos(ap1, {orc:{Mercado:600}}), campos(ap2, {saldo:{v:2000, d:'2026-11-22'}})]);
let cfg = await cfgDe(ap1);
ok(c1.s === 200 && c2.s === 200 && cfg.orc && cfg.orc.Mercado === 600 && !('Lazer' in cfg.orc) && cfg.saldo.v === 2000, `dois aparelhos mudam campos diferentes ao mesmo tempo e os dois ficam (orc ${JSON.stringify(cfg.orc)}, saldo ${cfg.saldo && cfg.saldo.v})`);
await Promise.all(Array.from({length:10}, (_, i) => campos(i % 2 ? ap1 : ap2, {['k' + i]:i})));
cfg = await cfgDe(ap2);
ok(Array.from({length:10}, (_, i) => cfg['k' + i] === i).every(Boolean) && cfg.orc.Mercado === 600 && cfg.saldo.v === 2000, '10 mudanças ao mesmo tempo, nenhuma se perde');
const antes = (await ap1('/api/sync?since=0')).j.agora; await campos(ap1, {k0:'novo'});
ok(((await ap2('/api/sync?since=' + antes)).j.docs || []).some(d => d.path === 'config/geral' && d.data.k0 === 'novo'), 'o outro aparelho recebe a mudança na próxima sincronização');
ok((await campos(ap1, {'a"b':1})).s === 400 && (await campos(ap1, {})).s === 400, 'campo com nome inválido ou vazio é recusado');
r = await par3('/api/doc', {method:'PUT', body:JSON.stringify({path:'config/geral', patch:{x:1}})}); ok(r.s === 403, 'quem só vê não grava ajustes');
// Mudanças por caminho: duas pessoas mudando categorias diferentes do mesmo ajuste ao mesmo tempo não se atropelam
const ops = (f, o) => f('/api/doc', {method:'PUT', body:JSON.stringify({path:'config/geral', ops:o})});
await put(ap1, 'config/geral', {orc:{Mercado:500, Compras:100, Lazer:100}, saldo:{v:1000}});
const [o1, o2] = await Promise.all([ops(ap1, [{p:['orc', 'Compras'], v:195}]), ops(ap2, [{p:['orc', 'Lazer'], v:300}])]);
cfg = await cfgDe(ap1);
ok(o1.s === 200 && o2.s === 200 && cfg.orc.Compras === 195 && cfg.orc.Lazer === 300 && cfg.orc.Mercado === 500 && cfg.saldo.v === 1000, `Compras num aparelho e Lazer no outro, ao mesmo tempo: os dois ficam (${JSON.stringify(cfg.orc)})`);
await Promise.all(Array.from({length:8}, (_, i) => ops(i % 2 ? ap1 : ap2, [{p:['orcMes', '2026-12', 'Cat' + i], v:i}])));
cfg = await cfgDe(ap2);
ok(Array.from({length:8}, (_, i) => cfg.orcMes && cfg.orcMes['2026-12'] && cfg.orcMes['2026-12']['Cat' + i] === i).every(Boolean), '8 mudanças no mesmo mês, ao mesmo tempo, nenhuma se perde (e o mês é criado)');
r = await ops(ap1, [{p:['orc', 'Lazer'], del:true}]); cfg = await cfgDe(ap1); ok(r.s === 200 && !('Lazer' in cfg.orc) && cfg.orc.Compras === 195, 'tirar uma categoria (voltar para a média) apaga só ela');
ok((await ops(ap1, [{p:['__proto__', 'x'], v:1}])).s === 400 && (await ops(ap1, [{p:[], v:1}])).s === 400 && (await ops(ap1, [])).s === 400, 'mudança com caminho inválido é recusada');
r = await par3('/api/doc', {method:'PUT', body:JSON.stringify({path:'config/geral', ops:[{p:['x'], v:1}]})}); ok(r.s === 403, 'quem só vê não muda ajustes por caminho');
// Lembretes: a chave do agendador nunca mostra o texto; quem entrou no app vê o do controle aberto
r = await dono('/api/lembretes?chave=chave-teste&hoje=2026-11-22'); ok(r.s === 200 && !('texto' in (r.j || {})) && 'casasComWhats' in (r.j || {}), 'o endereço com a chave só diz se está tudo certo, sem o texto do lembrete');
r = await cli()('/api/lembretes?ver=1'); ok(r.s === 401, 'ver o lembrete sem entrar no app é recusado');
r = await ap1('/api/lembretes?ver=1&hoje=2026-11-22'); ok(r.s === 200 && 'texto' in (r.j || {}), 'quem entrou no app vê o lembrete de hoje do controle aberto');
// Sair dos outros aparelhos (ex.: celular perdido): este continua, os outros pedem a senha de novo
r = await post(ap1, '/api/sair', {outros:true}); ok(r.s === 200 && r.j.aparelhos >= 2, `sair dos outros aparelhos desconecta os outros (${r.j && r.j.aparelhos})`);
ok((await ap1('/api/eu')).s === 200 && (await ap2('/api/eu')).s === 401 && (await dono('/api/eu')).s === 401, 'este aparelho continua; os outros pedem a senha de novo');
ok((await par3('/api/eu')).s === 200, 'os aparelhos de outra pessoa não são afetados');
// Cliente que esqueceu a senha: quem administra libera uma nova; os dados dele continuam
const cl1 = cli(), cl2 = cli();
r = await post(ap1, '/api/admin', {acao:'add', email:'cliente@teste.com', nome:'Casa da Ana'}); ok(r.s === 200, 'quem administra libera um cliente novo');
r = await post(cl1, '/api/criar', {email:'cliente@teste.com', senha:'senha-da-ana-1', nome:'Ana'}); ok(r.s === 200, 'o cliente cria a senha em Primeiro acesso');
await put(cl1, 'lanc/da-ana', {desc:'Mercado da Ana', valor:80});
ok((await post(cl2, '/api/criar', {email:'cliente@teste.com', senha:'outra-senha-9', nome:'Ana'})).s === 409, 'sem liberar, ninguém troca a senha de quem já tem');
const idAna = (await ap1('/api/admin')).j.casas.find(c => c.cliente === 'Casa da Ana').id;
r = await post(ap1, '/api/admin', {acao:'novaSenha', id:idAna}); ok(r.s === 200 && (await cl1('/api/eu')).s === 401, 'quem administra libera nova senha: os aparelhos do cliente saem');
r = await post(cl2, '/api/criar', {email:'cliente@teste.com', senha:'outra-senha-9', nome:'Ana'});
ok(r.s === 200 && paths(await cl2('/api/sync?since=0')).includes('lanc/da-ana'), 'o cliente cria outra senha em Primeiro acesso e os dados dele continuam');
ok((await post(par3, '/api/admin', {acao:'novaSenha', id:idAna})).s === 403, 'só quem administra libera nova senha');
// trocar a senha sabendo a atual: este aparelho continua, os outros saem
const cl3 = cli(); await post(cl3, '/api/entrar', {email:'cliente@teste.com', senha:'outra-senha-9'});
ok((await post(cl2, '/api/senha', {atual:'errada-123', nova:'senha-nova-77'})).s === 401, 'trocar senha com a atual errada é recusado');
ok((await post(cl2, '/api/senha', {atual:'outra-senha-9', nova:'curta'})).s === 400, 'senha nova com menos de 8 é recusada');
r = await post(cl2, '/api/senha', {atual:'outra-senha-9', nova:'senha-nova-77'});
ok(r.s === 200 && (await cl2('/api/eu')).s === 200 && (await cl3('/api/eu')).s === 401, 'troca a senha: este aparelho continua e o outro pede a senha nova');
ok((await post(cli(), '/api/entrar', {email:'cliente@teste.com', senha:'senha-nova-77'})).s === 200 && (await post(cli(), '/api/entrar', {email:'cliente@teste.com', senha:'outra-senha-9'})).s === 401, 'entra com a senha nova; a antiga não vale mais');
// o dono do controle dá nova senha para quem esqueceu (dados continuam; ela cria outra em Primeiro acesso)
ok((await post(cl2, '/api/casa', {acao:'novaSenha', email:'parceira@teste.com'})).s === 400, 'só para quem é do controle');
const dono2 = cli(); await post(dono2, '/api/entrar', {email:'dono@teste.com', senha:'senha-do-dono'}); r = await post(dono2, '/api/casa', {acao:'novaSenha', email:'parceira@teste.com'});
const par4 = cli(); ok(r.s === 200 && (await post(par4, '/api/criar', {email:'parceira@teste.com', senha:'senha-nova-parc', nome:'Parceira'})).s === 200 && (await par4('/api/eu')).s === 200 && (await par3('/api/eu')).s === 401, 'o dono dá nova senha: os aparelhos dela saem e ela cria outra em Primeiro acesso');
// lançar sozinho pelas notificações: só o dono gera a chave; com ela o celular lança no controle certo; sem ela, nada
const capPost = (chave, corpo) => fetch(U + '/api/captura', {method:'POST', headers:{'content-type':'application/json', ...(chave ? {'x-chave':chave} : {})}, body:JSON.stringify(corpo)}).then(async x => ({s:x.status, j:await x.json().catch(() => null)}));
ok((await post(par4, '/api/casa', {acao:'captura'})).s === 403, 'quem não é dono não gera a chave da captura');
r = await post(dono2, '/api/casa', {acao:'captura'}); const kCap = r.j && r.j.chave;
ok(r.s === 200 && /^[a-f0-9]{48}$/.test(kCap || '') && r.j.casa.temCaptura, 'o dono gera a chave (aparece uma vez)');
const nt = {app:'Nubank', titulo:'Compra aprovada', texto:'Compra de R$ 45,90 APROVADA em PADARIA TESTE para o cartão com final 1234.'};
ok((await capPost('', nt)).s === 401 && (await capPost('ab'.repeat(24), nt)).s === 401, 'sem a chave certa, a notificação é recusada');
r = await capPost(kCap, nt); ok(r.s === 200 && /45,90/.test(r.j.lancado || ''), `com a chave, lança: ${r.j && r.j.lancado}`);
r = await capPost(kCap, nt); ok(r.s === 200 && r.j.repetido, 'a mesma notificação de novo não lança duas vezes');
{ const rt = await fetch(U + '/api/captura?chave=' + kCap, {method:'POST', headers:{'content-type':'text/plain'}, body:'VR Benefícios | Compra aprovada | Compra de R$ 31,20 "aprovada" no cartão VR Refeição em RESTAURANTE SABOR'}).then(async x => ({s:x.status, j:await x.json().catch(() => null)}));
  ok(rt.s === 200 && /31,20/.test(rt.j.lancado || '') && /Restaurante Sabor/.test(rt.j.lancado || ''), `do jeito do assistente (chave no endereço, corpo "app | título | texto", com aspas no texto): ${rt.j && (rt.j.lancado || rt.j.erro)}`);
  const sv = ((await dono2('/api/sync?since=0')).j.docs || []).find(d => /^lanc\/cap-/.test(d.path) && d.data.valor === 31.2); ok(sv && sv.data.meio === 'vr' && sv.data.cap.app === 'VR Benefícios', 'vale refeição vira VR e guarda o app'); }
r = await capPost(kCap, {app:'Nubank', titulo:'Sua fatura fechou', texto:'A fatura de R$ 1.200,00 vence dia 01/01.'}); ok(r.s === 200 && r.j.ignorado, 'aviso de fatura é ignorado');
r = await dono2('/api/sync?since=0'); const capDocs = (r.j.docs || []).filter(d => /^lanc\/cap-/.test(d.path) && !d.del);
{ const c45 = capDocs.find(d => d.data.valor === 45.9); ok(capDocs.length === 2 && c45 && c45.data.revisar && c45.data.cap.final === '1234', 'o lançamento chega no controle do dono, para revisar (e a fatura não vira lançamento)'); }
r = await cl2('/api/sync?since=0'); ok(!(r.j.docs || []).some(d => /^lanc\/cap-/.test(d.path)), 'outro controle não recebe a captura');
r = await post(dono2, '/api/casa', {acao:'captura', desligar:true}); ok(r.s === 200 && !r.j.casa.temCaptura && (await capPost(kCap, nt)).s === 401, 'desligar invalida a chave');
r = await post(dono2, '/api/captura?teste=1', {titulo:'Pix recebido', texto:'Você recebeu um Pix de R$ 80,10 de Fulana.'}); ok(r.s === 200 && r.j.entendi.tipo === 'receita', 'o botão Testar só mostra o que entendeu');
// WhatsApp de verdade (API da Meta): um servidor falso da Meta na porta 9998 guarda o que o app responde.
// Precisa das variáveis: --binding WA_APP_SECRET=segredo-wa --binding WA_TOKEN=tk --binding WA_PHONE_ID=123 --binding WA_VERIFY=verifica --binding WA_API=http://localhost:9998
{
  const http = await import('node:http'), { createHmac } = await import('node:crypto'), enviados = [];
  const fake = http.createServer((q, s2) => { let b = ''; q.on('data', c => b += c); q.on('end', () => { try { enviados.push(JSON.parse(b)); } catch (_) {} s2.end('{"ok":true}'); }); }).listen(9998);
  const wa = async (from, msg, segredo = 'segredo-wa') => { const corpo = JSON.stringify({entry:[{changes:[{value:{messages:[{id:'m' + Math.random(), from, ...msg}]}}]}]});
    const r = await fetch(U + '/api/whatsapp', {method:'POST', headers:{'content-type':'application/json', 'x-hub-signature-256':'sha256=' + createHmac('sha256', segredo).update(corpo).digest('hex')}, body:corpo});
    await new Promise(x => setTimeout(x, 1500)); return r.status; };
  const ult = () => enviados[enviados.length - 1] || {};
  ok((await fetch(U + '/api/whatsapp?hub.mode=subscribe&hub.verify_token=verifica&hub.challenge=123abc').then(x => x.text())) === '123abc', 'a Meta confirma o endereço com a frase combinada');
  ok((await wa('5585912345678', {type:'text', text:{body:'oi'}}, 'outro')) === 401, 'pedido sem a assinatura da Meta é recusado');
  await post(dono2, '/api/casa', {acao:'whats', numero:'5585912345678', lembretes:true});
  await wa('5511999990000', {type:'text', text:{body:'gastei 10 no uber'}}); ok(/não está ligado/.test((ult().text || {}).body || ''), 'número que não é de nenhum controle: avisa e não lança');
  await wa('558512345678', {type:'text', text:{body:'gastei 24,90 no uber'}});   // sem o 9 da frente: é o mesmo número
  const bt = (ult().interactive || {}); const idOk = ((bt.action || {}).buttons || [])[0]?.reply?.id || '';
  ok(/24,90/.test((bt.body || {}).text || '') && /Transporte/.test((bt.body || {}).text || '') && /^ok:/.test(idOk), 'gasto escrito: mostra o que entendeu (valor, categoria) e pede Confirmar');
  let sv = await dono2('/api/sync?since=0'); ok(!(sv.j.docs || []).some(d => /^lanc\/wa-/.test(d.path)), 'nada é salvo antes do Confirmar');
  await wa('558512345678', {type:'interactive', interactive:{type:'button_reply', button_reply:{id:idOk, title:'Confirmar'}}});
  sv = await dono2('/api/sync?since=0'); const lw = (sv.j.docs || []).find(d => /^lanc\/wa-/.test(d.path));
  ok(lw && lw.data.valor === 24.9 && lw.data.cat === 'Transporte' && lw.data.origem === 'whatsapp' && /Lançado/.test((ult().text || {}).body || ''), 'Confirmar lança no controle certo e responde');
  await wa('558512345678', {type:'interactive', interactive:{type:'button_reply', button_reply:{id:idOk, title:'Confirmar'}}});
  ok(((await dono2('/api/sync?since=0')).j.docs || []).filter(d => /^lanc\/wa-/.test(d.path)).length === 1, 'apertar Confirmar de novo não lança duas vezes');
  await wa('5585912345678', {type:'text', text:{body:'tênis 300 em 3x no cartão'}}); await wa('5585912345678', {type:'text', text:{body:'sim'}});
  ok(((await dono2('/api/sync?since=0')).j.docs || []).filter(d => /^lanc\/wa-.*-\d$/.test(d.path)).length === 3, '"sim" escrito também confirma; 3x vira 3 parcelas');
  await wa('5585912345678', {type:'text', text:{body:'quanto gastei com transporte?'}}); ok(/24,90/.test((ult().text || {}).body || ''), `pergunta: soma do mês na categoria (${((ult().text || {}).body || '').slice(0, 60)})`);
  r = await cl2('/api/sync?since=0'); ok(!(r.j.docs || []).some(d => /^lanc\/wa-/.test(d.path)), 'outro controle não recebe o que foi lançado pelo WhatsApp');
  // respostas aos lembretes: "paguei a fatura" marca a fatura paga (só esse campo); "caiu o salário" lança a entrada da conta fixa
  { const H = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10), M = H.slice(0, 7), vd = Math.min(28, +H.slice(8) + 1);
    await put(dono2, 'cartoes/cz', {nome:'Banco Roxo', fecha:Math.max(1, vd - 7), vence:vd, limite:5000});
    await put(dono2, 'lanc/fz1', {tipo:'despesa', valor:321, desc:'Loja', cat:'Compras', data:H, mes:M, meio:'credito', cartaoId:'cz', nparc:1});
    await put(dono2, 'fixos/sal', {tipo:'receita', desc:'Salário Teste', valor:4100, dia:1, cat:'Salário', ativo:true});
    await campos(dono2, {marcaAntes:1});
    await wa('5585912345678', {type:'text', text:{body:'paguei a fatura roxo'}}); const bf = ult().interactive || {}, idF = ((bf.action || {}).buttons || [])[0]?.reply?.id || '';
    ok(/Banco Roxo/.test((bf.body || {}).text || '') && /321/.test((bf.body || {}).text || '') && /^ok:/.test(idF), 'paguei a fatura: mostra a fatura e pede Confirmar');
    await wa('5585912345678', {type:'interactive', interactive:{type:'button_reply', button_reply:{id:idF, title:'Confirmar'}}});
    const cg = ((await dono2('/api/sync?since=0')).j.docs || []).find(d => d.path === 'config/geral');
    ok(cg && cg.data.faturasPagas && cg.data.faturasPagas['cz_' + M] && cg.data.faturasPagas['cz_' + M].v === 321 && cg.data.marcaAntes === 1, 'Confirmar marca a fatura paga e não apaga os outros ajustes');
    await wa('5585912345678', {type:'text', text:{body:'caiu o salário'}}); await wa('5585912345678', {type:'text', text:{body:'sim'}});
    const ls = ((await dono2('/api/sync?since=0')).j.docs || []).find(d => /^lanc\/wa-/.test(d.path) && d.data.fixoId === 'sal');
    ok(ls && ls.data.valor === 4100 && ls.data.tipo === 'receita' && ls.data.refMes === M, '"caiu o salário" lança a entrada e marca a conta fixa como recebida'); }
  fake.close();
}
console.log(R.join('\n')); console.log(R.some(x => x.startsWith('ERRO')) ? '❌ falhou' : '✅ tudo certo'); process.exit(R.some(x => x.startsWith('ERRO')) ? 1 : 0);
