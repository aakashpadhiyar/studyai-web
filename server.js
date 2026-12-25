// Static server + CORS proxy for Kilo's free AI gateway (it sends no CORS headers, so browsers can't call it directly).
// Run: node server.js  → http://localhost:8765
const http = require('http'), fs = require('fs'), path = require('path');
const KILO = 'https://api.kilo.ai/api/openrouter/chat/completions';
const TYPES = {'.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2'}; // only these are served

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/ai') {
    if (req.method === 'GET') return res.end('ok'); // app pings this to detect the proxy
    const body = await new Promise(ok => { let b = ''; req.on('data', c => b += c); req.on('end', () => ok(b)); });
    try {
      const r = await fetch(KILO, {method: 'POST', headers: {'Content-Type': 'application/json'}, body, signal: AbortSignal.timeout(170000)});
      res.writeHead(r.status, {'Content-Type': 'application/json'}).end(await r.text());
    } catch (e) { res.writeHead(502).end(JSON.stringify({error: e.message})); }
    return;
  }
  const file = path.join(__dirname, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
  if (!file.startsWith(__dirname + path.sep) || !TYPES[path.extname(file)] || !fs.existsSync(file) || file === __filename) return res.writeHead(404).end('Not found');
  res.writeHead(200, {'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream'}).end(fs.readFileSync(file));
}).listen(8765, () => console.log('StudyAI → http://localhost:8765'));
