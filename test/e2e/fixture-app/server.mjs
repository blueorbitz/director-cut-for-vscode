// TEST ONLY. A tiny web app for the end-to-end tests: pages /, /cart, /checkout, a /login password form and a /dashboard
// that needs the cookie set by a good login. Listens on 127.0.0.1 only.
import http from 'node:http';

export const USER = 'demo';
export const PASSWORD = 'correct-horse-battery';
/** The cookie value after a good login. The tests grep for it to prove it never lands in a job file or a log. */
export const SESSION_COOKIE = 'dcsess-7f3a9c1e-SECRET-COOKIE-VALUE';

const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>
body{font-family:Segoe UI,Arial,sans-serif;margin:0;background:#f5f7fb;color:#1b2330}
header{background:#2563eb;color:#fff;padding:18px 32px;font-size:22px}
main{padding:40px 32px;max-width:720px}
a.btn,button{display:inline-block;background:#2563eb;color:#fff;border:0;border-radius:8px;padding:12px 22px;font-size:18px;text-decoration:none;cursor:pointer}
input{font-size:18px;padding:10px;margin:6px 0;width:320px}
@keyframes pulse{0%{transform:scale(1)}50%{transform:scale(1.06)}100%{transform:scale(1)}}
.pulse{animation:pulse 1.2s infinite;display:inline-block;margin-left:12px;color:#2563eb;font-weight:600}
</style></head><body><header>Fixture Shop</header><main>${body}</main></body></html>`;

function cookieOf(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return undefined;
}

export function startFixtureApp(port = 0) {
  const hits = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    hits.push(`${req.method} ${url.pathname}`);
    const html = (code, body, headers = {}) => {
      res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', ...headers });
      res.end(body);
    };
    if (url.pathname === '/') return html(200, page('Fixture Shop', '<h1>Welcome</h1><p>One great product.</p><a id="to-cart" class="btn" href="/cart">Add to cart</a><span class="pulse">New</span>'));
    if (url.pathname === '/cart') return html(200, page('Cart', '<h1>Your cart</h1><p>1 item: Widget, $9</p><a id="to-checkout" class="btn" href="/checkout">Checkout</a><span class="pulse">1 item</span>'));
    if (url.pathname === '/checkout') return html(200, page('Checkout', '<h1>Checkout</h1><p>Total $9. Thank you.</p><span class="pulse">Paid</span>'));
    if (url.pathname === '/login' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const form = new URLSearchParams(body);
        if (form.get('username') === USER && form.get('password') === PASSWORD) {
          res.writeHead(302, { location: '/dashboard', 'set-cookie': `dc_session=${SESSION_COOKIE}; Path=/; HttpOnly` });
          return res.end();
        }
        html(401, page('Login', '<h1>Sign in</h1><p>Wrong user or password.</p>'));
      });
      return;
    }
    if (url.pathname === '/login') {
      return html(200, page('Login', '<h1>Sign in</h1><form method="post" action="/login"><input name="username" placeholder="Username" autocomplete="username"><br><input name="password" type="password" placeholder="Password" autocomplete="current-password"><br><button type="submit">Sign in</button></form>'));
    }
    if (url.pathname === '/dashboard') {
      if (cookieOf(req, 'dc_session') !== SESSION_COOKIE) {
        res.writeHead(302, { location: '/login' });
        return res.end();
      }
      return html(200, page('Dashboard', '<h1>Dashboard</h1><p>Orders today: 42</p><span class="pulse">Live</span>'));
    }
    html(404, page('Not found', '<h1>Not found</h1>'));
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ url: `http://127.0.0.1:${addr.port}`, port: addr.port, hits, close: () => new Promise((r) => server.close(() => r())) });
    });
  });
}

if (process.argv[1] && import.meta.url === new URL(`file:///${process.argv[1].replace(/\\/g, '/')}`).href) {
  const app = await startFixtureApp(Number(process.env.PORT || 4173));
  console.log(`fixture app on ${app.url}`);
}
