// Agenda del Panel Felipe desde la PC (la usa Claude Code cuando Felipe pide «agendame…»).
//   node tools/agenda.mjs add 2026-12-28 10:00 "Llamar al banco"     (hora: HH:MM o - si no tiene)
//   node tools/agenda.mjs list [2026-12-28]
//   node tools/agenda.mjs del <id>
// Las tareas viajan cifradas por el casillero «sync»; la app las suma sola (menos de 1 minuto si está abierta).
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const URL = 'https://byhqihcutiqemblrzfrg.supabase.co/rest/v1/rpc/', PK = 'sb_publishable_cJRqPeXURKlDArpecwxdtQ_ydtvYsdi';
const K = process.env.PANEL_KEY || fs.readFileSync(path.join(os.homedir(), '.panel-felipe', 'sync-key.txt'), 'utf8').trim();
const ek = crypto.createHash('sha256').update('panel-felipe-enc|' + K).digest();
const seal = (o) => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', ek, iv); return { enc: 1, iv: iv.toString('base64'), ct: Buffer.concat([c.update(JSON.stringify(o), 'utf8'), c.final(), c.getAuthTag()]).toString('base64') }; };
const open = (o) => { if (!o || !o.enc) return o || {}; const b = Buffer.from(o.ct, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', ek, Buffer.from(o.iv, 'base64')); d.setAuthTag(b.subarray(-16)); return JSON.parse(Buffer.concat([d.update(b.subarray(0, -16)), d.final()]).toString('utf8')); };
const call = async (fn, body) => { const r = await fetch(URL + fn, { method: 'POST', headers: { apikey: PK, 'Content-Type': 'application/json' }, body: JSON.stringify({ k: K, ...body }) }); if (!r.ok) throw new Error(fn + ' ' + r.status); return r.json(); };
const leer = async () => { const r = await call('panel_get', {}); return { app: open(r.app), sync: open(r.sync) }; };
const todas = ({ app, sync }) => { const del = new Set(sync.agendaDel || []), seen = new Set(app.agSeen || []); return (app.agenda || []).concat((sync.agendaIn || []).filter(a => !seen.has(a.id) && !(app.agenda || []).some(x => x.id === a.id))).filter(a => !del.has(a.id)).sort((a, b) => (a.f + (a.h || '')) < (b.f + (b.h || '')) ? -1 : 1); };
// escribe y relee: si otra tarea guardó al mismo tiempo, reintenta
async function guardar(cambio, ok) { for (let i = 0; i < 5; i++) { const { sync } = await leer(); await call('panel_put', { slot: 'sync', d: seal({ ...sync, ...cambio(sync) }) }); await new Promise(r => setTimeout(r, 700)); if (ok((await leer()).sync)) return; } throw new Error('No pude guardar'); }
const [cmd, a, b, ...c] = process.argv.slice(2);
if (cmd === 'add') {
  const t = c.join(' ').trim(), d = new Date(a + 'T12:00:00Z');
  if (!/^\d{4}-\d\d-\d\d$/.test(a || '') || isNaN(d) || d.toISOString().slice(0, 10) !== a || !/^(-|([01]\d|2[0-3]):[0-5]\d)$/.test(b || '') || !t) { console.error('Uso: add AAAA-MM-DD HH:MM|- "texto"'); process.exit(1); }
  const n = { id: 'c' + Date.now().toString(36), f: a, h: b === '-' ? '' : b, t };
  await guardar(s => ({ agendaIn: (s.agendaIn || []).concat([n]).slice(-200) }), s => (s.agendaIn || []).some(x => x.id === n.id));
  console.log('AGENDADO ' + n.id + ' · ' + a + ' ' + (n.h || 'sin hora') + ' · ' + t);
} else if (cmd === 'list') {
  const hoy = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10); const L = todas(await leer()).filter(x => a ? x.f === a : x.f >= hoy);
  console.log(L.length ? L.map(x => x.id + ' · ' + x.f + ' ' + (x.h || '--:--') + ' · ' + x.t).join('\n') : 'Sin tareas agendadas');
} else if (cmd === 'del' && a) {
  await guardar(s => ({ agendaIn: (s.agendaIn || []).filter(x => x.id !== a), agendaDel: [...new Set((s.agendaDel || []).concat([a]))].slice(-200) }), s => (s.agendaDel || []).includes(a)); console.log('BORRADO ' + a);
} else { console.error('Comando: add | list | del'); process.exit(1); }
