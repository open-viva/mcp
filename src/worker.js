import OAuthProvider from '@cloudflare/workers-oauth-provider';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { ClasseViva } from '@open-viva/js-sdk';
import { registerTools } from './tools.js';

const HOST = 'https://web.spaggiari.eu';
const MAX_FILE = 3 * 1024 * 1024;
const MAX_CLIENTS = 50;
const MAX_FIELD = 200;
const SCOPE = 'mcp';

// akamai answers 403 without these, same set as the open-viva reference worker
const SPOOF = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:157.0) Gecko/20100101 Firefox/157.0',
  Accept: '*/*',
  'Accept-Language': 'it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7',
  Origin: HOST,
  Referer: `${HOST}/home/app/default/login.php?target=atv&mode=`,
  'X-Requested-With': 'XMLHttpRequest',
};

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const randomId = () => hex(crypto.getRandomValues(new Uint8Array(16)));

// stable id for a grant, a hash so the username is never stored in clear
async function userIdOf({ cid, username }) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${cid}|${username.toLowerCase()}`));
  return hex(d).slice(0, 32);
}

// fetch with the spoofed headers, only for the classeviva host
function makeFetch(env) {
  return async (url, init = {}) => {
    const u = new URL(String(url));
    if (u.origin !== HOST) return fetch(u, init);

    const headers = { ...init.headers, ...SPOOF };
    // file links are plain navigations in the browser, no xhr headers
    if (/^text\/html/.test(init.headers?.Accept ?? '')) {
      headers.Accept = init.headers.Accept;
      if (init.headers.Referer) headers.Referer = init.headers.Referer;
      delete headers.Origin;
      delete headers['X-Requested-With'];
    }
    const isLogin = u.pathname.startsWith('/auth-p7/');
    if (isLogin && !headers.Cookie) headers.Cookie = `webrole=gen; PHPSESSID=${randomId()}`;
    const res = await fetch(u, { ...init, headers });
    if (!isLogin) return res;

    // the server may not issue a session cookie, so echo the one we sent
    const sent = headers.Cookie.match(/PHPSESSID=([^;]+)/)?.[1];
    const out = new Headers();
    out.append('Set-Cookie', 'webrole=gen');
    if (sent) out.append('Set-Cookie', `PHPSESSID=${sent}`);
    for (const c of res.headers.getSetCookie()) out.append('Set-Cookie', c);
    for (const [k, v] of res.headers) if (k.toLowerCase() !== 'set-cookie') out.append(k, v);
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out });
  };
}

const makeClient = (c, env) =>
  new ClasseViva({ username: c.username, password: c.password, cid: c.cid, pin: c.pin, fetch: makeFetch(env) });

// warm sessions per user, rebuilt when the password changes
const clients = new Map();
function clientFor(userId, creds, env) {
  const hit = clients.get(userId);
  if (hit && hit.pass === creds.password && hit.pin === creds.pin) return hit.cv;
  clients.delete(userId);
  // drop the oldest when full
  if (clients.size >= MAX_CLIENTS) clients.delete(clients.keys().next().value);
  const cv = makeClient(creds, env);
  clients.set(userId, { cv, pass: creds.password, pin: creds.pin });
  return cv;
}

// no disk on workers, so the file goes back inline as an mcp resource
async function inlineAttachment(cv, { evtCode, pubId, attachNum, name }) {
  const file = await cv.noticeAttachment(evtCode, pubId, attachNum);
  const fileName = name || file.fileName || `notice_${pubId}_${attachNum}`;
  const mimeType = file.contentType?.split(';')[0] || 'application/octet-stream';
  if (file.data.length > MAX_FILE) {
    throw new Error(`${fileName} is ${file.data.length} bytes, over the ${MAX_FILE} byte limit`);
  }
  return {
    content: [
      { type: 'text', text: JSON.stringify({ fileName, mimeType, bytes: file.data.length }) },
      {
        type: 'resource',
        resource: { uri: `classeviva://notice/${pubId}/${attachNum}`, mimeType, blob: file.data.toString('base64') },
      },
    ],
  };
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// mcp endpoint, ctx.props holds the credentials of the token owner
const mcpHandler = {
  async fetch(req, env, ctx) {
    const creds = ctx.props;
    if (!creds?.username) return json({ error: 'invalid grant, connect again' }, 401);
    try {
      const cv = clientFor(await userIdOf(creds), creds, env);
      // stateless, a fresh server and transport for every request
      const server = new McpServer({ name: 'classeviva', version: '1.0.0' });
      registerTools(server, cv, { saveAttachment: inlineAttachment });
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      await server.connect(transport);
      return await transport.handleRequest(req);
    } catch (e) {
      return json({ error: String(e?.message ?? e) }, 500);
    }
  },
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function consentPage(d, handle, error = '') {
  const who = d.clientDomain
    ? `pubblicata da <b>${esc(d.clientDomain)}</b>`
    : 'si e registrata da sola, il nome non e verificato';
  return (
    `<!doctype html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>collega classeviva</title><style>body{font:16px system-ui;max-width:34rem;margin:3rem auto;padding:0 1rem}` +
    `input,button{font:inherit;padding:.5rem;width:100%;box-sizing:border-box;margin:.25rem 0 .75rem}button{width:auto}</style>` +
    `<h1>collega classeviva</h1>` +
    (error ? `<p><b>${esc(error)}</b></p>` : '') +
    `<p><b>${esc(d.clientName)}</b> (${who}) vuole leggere i tuoi voti, compiti e avvisi, e segnare i compiti come fatti. ` +
    `l'accesso viene inviato a <b>${esc(d.redirectHost)}</b>.</p>` +
    (d.redirectIsLoopback ? `<p><b>attenzione:</b> l'accesso va a un'app sul tuo computer.</p>` : '') +
    `<p>inserisci le credenziali di classeviva. vengono verificate e poi cifrate con una chiave che puo sbloccare solo il token di questo collegamento.</p>` +
    `<form method="post" autocomplete="off"><input type="hidden" name="handle" value="${esc(handle)}">` +
    `<label>username o email<input name="username" required maxlength="${MAX_FIELD}"></label>` +
    `<label>password<input name="password" type="password" required maxlength="${MAX_FIELD}"></label>` +
    `<label>codice scuola (opzionale)<input name="cid" maxlength="${MAX_FIELD}"></label>` +
    `<label>pin (opzionale)<input name="pin" type="password" maxlength="${MAX_FIELD}"></label>` +
    `<button name="decision" value="approve">collega</button> <button name="decision" value="deny" formnovalidate>annulla</button></form>`
  );
}

const html = (body, status = 200, extra) => {
  const headers = new Headers(extra);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(body, { status, headers });
};

const field = (f, k, trim = true) => {
  const v = String(f.get(k) ?? '').slice(0, MAX_FIELD);
  return trim ? v.trim() : v;
};

async function authorize(req, env) {
  const oauth = env.OAUTH_PROVIDER;
  try {
    if (req.method === 'GET') {
      const request = await oauth.parseAuthRequest(req);
      const details = await oauth.describeConsent(request);
      const consent = await oauth.beginConsent(request);
      return html(consentPage(details, consent.handle), 200, consent.headers);
    }
    if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

    const form = await req.formData();
    const handle = field(form, 'handle');

    if (form.get('decision') !== 'approve') {
      const denied = await oauth.denyConsent(req, handle);
      denied.headers.set('Location', denied.redirectTo);
      return new Response(null, { status: 302, headers: denied.headers });
    }

    const creds = {
      username: field(form, 'username'),
      password: field(form, 'password', false),
      cid: field(form, 'cid'),
      pin: field(form, 'pin', false),
    };

    // verify the login before the one shot consent handle is used up
    let error = '';
    if (!creds.username || !creds.password) error = 'servono username e password';
    else {
      try {
        await makeClient(creds, env).whoami();
      } catch (e) {
        error = `login fallito: ${e.message}`;
      }
    }
    if (error) {
      const request = await oauth.parseAuthRequest(req);
      return html(consentPage(await oauth.describeConsent(request), handle, error), 200);
    }

    const approved = await oauth.approveConsent(req, handle, { scope: [SCOPE] });
    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request,
      userId: await userIdOf(creds),
      metadata: {},
      scope: [SCOPE],
      props: creds,
    });
    approved.headers.set('Location', redirectTo);
    return new Response(null, { status: 302, headers: approved.headers });
  } catch (e) {
    // oauth errors are safe to show, never echo form values
    return html(`<!doctype html><meta charset="utf-8"><p>richiesta non valida: ${esc(e?.message ?? 'errore')}</p>`, 400);
  }
}

const defaultHandler = {
  async fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (pathname === '/health') return json({ ok: true });
    if (pathname === '/authorize') return authorize(req, env);
    return json({ error: 'not found' }, 404);
  },
};

// resource url depends on the deployed domain, so the provider is built on first use
let cached;
function providerFor(origin) {
  if (cached?.origin === origin) return cached.provider;
  const provider = new OAuthProvider({
    apiRoute: '/mcp',
    apiHandler: mcpHandler,
    defaultHandler,
    authorizeEndpoint: '/authorize',
    tokenEndpoint: '/oauth/token',
    clientRegistrationEndpoint: '/oauth/register',
    scopesSupported: [SCOPE],
    requiredScopes: [SCOPE],
    clientIdMetadataDocumentEnabled: true,
    resourceMetadata: {
      resource: `${origin}/mcp`,
      authorization_servers: [origin],
      resource_name: 'classeviva',
    },
  });
  cached = { origin, provider };
  return provider;
}

export default {
  fetch(req, env, ctx) {
    return providerFor(new URL(req.url).origin).fetch(req, env, ctx);
  },
};
