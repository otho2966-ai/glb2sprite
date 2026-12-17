// Dump every generated sheet of the current page to a directory: node tools/dump_all.mjs <outDir>
import fs from 'node:fs'; import path from 'node:path';
const outDir = process.argv[2] || 'shots/all';
fs.mkdirSync(outDir, { recursive: true });
const port = process.env.CDP_PORT || 9335;
const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = list.find((t) => t.type === 'page' && t.url.includes(process.env.CDP_MATCH || '4175'));
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pending = new Map();
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300)); return r.result.result.value; };
const names = await ev(`window.__forge.state.results.map(r => r.clipName)`);
const meta = [];
for (const nm of names) {
  const v = await ev(`(async () => { const r = window.__forge.state.results.find(x => x.clipName === ${JSON.stringify(nm)}); const buf = new Uint8Array(await r.blob.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000)); return { b64: btoa(s), frames: r.frames, w: r.sheet.width, h: r.sheet.height, cell: r.cell, bytes: r.size }; })()`);
  fs.writeFileSync(path.join(outDir, nm + '.png'), Buffer.from(v.b64, 'base64'));
  meta.push({ clip: nm, frames: v.frames, w: v.w, h: v.h, cell: v.cell, bytes: v.bytes });
}
fs.writeFileSync(path.join(outDir, 'meta.json'), JSON.stringify(meta, null, 1));
console.log('dumped', meta.length, 'sheets to', outDir);
ws.close();
