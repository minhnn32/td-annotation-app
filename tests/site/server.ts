// A small shop for the e2e tests: a login, a cart, a menu, and pages that are slow, missing or need the login.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

const USER = 'user';
const PASSWORD = 'secret';
const ITEMS: Record<string, string> = { 1: 'Red lamp', 2: 'Blue chair' };

export interface TestSite {
  url: string;
  /** Requested paths, in order. */
  requests: string[];
  /** More pages, by path: the HTML of the body. */
  pages: Record<string, string>;
  /** Sends the visitor to another address before anything else, as a website does that answers only at https://www.… */
  redirect: (host: string, path: string) => string | null;
  /** Lets every /slow.html that is waiting be answered. */
  releaseSlow(): void;
  close(): Promise<void>;
}

const MENU = `<button id="menu-button" aria-expanded="false">Open Menu</button>
<nav id="menu" hidden></nav>
<script>
  document.getElementById('menu-button').onclick = () => {
    const menu = document.getElementById('menu');
    menu.hidden = !menu.hidden;
    menu.innerHTML = menu.hidden ? '' : '<a href="/inventory.html">All Items</a> <a href="/account.html">Account</a>';
  };
</script>`;

const page = (title: string, body: string): string => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>${title}</title><style>body { font: 16px sans-serif; margin: 20px } nav { margin: 8px 0 }</style></head>
<body>${body}</body></html>`;

const LOGIN = page('Login', `<h1>Login</h1><form method="post" action="/login">
<p><label>User name <input name="user"></label></p><p><label>Password <input name="password" type="password"></label></p>
<button>Login</button></form>`);

/** Behaves like a React app: one page, elements replaced on every click, and events that go no further. */
const APP = `<style>.hidden { position: absolute; clip-path: inset(50%) }</style>
<div id="root"></div><script>
  const root = document.getElementById('root');
  const draw = () => {
    root.innerHTML = '<button aria-label="Cart, empty" data-view="cart"><svg width="20" height="20"><rect width="20" height="20"/></svg></button>'
      + '<button data-menu>More<span class="hidden"> options</span><span style="opacity:0"> now</span></button>'
      + (root.dataset.open ? '<ul><li><a data-view="orders">Orders</a></li><li><a data-view="help">Help</a></li></ul>' : '')
      + '<p>' + location.pathname + '</p>';
  };
  // the menu opens as soon as the pointer goes down, and everything is drawn again
  window.addEventListener('pointerdown', (e) => {
    if (e.target.closest('[data-menu]')) { root.dataset.open = '1'; draw(); }
    if (e.target.dataset.view === 'orders') e.target.textContent = 'Loading';
  }, true);
  root.addEventListener('click', (e) => {
    e.stopPropagation();
    const to = e.target.closest('[data-view]');
    if (to) { history.pushState(null, '', '/app/' + to.dataset.view); delete root.dataset.open; }
    draw();
  });
  draw();
