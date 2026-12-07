const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const config = require('../config');
const logger = require('../utils/logger');
const oauth = require('../utils/oauth');
const { applyVerification } = require('../modules/verificationCore');
const { sendVerificationLog } = require('../modules/verificationLog');
const { successPage, messagePage } = require('./pages');

const STATE_TTL_MS = 10 * 60 * 1000;
const RATE_LIMIT = 40;
const RATE_WINDOW_MS = 60 * 1000;
const COOKIE_NAME = 'fmc_state';

const states = new Map();
const hits = new Map();

const logo = fs.existsSync(config.logo.path) ? fs.readFileSync(config.logo.path) : null;
const secureFlag = config.oauth.publicUrl.startsWith('https') ? '; Secure' : '';
const clearCookie = `${COOKIE_NAME}=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax${secureFlag}`;

const clientIp = (req) =>
  req.headers['cf-connecting-ip'] ||
  String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
  req.socket.remoteAddress ||
  'unknown';

const isLimited = (ip) => {
  const now = Date.now();
  const current = hits.get(ip);
  const entry = current && current.reset > now ? current : { count: 0, reset: now + RATE_WINDOW_MS };
  entry.count += 1;
  hits.set(ip, entry);
  return entry.count > RATE_LIMIT;
};

const parseCookies = (req) =>
  Object.fromEntries(
    String(req.headers.cookie || '')
      .split(';')
      .map((part) => part.trim().split('='))
      .filter((pair) => pair.length === 2)
  );

const safeEqual = (a, b) => {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};

const send = (res, status, html, headers = {}) => {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'none'",
    ...headers,
  });
  res.end(html);
};

const redirect = (res, location, headers = {}) => {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store', ...headers });
  res.end();
};

const handleLogin = (res) => {
  const state = crypto.randomBytes(24).toString('hex');
  states.set(state, Date.now() + STATE_TTL_MS);
  redirect(res, oauth.authorizeUrl(state), {
    'Set-Cookie': `${COOKIE_NAME}=${state}; Max-Age=${STATE_TTL_MS / 1000}; Path=/; HttpOnly; SameSite=Lax${secureFlag}`,
  });
};

const handleCallback = async (client, req, res, url) => {
  const state = url.searchParams.get('state') || '';
  const code = url.searchParams.get('code');
  const cookieState = parseCookies(req)[COOKIE_NAME] || '';
  const expires = states.get(state);
  states.delete(state);

  const valid = state && cookieState && safeEqual(state, cookieState) && expires && expires > Date.now();
  const headers = { 'Set-Cookie': clearCookie };

  if (!valid) {
    send(res, 400, messagePage('Sessione non valida', 'La sessione è scaduta o non è valida. Torna su Discord e clicca di nuovo il pulsante di verifica.', { retry: false }), headers);
    return;
  }

  if (url.searchParams.get('error') || !code) {
    send(res, 400, messagePage('Autorizzazione annullata', 'Per verificarti devi autorizzare l\'accesso con Discord.'), headers);
    return;
  }

  try {
    const tokens = await oauth.exchangeCode(code);
    const identity = await oauth.fetchIdentity(tokens.access_token);
    const guild = await client.guilds.fetch(config.guildId);
    const result = await applyVerification(guild, identity.id);

    if (result.status === 'not_member') {
      send(res, 403, messagePage('Non sei nel server', `Prima di verificarti devi entrare in ${config.serverName}. Poi riprova.`), headers);
      return;
    }

    if (result.status === 'misconfigured' || result.status === 'unmanageable') {
      send(res, 500, messagePage('Verifica non disponibile', 'Contatta lo staff: la verifica non è configurata correttamente.', { retry: false }), headers);
      return;
    }

    if (result.status === 'ok') {
      await sendVerificationLog({
        client,
        member: result.member,
        added: result.added,
        removed: result.removed,
        method: 'oauth',
      });
    }

    send(res, 200, successPage(identity.global_name || identity.username), headers);
  } catch (error) {
    logger.error('Verifica OAuth2 fallita:', error);
    send(res, 500, messagePage('Errore imprevisto', 'Non è stato possibile completare la verifica. Riprova tra qualche minuto.'), headers);
  }
};

const route = async (client, req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    res.end();
    return;
  }

  if (url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
    return;
  }

  if (url.pathname === '/logo.png' && logo) {
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
    res.end(logo);
    return;
  }

  if (isLimited(clientIp(req))) {
    send(res, 429, messagePage('Troppe richieste', 'Attendi un minuto e riprova.', { retry: false }));
    return;
  }

  if (url.pathname === '/' || url.pathname === '/login') return handleLogin(res);
  if (url.pathname === '/callback') return handleCallback(client, req, res, url);

  send(res, 404, messagePage('Pagina non trovata', 'La pagina richiesta non esiste.', { retry: false }));
};

const startWebServer = (client) => {
  const server = http.createServer((req, res) => {
    route(client, req, res).catch((error) => {
      logger.error('Errore del server web:', error);
      if (!res.headersSent) send(res, 500, messagePage('Errore imprevisto', 'Riprova tra qualche minuto.', { retry: false }));
    });
  });

  server.on('error', (error) => logger.error('Server di verifica non avviato:', error));
  server.listen(config.oauth.port, '0.0.0.0', () => {
    logger.info(`Server di verifica in ascolto sulla porta ${config.oauth.port}`);
    logger.info(`Redirect da aggiungere nel Developer Portal (OAuth2 > Redirects): ${oauth.redirectUri()}`);
  });

  setInterval(() => {
    const now = Date.now();
    for (const [state, expires] of states) if (expires < now) states.delete(state);
    for (const [ip, entry] of hits) if (entry.reset < now) hits.delete(ip);
  }, 60_000).unref();

  return server;
};

module.exports = { startWebServer };
