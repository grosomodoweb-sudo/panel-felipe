// Avisos del Panel Felipe: buzón cifrado en la nube + notificaciones push al celular.
// La llave nunca está en este archivo: viene de la variable PANEL_KEY (o, en la PC, de ~/.panel-felipe/sync-key.txt).
//
//   node tools/notify.mjs add <categoria> <archivo-o-texto> [titulo]   → deja un mensaje en la app (lo que antes iba a Telegram)
//   node tools/notify.mjs tick                                         → (GitHub cada 5 min) avisos de rutina + manda los push pendientes
//   node tools/notify.mjs test                                         → manda un push de prueba
//
// Categorías: rutina, agenda, aviacion, metricas, balance, creativos, radar, cobro, winners, sistema
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const URL = 'https://byhqihcutiqemblrzfrg.supabase.co/rest/v1/rpc/';
const PK = 'sb_publishable_cJRqPeXURKlDArpecwxdtQ_ydtvYsdi';
export const VAPID_PUBLIC = 'BIxqDmdwJ-7IWRtEz99lAFm51YgIJ4vDGmOoK20voSln6CgFNlGkNXGSsT092hcj60n7pGcGcoMjS1Z9O6I-GEA';
let K = process.env.PANEL_KEY;
if (!K) { const f = path.join(os.homedir(), '.panel-felipe', 'sync-key.txt'); if (fs.existsSync(f)) K = fs.readFileSync(f, 'utf8').trim(); }
if (!K) { console.error('Falta PANEL_KEY'); process.exit(1); }
const ek = crypto.createHash('sha256').update('panel-felipe-enc|' + K).digest();
const seal = (obj) => { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', ek, iv); const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final(), c.getAuthTag()]); return { enc: 1, iv: iv.toString('base64'), ct: ct.toString('base64') }; };
const open = (o) => { if (!o || !o.enc) return o || {}; const b = Buffer.from(o.ct, 'base64'); const d = crypto.createDecipheriv('aes-256-gcm', ek, Buffer.from(o.iv, 'base64')); d.setAuthTag(b.subarray(b.length - 16)); return JSON.parse(Buffer.concat([d.update(b.subarray(0, b.length - 16)), d.final()]).toString('utf8')); };
const call = async (fn, body) => { const r = await fetch(URL + fn, { method: 'POST', headers: { apikey: PK, 'Content-Type': 'application/json' }, body: JSON.stringify({ k: K, ...body }) }); const t = await r.text(); if (!r.ok) throw new Error(fn + ' ' + r.status + ' ' + t.slice(0, 120)); return JSON.parse(t); };
const getAll = async () => { const r = await call('panel_get', {}); return { app: open(r.app), sync: open(r.sync) }; };
const MAX = 150;
const sleep = (ms) => new Promise(s => setTimeout(s, ms));

// guarda mensajes en el buzón sin pisar los que escribe otra tarea al mismo tiempo (relee y verifica)
async function addMsgs(msgs, patch) {
  for (let i = 0; i < 5; i++) {
    const { sync } = await getAll();
    const inbox = (sync.inbox || []).filter(m => !msgs.some(n => n.id === m.id)).concat(msgs).sort((a, b) => a.at < b.at ? -1 : 1).slice(-MAX);
    await call('panel_put', { slot: 'sync', d: seal({ ...sync, ...(patch ? patch(sync) : {}), inbox }) });
    await sleep(400 + Math.random() * 600);
    const chk = (await getAll()).sync.inbox || [];
    if (msgs.every(m => chk.some(x => x.id === m.id))) return;
  }
  throw new Error('No pude guardar el aviso (otra tarea escribía al mismo tiempo)');
}
const newMsg = (cat, b, t) => ({ id: Date.now().toString(36) + crypto.randomBytes(3).toString('hex'), at: new Date().toISOString(), cat, t: t || '', b: String(b).slice(0, 8000) });

// ---------- push (Web Push con VAPID, vía la librería web-push) ----------
async function sendPush(app, payloads) {
  const subs = (app.push || []).filter(s => s && s.endpoint);
  if (!subs.length || !payloads.length) return { ok: 0, subs: subs.length };
  if (!process.env.VAPID_PRIVATE) { console.log('Sin VAPID_PRIVATE: no mando push'); return { ok: 0 }; }
  const wp = (await import('web-push')).default;
  wp.setVapidDetails('https://grosomodoweb-sudo.github.io/panel-felipe/', VAPID_PUBLIC, process.env.VAPID_PRIVATE);
  let ok = 0;
  for (const p of payloads) for (const s of subs) {
    try { await wp.sendNotification(s, JSON.stringify(p), { TTL: 6 * 3600, urgency: 'high' }); ok++; }
    catch (e) { console.log('push falló', e.statusCode || '', String(e.body || e.message).slice(0, 120)); }
  }
  return { ok, subs: subs.length };
}
const LBL = { rutina: '⏰ Rutina', agenda: '📅 Agenda', aviacion: '✈️ Aviación', metricas: '📊 Métricas', balance: '💰 Balance diario', creativos: '🎨 Creativos', radar: '🔎 Radar de ofertas', cobro: '💳 Cobro Meta', winners: '🏆 Winners', sistema: '⚠️ Sistema' };
const toPayload = (m) => { const lines = m.b.split('\n').map(x => x.trim()).filter(Boolean); return { title: m.t || LBL[m.cat] || 'Panel Felipe', body: (m.t ? lines : lines.slice(lines.length > 1 && lines[0].length < 70 ? 1 : 0)).join(' · ').slice(0, 180), tag: m.id, url: './?tab=avisos' }; };

// ---------- avisos de rutina (hora de Buenos Aires) ----------
const ART = (d) => new Date(d.getTime() - 3 * 3600e3); // ART = UTC-3 fijo
const keyOf = (d) => d.toISOString().slice(0, 10);
function rutina(app, art) {
  const dow = art.getUTCDay(); const hm = art.getUTCHours() * 60 + art.getUTCMinutes(); const k = keyOf(art); const r = (app.days || {})[k] || {};
  const L = [];
  const at = (h, m, id, txt, cond = true) => { if (cond) L.push({ min: h * 60 + m, id: k + '|' + id, txt }); };
  at(6, 20, 'b1', 'En 10 minutos arranca el bloque 1 de trabajo (6:30 a 8:30). Lanzá los testeos del día.');
  at(15, 20, 'b2', 'En 10 minutos arranca el bloque 2 de trabajo (15:30 a 19:30).');
  at(7, 0, 'peso', 'Hoy es lunes: pesate en ayunas, después del baño y antes de desayunar. Cargalo en Físico.', dow === 1);
  at(18, 45, 'zoom', 'Zoom con Santiago a las 19:00. Entrá 5 minutos antes.', dow === 3);
  at(10, 45, 'zoom', 'Zoom con Santiago a las 11:00. Entrá 5 minutos antes.', dow === 6);
  // 21:00: lo que falta del día
  const falta = [];
  if (!r.wake) falta.push('levantarte 5:30'); if (!r.sueno) falta.push('dormir 7 h 30'); if (!r.redes && !r.redes_fail) falta.push('redes < 1 h');
  if (dow >= 1 && dow <= 5 && !(+r.tests > 0)) falta.push('testeos'); if (dow >= 1 && dow <= 5 && !r.gym) falta.push('gym');
  ['desayuno', 'almuerzo', 'merienda', 'cena'].forEach(x => { if (!r[x]) falta.push(x); }); if (!r.avia && !r.avia_no) falta.push('estudiar aviación');
  if (!r.leer) falta.push('leer 20 min'); if (!r.metas) falta.push('anotar metas'); if (!r.clase) falta.push('escuchar un referente'); if (!r.b1) falta.push('bloque 1'); if (!r.b2) falta.push('bloque 2');
  at(21, 0, 'falta', falta.length ? 'Te falta tildar o hacer: ' + falta.join(', ') + '.' : '¡Día completo! Todo tildado. 🔥');
  at(22, 0, 'dormir', 'A dormir: para levantarte 5:30 con 7 h 30 de sueño, apagá todo ahora.');
  at(21, 5, 'semana', 'Tu resumen de la semana está listo: abrí Inicio → Resumen de la semana.', dow === 0);
  return L.filter(x => x.min <= hm);
}

const [cmd, a1, a2, a3] = process.argv.slice(2);
if (cmd === 'add') {
  if (!a1 || !a2) { console.error('Uso: add <categoria> <archivo-o-texto> [titulo]'); process.exit(1); }
  const b = fs.existsSync(a2) ? fs.readFileSync(a2, 'utf8') : a2;
  await addMsgs([newMsg(a1, b.trim(), a3)]);
  console.log('AVISO GUARDADO EN LA APP (' + a1 + ')');
} else if (cmd === 'tick') {
  const now = new Date(); const art = ART(now); const { app, sync } = await getAll();
  const sentR = new Set(sync.rutSent || []);
  const due = rutina(app, art).filter(x => !sentR.has(x.id) && art.getUTCHours() * 60 + art.getUTCMinutes() - x.min <= 90); // no manda avisos viejos de más de 1 h 30
  const nuevos = due.map(x => newMsg('rutina', x.txt));
  const pend = (sync.inbox || []).filter(m => !m.p).concat(nuevos);
  const res = await sendPush(app, pend.map(toPayload));
  const ids = new Set(pend.map(m => m.id)); const rut = due.map(x => x.id);
  await addMsgs(nuevos.map(m => ({ ...m, p: 1 })), (s) => ({ rutSent: [...new Set([...(s.rutSent || []), ...rut])].slice(-60), pushAt: now.toISOString(), inbox: undefined }));
  // marcar como enviados los que ya estaban en el buzón
  if (pend.length - nuevos.length) { const { sync: s2 } = await getAll(); await call('panel_put', { slot: 'sync', d: seal({ ...s2, inbox: (s2.inbox || []).map(m => ids.has(m.id) ? { ...m, p: 1 } : m) }) }); }
  console.log('tick ' + art.toISOString().slice(11, 16) + ' ART · rutina ' + due.length + ' · pendientes ' + pend.length + ' · push ok ' + res.ok + ' (' + (res.subs || 0) + ' celulares)');
} else if (cmd === 'test') {
  const { app } = await getAll(); const m = newMsg('sistema', 'Si ves esto, las notificaciones del Panel Felipe funcionan. ✅', 'Prueba de avisos');
  await addMsgs([{ ...m, p: 1 }]); console.log(await sendPush(app, [toPayload(m)]));
} else { console.error('Comando: add | tick | test'); process.exit(1); }
