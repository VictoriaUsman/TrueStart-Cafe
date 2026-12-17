// Local adapter for the existing Vercel handlers; no worker processes or cron jobs.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');
const workspace = path.resolve(__dirname, '..');
const inherited = new Set(Object.keys(process.env));
for (const name of ['.env', '.env.local']) {
  const file = path.join(workspace, name);
  if (fs.existsSync(file)) for (const [key, value] of Object.entries(parseEnv(fs.readFileSync(file, 'utf8')))) {
    if (!inherited.has(key)) process.env[key] = value;
  }
}
const handlers = new Map([
  ['/', '../api/dashboard'], ['/api/dashboard', '../api/dashboard'],
  ['/api/shopify-categories', '../api/shopify-categories'], ['/api/cross-channel', '../api/cross-channel'],
  ['/api/meta-littledata', '../api/meta-littledata'],
  ['/api/bof-range', '../api/bof-range'], ['/api/creative-dashboard', '../api/creative-dashboard'], ['/api/amazon', '../api/amazon'],
]);
const assets = new Map(['meta-littledata.js', 'amazon.js', 'amazon-charts.js', 'amazon-category.html', 'shopify-categories.js', 'cross-channel.js', 'creative-dashboard.js', 'dashboard.css', 'dashboard-ui.js', 'line-chart.js', 'truestart-logo.png', 'header-bg.jpg'].map(name => ['/' + name, path.join(workspace, 'public', name)]));
const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
    if (assets.has(url.pathname)) {
      res.setHeader('Content-Type', url.pathname.endsWith('.html') ? 'text/html; charset=utf-8' : url.pathname.endsWith('.png') ? 'image/png' : url.pathname.endsWith('.jpg') ? 'image/jpeg' :url.pathname.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8');
      return res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(assets.get(url.pathname)));
    }
    if (!handlers.has(url.pathname)) { res.writeHead(404); return res.end('Not found'); }
    res.status = code => { res.statusCode = code; return res; };
    res.send = body => { res.end(req.method === 'HEAD' ? undefined : body); return res; };
    res.json = body => { res.setHeader('Content-Type', 'application/json; charset=utf-8'); return res.send(JSON.stringify(body)); };
    const mod = require(handlers.get(url.pathname));
    await (mod.default || mod)(req, res);
  } catch (error) {
    console.error('[dev]', error.message);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Unable to load this report. Check the terminal for details.');
  }
});
const port = Number(process.env.PORT || 3000);
server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is in use. Stop the other server or set PORT to a different number.` : error.message);
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () => console.log(`TrueStart dashboard: http://localhost:${port}\nRefresh to see HTML/CSS changes. Restart after server-code changes. Ctrl+C to stop.`));
process.on('SIGINT', () => { server.close(); server.closeAllConnections(); });
