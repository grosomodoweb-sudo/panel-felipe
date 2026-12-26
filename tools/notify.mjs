// Avisos del Panel Felipe: buzón cifrado en la nube + notificaciones push al celular.
// La llave nunca está en este archivo: viene de la variable PANEL_KEY (o, en la PC, de ~/.panel-felipe/sync-key.txt).
//
//   node tools/notify.mjs add <categoria> <archivo-o-texto> [titulo]   → deja un mensaje en la app (lo que antes iba a Telegram)
//   node tools/notify.mjs tick                                         → (GitHub cada 5 min) avisos de rutina + manda los push pendientes
//   node tools/notify.mjs test                                         → manda un push de prueba
//
// Categorías: mentor, dia, alerta, rutina, agenda, aviacion, metricas, balance, creativos, radar, cobro, winners, sistema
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
const LBL = { mentor: '🧠 Tu mentor', dia: '📈 Cómo viene el día', alerta: '🚨 Alerta de campaña', rutina: '⏰ Rutina', agenda: '📅 Agenda', aviacion: '✈️ Aviación', metricas: '📊 Métricas', balance: '💰 Balance diario', creativos: '🎨 Creativos', radar: '🔎 Radar de ofertas', cobro: '💳 Cobro Meta', winners: '🏆 Winners', sistema: '⚠️ Sistema' };
const toPayload = (m) => { const lines = m.b.split('\n').map(x => x.trim()).filter(Boolean); return { title: m.t || LBL[m.cat] || 'Panel Felipe', body: (m.t ? lines : lines.slice(lines.length > 1 && lines[0].length < 70 ? 1 : 0)).join(' · ').slice(0, 180), tag: m.id, url: './?tab=avisos' }; };

// ---------- avisos de rutina (hora de Buenos Aires) ----------
const ART = (d) => new Date(d.getTime() - 3 * 3600e3); // ART = UTC-3 fijo
const keyOf = (d) => d.toISOString().slice(0, 10);
function rutina(app, art) {
  const dow = art.getUTCDay(); const hm = art.getUTCHours() * 60 + art.getUTCMinutes(); const k = keyOf(art); const r = (app.days || {})[k] || {};
  const L = [];
  const at = (h, m, id, txt, cond = true) => { if (cond) L.push({ min: h * 60 + m, id: k + '|' + id, txt }); };
  // tareas con hora: el robot corre cada ~30 minutos, así que avisa con hasta 35 de anticipación para no llegar tarde
  { const S = app._sync || {}, seen = new Set(app.agSeen || []), del = new Set(S.agendaDel || []); (app.agenda || []).concat((S.agendaIn || []).filter(a => !seen.has(a.id) && !(app.agenda || []).some(x => x.id === a.id))).forEach(a => { if (a.f !== k || !a.h || del.has(a.id) || r['ag_' + a.id]) return; const [h, m] = a.h.split(':').map(Number); at(0, h * 60 + m - 35, 'ag|' + a.id + '|' + a.h, 'A las ' + a.h + ': ' + a.t, hm <= h * 60 + m + 30); }); }
  const vac = k >= '2027-01-09' && k <= '2027-01-16'; // vacaciones: sin avisos de rutina
  at(7, 0, 'peso', 'Hoy es lunes: pesate en ayunas, después del baño y antes de desayunar. Cargalo en Físico.', dow === 1 && !vac);
  at(18, 45, 'zoom', 'Zoom con Santiago a las 19:00. Entrá 5 minutos antes.', dow === 3 && !vac);
  at(10, 45, 'zoom', 'Zoom con Santiago a las 11:00. Entrá 5 minutos antes.', dow === 6 && !vac);
  at(22, 0, 'dormir', 'A dormir: para levantarte 5:30 con 7 h 30 de sueño, apagá todo ahora.', !vac);
  const U = ((app._sync || {}).utmHoy); const money = (v) => (v < 0 ? '-' : '+') + 'USD ' + Math.abs(Math.round(v)).toLocaleString('es-AR');
  const dia = () => U ? (U.gan >= 0 ? '✅ ' : '❌ ') + 'Vas ' + money(U.gan) + ' hoy · gastaste USD ' + Math.round(U.gasto) + ' · ' + U.ventas + ' venta' + (U.ventas === 1 ? '' : 's') + ' · facturaste USD ' + Math.round(U.net) + ' (Utmify)' : 'Sin datos de Utmify todavía.';
  at(13, 0, 'dia13', dia()); at(23, 0, 'dia23', dia());
  return L.filter(x => x.min <= hm).map(x => ({ ...x, cat: /\|dia(13|23)$/.test(x.id) ? 'dia' : /\|ag\|/.test(x.id) ? 'agenda' : 'rutina' }));
}