</script>`;

const cookies = (req: IncomingMessage): Record<string, string> => Object.fromEntries(
  (req.headers.cookie ?? '').split('; ').filter(Boolean).map((c) => c.split('=') as [string, string]));

async function form(req: IncomingMessage): Promise<URLSearchParams> {
  let body = '';
  for await (const chunk of req) body += chunk;
  return new URLSearchParams(body);
}

export async function startSite(port = 0): Promise<TestSite> {
  const requests: string[] = [];
  const pages: Record<string, string> = {};
  let slow: (() => void)[] = [];

  const answer = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url!, 'http://site');
    requests.push(url.pathname + url.search);
    const { session, cart = '' } = cookies(req);
    const inCart = cart.split('.').filter(Boolean);
    const html = (title: string, body: string, status = 200) => {
      const badge = inCart.length ? `<span class="badge">${inCart.length}</span>` : '';
      res.writeHead(status, { 'content-type': 'text/html' }).end(page(title,
        `${MENU}<a href="/cart.html" id="cart" aria-label="Cart">&#128722;${badge}</a><h1>${title}</h1>${body}`));
    };
    const go = (to: string, cookie?: string) =>
      res.writeHead(302, { location: to, ...(cookie && { 'set-cookie': `${cookie}; Path=/; Max-Age=3600` }) }).end();

    const elsewhere = site.redirect(req.headers.host ?? '', req.url!);
    if (elsewhere) return void go(elsewhere);
    if (req.method === 'POST') {
      const data = await form(req);
      if (url.pathname === '/login') {
        return void (data.get('user') === USER && data.get('password') === PASSWORD ? go('/inventory.html', 'session=1') : go('/'));
      }
      if (url.pathname === '/cart/add') return void go('/cart.html', `cart=${[...inCart, data.get('id')].join('.')}`);
      if (url.pathname === '/cart/remove') return void go('/cart.html', `cart=${inCart.filter((id) => id !== data.get('id')).join('.')}`);
      return void go('/deleted.html');
    }

    if (pages[url.pathname]) return html('Test page', pages[url.pathname]);
    switch (url.pathname) {
      case '/': return void res.writeHead(200, { 'content-type': 'text/html' }).end(LOGIN);
      case '/inventory.html': return html('Products', `<ul>${Object.entries(ITEMS).map(([id, name]) =>
        `<li><a href="/item?id=${id}">${name}</a></li>`).join('')}</ul>
        <p><a href="/item?id=2" target="_blank">Blue chair in a new tab</a></p>
        <button aria-label="Search" onclick="location.href='/search.html'">&#128269;</button>`);
      case '/item': {
        const id = url.searchParams.get('id') ?? '';
        if (!ITEMS[id]) return html('Not found', '<p>No such product.</p>', 404);
        return html(ITEMS[id], `<form method="post" action="/cart/add"><input type="hidden" name="id" value="${id}">
          <button>Add to cart</button></form>`);
      }
      case '/cart.html': return html('Cart', `<ul>${inCart.map((id) => `<li>${ITEMS[id]}
        <form method="post" action="/cart/remove"><input type="hidden" name="id" value="${id}"><button>Remove</button></form></li>`).join('')}</ul>
        <a href="/checkout.html">Checkout</a>`);
      case '/checkout.html': return html('Checkout', '<p>Your order</p><a href="/cart.html">Cancel</a>');
      case '/search.html': return html('Search', '<form action="/search.html"><input name="q" aria-label="Search for"></form>');
      case '/account.html': return void (session
        ? html('Account', '<form method="post" action="/delete"><button>Delete account</button></form>') : go('/'));
      case '/deleted.html': return html('Deleted', '<p>The account is gone.</p>');
      // like a web app: the page itself notices that nobody is logged in, and draws the login form later
      case '/app-account.html': return void res.writeHead(200, { 'content-type': 'text/html' }).end(page('Shop app',
        `<div id="root"></div><script>
          history.replaceState(null, '', '/app-login');
          requestAnimationFrame(() => { document.getElementById('root').innerHTML = '<input type="password" aria-label="Password">'; });
        </script>`));
      case '/orders.csv': return void res.writeHead(200, { 'content-type': 'text/csv',
        'content-disposition': 'attachment; filename="orders.csv"' }).end('id\n1\n');
      case '/empty': return void res.writeHead(204).end();
      case '/to-app': return void res.writeHead(302, { location: 'shopapp://open' }).end();
      case '/links.html': return html('Links', `<a href="shopapp://open">Open in our app</a> <a href="/">Login</a>
        <a href="/to-app">Open by redirect</a>
        <button onclick="setTimeout(() => { location.href = '/'; }, 50)">Save</button>
        <button onclick="window.close()">Close</button>
        <button onclick="document.body.append(Object.assign(document.createElement('iframe'), { src: 'shopapp://frame' }))">Frame</button>`);
      case '/form.html': return html('Forms', `<form action="/search.html"><label for="q">Search for</label> <input id="q" name="q">
        <button>Find</button></form><p><textarea aria-label="Comment"></textarea></p>
        <div contenteditable="true" aria-label="Story" style="border: 1px solid">Once</div>
        <label><input type="checkbox" id="terms"> I agree</label>`);
      case '/selectors.html': return html('Selectors', `<button id="radix-:r1:">Generated</button>
        <ul><li><a href="/selectors.html?q=lamps&amp;page=2">Next</a></li><li><a href="#top">Top</a> <a href="#top">Top again</a></li></ul>
        <button data-test="buy-1">Tested</button> <label><input type="radio" name="size" value="s"> Small</label>
        <label><input type="radio" name="size" value="m"> Medium</label><shop-chat></shop-chat>
        <script>document.querySelector('shop-chat').attachShadow({ mode: 'open' }).innerHTML = '<p><button>Chat</button></p>';</script>`);
      case '/guard.html': return html('Guard', `<form method="post" action="/delete"><input name="why" aria-label="Why">
        <button>Delete account</button></form><p><a href="/deleted.html">ログアウト</a> <a href="/sent.html">Payment</a></p>
        <button onclick="document.title = 'clicked'">Remove</button>`);
      case '/leaving.html': return html('Leaving', `<a href="/slow-empty" onclick="setTimeout(() => history.replaceState(null, '', '?left'), 100)">
        Nothing</a> <a href="/slow.html" onclick="setTimeout(() => history.replaceState(null, '', '?left'), 100)">Slow</a>`);
      case '/app.html': return html('App', APP);
      case '/slow-empty': await new Promise<void>((resolve) => { slow.push(resolve); }); return void res.writeHead(204).end();
      case '/slow.html':
        await new Promise<void>((resolve) => { slow.push(resolve); });
        return html('Slow page', '');
      default: return html('Page not found', '', 404);
    }
  };

  const server = createServer((req, res) => void answer(req, res));
  await new Promise<void>((resolve) => { server.listen(port, '127.0.0.1', resolve); });
  const releaseSlow = () => { for (const release of slow) release(); slow = []; };
  const site: TestSite = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    pages,
    redirect: () => null,
    releaseSlow,
    close: () => new Promise((resolve) => {
      releaseSlow();
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
  return site;
}
