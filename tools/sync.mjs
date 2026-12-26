// Herramienta de la tarea automática del Panel Felipe.
// Lee y escribe la nube privada CIFRADA (AES-256-GCM). La llave nunca está en este archivo:
// se pasa en la variable de entorno PANEL_KEY.
// Uso:  PANEL_KEY=... node tools/sync.mjs get
//       PANEL_KEY=... node tools/sync.mjs merge '{"impTotal":123}'
import crypto from 'node:crypto';
const URL = 'https://byhqihcutiqemblrzfrg.supabase.co/rest/v1/rpc/';
const PK = 'sb_publishable_cJRqPeXURKlDArpecwxdtQ_ydtvYsdi';
const K = process.env.PANEL_KEY;
if (!K) { console.error('Falta PANEL_KEY'); process.exit(1); }
const ek = crypto.createHash('sha256').update('panel-felipe-enc|' + K).digest();
const seal = (obj) => { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', ek, iv); const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final(), c.getAuthTag()]); return { enc: 1, iv: iv.toString('base64'), ct: ct.toString('base64') }; };
const open = (o) => { if (!o || !o.enc) return o || {}; const b = Buffer.from(o.ct, 'base64'); const d = crypto.createDecipheriv('aes-256-gcm', ek, Buffer.from(o.iv, 'base64')); d.setAuthTag(b.subarray(b.length - 16)); return JSON.parse(Buffer.concat([d.update(b.subarray(0, b.length - 16)), d.final()]).toString('utf8')); };
const call = async (fn, body) => { const r = await fetch(URL + fn, { method: 'POST', headers: { apikey: PK, 'Content-Type': 'application/json' }, body: JSON.stringify({ k: K, ...body }) }); const t = await r.text(); if (!r.ok) throw new Error(fn + ' ' + r.status + ' ' + t.slice(0, 120)); return JSON.parse(t); };
const [cmd, arg] = process.argv.slice(2);
const cur = open((await call('panel_get', {})).sync);
// impBase = lo que ya había en la cuenta anterior de Impultienda (cerrada el 26/12/2026): se suma a lo que trae la cuenta nueva
const conBase = (o) => { const b = cur.impBase; if (!b) return o; const r = { ...o }, mes = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 7);
  const mas = (k, v) => { if (typeof r[k] === 'number') r[k] = Math.round((r[k] + v) * 100) / 100; };
  mas('impTotal', b.total); mas('impVentas', b.ventas); if (mes === b.mes) mas('impMes', b.impMes);
  if (Array.isArray(r.tests)) r.tests = r.tests.concat(b.tests.filter(x => !r.tests.some(y => y.n === x.n)));
  return r; };
