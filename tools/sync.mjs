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
if (cmd === 'get') { console.log(JSON.stringify(cur)); }
else if (cmd === 'merge') { const next = { ...cur, ...JSON.parse(arg) }; await call('panel_put', { slot: 'sync', d: seal(next) }); console.log('GUARDADO OK: ' + Object.keys(JSON.parse(arg)).join(', ')); }
else { console.error('Comando: get | merge'); process.exit(1); }