const [cmd, a1, a2, a3] = process.argv.slice(2);
if (cmd === 'add') {
  if (!a1 || !a2) { console.error('Uso: add <categoria> <archivo-o-texto> [titulo]'); process.exit(1); }
  const b = fs.existsSync(a2) ? fs.readFileSync(a2, 'utf8') : a2;
  await addMsgs([newMsg(a1, b.trim(), a3)]);
  console.log('AVISO GUARDADO EN LA APP (' + a1 + ')');
} else if (cmd === 'tick') {
  const now = new Date(); const art = ART(now); const { app, sync } = await getAll(); app._sync = sync;
  const sentR = new Set(sync.rutSent || []);
  const due = rutina(app, art).filter(x => !sentR.has(x.id) && art.getUTCHours() * 60 + art.getUTCMinutes() - x.min <= 90); // no manda avisos viejos de más de 1 h 30
  const alert = ((sync.metaHoy || {}).camps || []).filter(c => c.s >= 30 && !c.c).map(c => ({ id: keyOf(art) + '|camp|' + c.id, cat: 'alerta', txt: 'La campaña «' + c.n + '» gastó USD ' + Math.round(c.s) + ' hoy y no vendió nada. Revisá: ¿llegan visitas a la landing? ¿el checkout anda? Si los anuncios tienen CTR bajo, apagá los peores; si no hay ventas a USD 40, cortala o renová creativos.' })).filter(x => !sentR.has(x.id));
  due.push(...alert);
  const nuevos = due.map(x => newMsg(x.cat || 'rutina', x.txt));
  const pend = (sync.inbox || []).filter(m => !m.p).concat(nuevos);
  const res = await sendPush(app, pend.filter(m => !/^(radar|winners)$/.test(m.cat)).map(toPayload));
  const ids = new Set(pend.map(m => m.id)); const rut = due.map(x => x.id);
  await addMsgs(nuevos.map(m => ({ ...m, p: 1 })), (s) => ({ rutSent: [...new Set([...(s.rutSent || []), ...rut])].slice(-120), pushAt: now.toISOString(), inbox: undefined }));
  // marcar como enviados los que ya estaban en el buzón
  if (pend.length - nuevos.length) { const { sync: s2 } = await getAll(); await call('panel_put', { slot: 'sync', d: seal({ ...s2, inbox: (s2.inbox || []).map(m => ids.has(m.id) ? { ...m, p: 1 } : m) }) }); }
  console.log('tick ' + art.toISOString().slice(11, 16) + ' ART · rutina ' + due.length + ' · pendientes ' + pend.length + ' · push ok ' + res.ok + ' (' + (res.subs || 0) + ' celulares)');
} else if (cmd === 'contexto') {
  // resumen de los datos de la app para el mentor (sin llaves)
  const { app, sync } = await getAll(); const art = ART(new Date()); const k0 = keyOf(art);
  const dias = {}; for (let i = 0; i < 14; i++) { const k = keyOf(new Date(art.getTime() - i * 864e5)); if ((app.days || {})[k]) dias[k] = app.days[k]; }
  const out = {
    ahora_buenos_aires: art.toISOString().slice(0, 16).replace('T', ' '), dia_semana: ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'][art.getUTCDay()],
    metas_hasta: '2027-05-01', metas: ['USD 30K netos por mes', 'Placa Utmify 1M reales', 'Placas Impultienda USD 200K/500K/1M', 'Viaje a Miami 2027', 'Setup completo', 'Depto propio (USD 70K holdeado)', 'Peugeot 208 GT (USD 100K holdeado)', 'Pesar 75 kg (hoy ~63)', '100 kg en press banca', 'Licencia de piloto privado', 'Marca personal 10K IG (consecuencia)'],
    rutina_fija: { levantarse: '05:30', bloque1: '06:30-08:30', bloque2: '15:30-19:30', dormir: '22:00 (7 h 30)', redes: 'menos de 1 h', testeos: '2 por día de lunes a viernes (10 por semana)', gym: 'lunes a viernes', comidas: 'desayuno (avena+banana), almuerzo, merienda (licuado proteico+tostadas), cena', aviacion: 'estudiar 40 min por día', personal: 'leer 20 min, anotar metas, escuchar un referente', zoom_mentoria: 'miércoles 19:00 y sábados 11:00' },
    gym_por_dia: { lunes: 'Brazos y hombros', martes: 'Pierna 1', miercoles: 'Pecho y espalda', jueves: 'Pierna 2 y abdomen', viernes: 'Torso completo' },
    leyenda_dias: 'wake=se levantó 5:30, sueno=durmió 7h30, redes=menos de 1h (redes_fail/redes_min=se pasó), tests=cantidad de testeos lanzados, gym, desayuno/almuerzo/merienda/cena, avia=estudió aviación (avia_min, avia_no=no tocaba), leer, metas, clase=escuchó referente, zoom, b1/b2=bloques de trabajo. Día sin registro = no tildó nada.',
    ultimos_14_dias: dias, vacaciones: '2027-01-09 a 2027-01-16 (justificadas)',
    agenda_google_hoy_y_manana: sync.agendaHoy || null, tareas_agendadas_en_la_app: (app.agenda || []).filter(a => a.f >= k0).slice(0, 15),
    peso_kg: app.peso || {}, meta_peso: 75, gym_cargas: Object.fromEntries(Object.entries(app.wlog || {}).slice(-30)),
    aviacion: { ultimas_clases: (app.log || []).filter(l => l.f).sort((a, b) => a.f < b.f ? 1 : -1).slice(0, 6), horas_totales: app.hrs || 'sin cargar' },
    plata_utmify: { hoy: sync.utmHoy, ganancia_mes: sync.ganMes, gasto_mes: sync.utmGastoMes, neto_mes: sync.utmNetMes, ventas_mes: sync.utmVentasMes, holdeado_desde_13_12: sync.holdUsd, actualizado: sync.utmAt },
    impultienda: { total_usd: sync.impTotal, mes_usd: sync.impMes }, testeos: (sync.tests || []).map(t => ({ n: t.n, creada: String(t.c).slice(0, 10), arch: t.arch, ventas: t.ventas, fact: t.fact, visitas: t.visitas })), gasto_manual_testeos: app.gastoMan || {}, pautados: app.pautado || {},
    plata_por_dia_ultimas_3_semanas: Object.fromEntries(Object.entries(app.hist || {}).sort().slice(-21).map(([k, v]) => [k, { ganancia_mes_acumulada: v.gan, impultienda_total: v.imp, holdeado: v.hold }])),
    testeos_lanzados_por_fecha: (sync.tests || []).map(t => String(t.c).slice(0, 10) + ' ' + t.n),
    campanas_hoy: (sync.metaHoy || {}).camps || [],
    chat_de_felipe: (app.chat || []).slice(-15), ultimos_mensajes_del_mentor: (sync.inbox || []).filter(m => m.cat === 'mentor').slice(-4).map(m => ({ at: m.at, b: m.b.slice(0, 600) }))
  };
  console.log(JSON.stringify(out, null, 1));
} else if (cmd === 'test') {
  const { app } = await getAll(); const m = newMsg('sistema', 'Si ves esto, las notificaciones del Panel Felipe funcionan. ✅', 'Prueba de avisos');
  await addMsgs([{ ...m, p: 1 }]); console.log(await sendPush(app, [toPayload(m)]));
} else { console.error('Comando: add | tick | contexto | test'); process.exit(1); }