if (cmd === 'get') { console.log(JSON.stringify(cur)); }
else if (cmd === 'merge') { const next = { ...cur, ...conBase(JSON.parse(arg)) }; await call('panel_put', { slot: 'sync', d: seal(next) }); console.log('GUARDADO OK: ' + Object.keys(JSON.parse(arg)).join(', ')); }
else if (cmd === 'guardar-utmify-url') { await call('panel_put', { slot: 'sync', d: seal({ ...cur, utmUrl: process.env.UTMIFY_URL }) }); console.log('URL de Utmify guardada cifrada'); }
else if (cmd === 'utmify') {
  // Lee Utmify (solo lectura) y guarda: ganancia del mes, hoy, facturación total y lo holdeado desde el 13/12/2026.
  const U = process.env.UTMIFY_URL || cur.utmUrl; // la URL de Utmify vive cifrada en la nube if (!U) { console.error('Falta UTMIFY_URL'); process.exit(1); }
  let sid = null, id = 0;
  const rpc = async (method, params, notify) => { const h = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }; if (sid) h['mcp-session-id'] = sid; const r = await fetch(U, { method: 'POST', headers: h, body: JSON.stringify(notify ? { jsonrpc: '2.0', method, params } : { jsonrpc: '2.0', id: ++id, method, params }) }); sid = r.headers.get('mcp-session-id') || sid; const t = await r.text(); if (notify) return; const l = t.includes('data:') ? t.split('\n').filter(x => x.startsWith('data:')).pop().slice(5) : t; return JSON.parse(l); };
  await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'panel-felipe', version: '1' } }); await rpc('notifications/initialized', {}, true);
  const dash = JSON.parse((await rpc('tools/call', { name: 'get_dashboards', arguments: {} })).result.content[0].text)[0].id;
  const hoy = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const sum = async (desde) => { for (let i = 0; i < 4; i++) { const r = await rpc('tools/call', { name: 'get_dashboard_summary', arguments: { dashboardId: dash, dateRange: { from: desde + 'T00:00:00-03:00', to: hoy + 'T23:59:59-03:00' } } }); const t = (r.result?.content || []).map(x => x.text).join(''); try { const o = JSON.parse(t); if (o.comissions) return o; } catch (e) {} await new Promise(s => setTimeout(s, 65000)); } throw new Error('Utmify no respondió'); };
  const usd = (v) => Math.round(v) / 100; // Utmify devuelve centavos
  const mes = await sum(hoy.slice(0, 8) + '01'), dia = await sum(hoy), todo = await sum(new Date(Date.now() - 3 * 3600e3 - 364 * 864e5).toISOString().slice(0, 10)) /* Utmify permite 12 meses como máximo; antes no hay ventas */, hold = await sum('2026-12-13');
  const add = { ganMes: usd(mes.analytics.profit), utmNetMes: usd(mes.comissions.net), utmGastoMes: usd(mes.ads.spent), utmVentasMes: mes.ordersCount.approved, utmHoy: { net: usd(dia.comissions.net), gasto: usd(dia.ads.spent), gan: usd(dia.analytics.profit), ventas: dia.ordersCount.approved }, utmTotal: usd(todo.comissions.gross), utmNetTotal: usd(todo.comissions.net), holdUsd: usd(hold.analytics.profit), utmAt: new Date().toISOString() };
  const now = open((await call('panel_get', {})).sync);
  await call('panel_put', { slot: 'sync', d: seal({ ...now, ...add }) }); console.log('GUARDADO OK utmify: ganMes ' + add.ganMes + ' · netoMes ' + add.utmNetMes + ' · gastoMes ' + add.utmGastoMes + ' · ventasMes ' + add.utmVentasMes + ' · total ' + add.utmTotal + ' · holdeado ' + add.holdUsd);
}
else if (cmd === 'profit') {
  // Lee la calculadora propia (reemplaza a Utmify desde el 27/12/2026). proBase = lo acumulado hasta el 26/12, congelado.
  const B = cur.proBase; if (!cur.proUrl || !B) { console.error('Falta proUrl o proBase'); process.exit(1); }
  let r; for (let i = 0; i < 3 && !(r && r.ok); i++) { if (i) await new Promise(s => setTimeout(s, 8000)); try { r = JSON.parse(await (await fetch(cur.proUrl + '&desde=' + B.desde, { signal: AbortSignal.timeout(60000) })).text()); } catch (e) { r = null; } }
  if (!r || !r.ok) { console.error('La calculadora no respondió'); process.exit(1); }
  if (r.error) console.log('Aviso de la calculadora: ' + r.error);
  const c2 = (v) => Math.round(v * 100) / 100, hoy = r.hoy, mes = hoy.slice(0, 7);
  const suma = (f) => Object.keys(r.dias).filter(f).reduce((a, d) => { const x = r.dias[d]; a.net += x.neto; a.gasto += x.gasto; a.bruto += x.bruto; a.ventas += x.ventas; return a; }, { net: 0, gasto: 0, bruto: 0, ventas: 0 });
  const M = suma(d => d.slice(0, 7) === mes), H = suma(d => d === hoy), T = suma(() => true), b = mes === B.mes ? B : { netMes: 0, gastoMes: 0, ventasMes: 0 };
  const add = { utmNetMes: c2(b.netMes + M.net), utmGastoMes: c2(b.gastoMes + M.gasto), utmVentasMes: b.ventasMes + M.ventas, ganMes: c2(b.netMes + M.net - b.gastoMes - M.gasto),
    utmHoy: { net: c2(H.net), gasto: c2(H.gasto), gan: c2(H.net - H.gasto), ventas: H.ventas }, utmTotal: c2(B.total + T.bruto), utmNetTotal: c2(B.netTotal + T.net), holdUsd: c2(B.hold + T.net - T.gasto), utmAt: new Date().toISOString() };
  const now = open((await call('panel_get', {})).sync);
  await call('panel_put', { slot: 'sync', d: seal({ ...now, ...add }) }); console.log('GUARDADO OK calculadora: ganMes ' + add.ganMes + ' · hoy ' + add.utmHoy.gan + ' · holdeado ' + add.holdUsd);
}
else { console.error('Comando: get | merge | profit | utmify'); process.exit(1); }
