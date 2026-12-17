// node tools/dump_zip.mjs <out.zip>  (CDP_PORT=9335)
import fs from 'node:fs';
const out = process.argv[2] || 'shots/test.zip';
const port = process.env.CDP_PORT || 9335;
const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = list.find((t) => t.type === 'page' && t.url.includes(process.env.CDP_MATCH || '4175'));
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pending = new Map();
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const expr = `(async () => { const blob = await window.__forge.buildZipBlob(); const buf = new Uint8Array(await blob.arrayBuffer()); let s = ''; const chunk = 0x8000; for (let i = 0; i < buf.length; i += chunk) s += String.fromCharCode.apply(null, buf.subarray(i, i + chunk)); return { b64: btoa(s), size: buf.length, results: window.__forge.state.results.length }; })()`;
const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
const v = r.result && r.result.result && r.result.result.value;
if (!v) { console.error('err', JSON.stringify(r).slice(0, 400)); process.exit(1); }
fs.writeFileSync(out, Buffer.from(v.b64, 'base64'));
console.log(JSON.stringify({ out, size: v.size, results: v.results }));
ws.close();
