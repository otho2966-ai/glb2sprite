// CDP driver: node tools/shot.mjs <out.png> [waitExpr] [timeoutSec] [evalExpr]
import fs from 'node:fs';
const out = process.argv[2] || 'shots/shot.png';
const waitExpr = process.argv[3] || '!!window.__game';
const timeoutSec = Number(process.argv[4] || 60);
const evalExpr = process.argv[5] || '';
const port = process.env.CDP_PORT || 9222;
const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = list.find((t) => t.type === 'page' && t.url.includes((process.env.CDP_MATCH || '4175'))) || list.find((t) => t.type === 'page');
if (!page) { console.error('no page target'); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pending = new Map(); const logs = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.consoleAPICalled') {
    const txt = m.params.args.map((a) => a.value !== undefined ? a.value : (a.description || a.type)).join(' ');
    logs.push(`[${m.params.type}] ${txt}`);
  } else if (m.method === 'Runtime.exceptionThrown') {
    const d = m.params.exceptionDetails;
    logs.push('[exception] ' + (d.exception && d.exception.description ? d.exception.description : d.text));
  } else if (m.method === 'Log.entryAdded') {
    logs.push(`[log:${m.params.entry.level}] ${m.params.entry.text}`);
  }
};
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.result && r.result.exceptionDetails) return { error: r.result.exceptionDetails.exception ? r.result.exceptionDetails.exception.description : r.result.exceptionDetails.text };
  return r.result && r.result.result ? r.result.result.value : undefined;
};
const t0 = Date.now();
let ok = false;
while ((Date.now() - t0) / 1000 < timeoutSec) {
  const v = await ev(`(() => { try { return (${waitExpr}) ? 'yes' : (document.getElementById('err') && document.getElementById('err').style.display === 'flex' ? 'err' : 'no'); } catch(e) { return 'exc:' + e.message; } })()`);
  if (v === 'yes') { ok = true; break; }
  if (v === 'err' || (typeof v === 'string' && v.startsWith('exc:'))) { console.log('WAIT STATUS', v); break; }
  await new Promise((r) => setTimeout(r, 400));
}
console.log('wait', ok ? 'OK' : 'TIMEOUT', ((Date.now() - t0) / 1000).toFixed(1) + 's');
if (evalExpr) { const r = await ev(evalExpr); console.log('EVAL', typeof r === 'string' ? r : JSON.stringify(r)); }
if (logs.length) console.log('LOGS:\n' + logs.slice(-40).join('\n'));
const dom = await ev(`(document.getElementById('err') && document.getElementById('err').style.display === 'flex') ? document.getElementById('err').textContent : (document.getElementById('loadText') ? document.getElementById('loadText').textContent : '')`);
if (dom) console.log('DOM:', dom);
const shot = await send('Page.captureScreenshot', { format: 'png' });
if (shot.result && shot.result.data) { fs.writeFileSync(out, Buffer.from(shot.result.data, 'base64')); console.log('screenshot', out); }
ws.close();
