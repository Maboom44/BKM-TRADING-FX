import 'dotenv/config';
import express from 'express';
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 4000);
const DERIV_CLIENT_ID = process.env.DERIV_CLIENT_ID || '';
const DERIV_REDIRECT_URI = process.env.DERIV_REDIRECT_URI || `http://localhost:${PORT}/`;
const DERIV_CLIENT_SECRET = process.env.DERIV_CLIENT_SECRET || '';
const DERIV_AUTH_URL = 'https://auth.deriv.com/oauth2/auth';
const DERIV_TOKEN_URL = 'https://auth.deriv.com/oauth2/token';
const DERIV_API_URL = 'https://api.derivws.com';
const SESSION_COOKIE = 'bkm_deriv_session';
const STATE_COOKIE = 'bkm_deriv_oauth_state';
const OAUTH_CALLBACK_PATH = '/api/auth/deriv/callback';
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24;
const pendingAuthorizations = new Map();
const sessions = new Map();

class DerivApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

app.disable('x-powered-by');
app.use(express.json({ limit: '16kb' }));
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  next();
});

function base64Url(value) {
  return value.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function cookieValue(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

function cookieHeader(name, value, options = {}) {
  const attributes = [`${name}=${encodeURIComponent(value)}`, `Path=${options.path || '/'}`, 'HttpOnly', 'SameSite=Lax'];
  if (options.maxAge !== undefined) attributes.push(`Max-Age=${options.maxAge}`);
  if (DERIV_REDIRECT_URI.startsWith('https:')) attributes.push('Secure');
  return attributes.join('; ');
}

function clearCookieHeader(name, cookiePath) {
  return cookieHeader(name, '', { path: cookiePath, maxAge: 0 });
}

function redirectAuthResult(res, result, returnTo = '/') {
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  const path = ['/bot.html', '/chart.html'].includes(returnTo) ? returnTo : '/';
  res.redirect(`${path}?deriv_auth=${encodeURIComponent(result)}`);
}

function getSession(req) {
  const sessionId = cookieValue(req, SESSION_COOKIE);
  if (!sessionId) return null;
  const session = sessions.get(sessionId);
  if (!session || session.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return { sessionId, session };
}

function requireSameOrigin(req, res) {
  const origin = req.get('origin');
  if (origin && origin === new URL(DERIV_REDIRECT_URI).origin) return true;
  res.status(403).json({ error: 'Request origin was not accepted.' });
  return false;
}

async function derivJson(response) {
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new DerivApiError(502, 'Deriv returned an unreadable response.');
  }
  if (!response.ok) {
    const message = payload.errors?.[0]?.message;
    throw new DerivApiError(response.status, message || 'Deriv rejected the request.');
  }
  return payload;
}

function sendDerivError(res, error) {
  const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599 ? error.status : 502;
  res.status(status).json({ error: error.message || 'Deriv request failed.' });
}

function activeSession(req, res) {
  const entry = getSession(req);
  if (!entry) {
    res.status(401).json({ error: 'Connect your Deriv account again.' });
    return null;
  }
  return entry;
}

app.post('/api/deriv/token', async (req, res) => {
  if (!requireSameOrigin(req, res)) return;
  const { code, code_verifier: codeVerifier, redirect_uri: redirectUri } = req.body || {};
  if (typeof code !== 'string' || !code || typeof codeVerifier !== 'string' || !codeVerifier) {
    res.status(400).json({ error: 'The OAuth code or PKCE verifier is missing.' });
    return;
  }
  if (!DERIV_CLIENT_ID) {
    res.status(503).json({ error: 'Deriv OAuth is not configured on this server.' });
    return;
  }
  if (typeof redirectUri !== 'string' || redirectUri !== DERIV_REDIRECT_URI) {
    res.status(400).json({ error: 'The OAuth redirect URI does not match the server configuration.' });
    return;
  }

  try {
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: DERIV_CLIENT_ID,
      code,
      code_verifier: codeVerifier,
      redirect_uri: redirectUri
    });
    if (DERIV_CLIENT_SECRET) form.set('client_secret', DERIV_CLIENT_SECRET);
    const response = await fetch(DERIV_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
      signal: AbortSignal.timeout(10000)
    });
    const tokenPayload = await derivJson(response);
    const accessToken = tokenPayload.access_token;
    const expiresIn = Number(tokenPayload.expires_in);
    if (typeof accessToken !== 'string' || !accessToken || !Number.isFinite(expiresIn) || expiresIn <= 0) {
      throw new DerivApiError(502, 'Deriv did not return a valid access token.');
    }

    const sessionId = randomBytes(32).toString('hex');
    const maxAge = Math.min(Math.floor(expiresIn), SESSION_MAX_AGE_SECONDS);
    sessions.set(sessionId, {
      accessToken,
      expiresAt: Date.now() + expiresIn * 1000,
      accounts: []
    });
    res.setHeader('Set-Cookie', cookieHeader(SESSION_COOKIE, sessionId, { path: '/api/deriv', maxAge }));
    res.json({ connected: true, expiresIn });
  } catch (error) {
    console.error('Deriv OAuth exchange failed:', error.message);
    sendDerivError(res, error);
  }
});

app.post('/api/auth/deriv/start', (req, res) => {
  if (!requireSameOrigin(req, res)) return;
  if (!DERIV_CLIENT_ID) {
    res.status(503).json({ error: 'Deriv OAuth is not configured on this server.' });
    return;
  }

  const state = base64Url(randomBytes(32));
  const verifier = base64Url(randomBytes(32));
  const challenge = base64Url(createHash('sha256').update(verifier).digest());
  pendingAuthorizations.set(state, {
    verifier,
    createdAt: Date.now(),
    returnTo: ['/bot.html', '/chart.html'].includes(req.body?.returnTo) ? req.body.returnTo : '/'
  });
  for (const [savedState, saved] of pendingAuthorizations) {
    if (Date.now() - saved.createdAt > 10 * 60 * 1000) pendingAuthorizations.delete(savedState);
  }

  const authorizationUrl = new URL(DERIV_AUTH_URL);
  authorizationUrl.search = new URLSearchParams({
    response_type: 'code',
    client_id: DERIV_CLIENT_ID,
    redirect_uri: DERIV_REDIRECT_URI,
    scope: 'trade account_manage',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256'
  }).toString();

  res.setHeader('Set-Cookie', cookieHeader(STATE_COOKIE, state, { path: '/', maxAge: 600 }));
  res.json({ authorizationUrl: authorizationUrl.toString() });
});

app.get(OAUTH_CALLBACK_PATH, async (req, res) => {
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const savedState = cookieValue(req, STATE_COOKIE);
  const pending = pendingAuthorizations.get(state);
  const returnTo = pending && savedState === state ? pending.returnTo : '/';
  const clearStateCookie = clearCookieHeader(STATE_COOKIE, OAUTH_CALLBACK_PATH);
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');

  if (req.query.error) {
    pendingAuthorizations.delete(state);
    res.setHeader('Set-Cookie', clearStateCookie);
    redirectAuthResult(res, 'cancelled', returnTo);
    return;
  }

  const code = typeof req.query.code === 'string' ? req.query.code : '';
  if (!code || !state || savedState !== state || !pending || Date.now() - pending.createdAt > 10 * 60 * 1000) {
    pendingAuthorizations.delete(state);
    res.setHeader('Set-Cookie', clearStateCookie);
    redirectAuthResult(res, 'failed', returnTo);
    return;
  }
  pendingAuthorizations.delete(state);

  try {
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: DERIV_CLIENT_ID,
      code,
      code_verifier: pending.verifier,
      redirect_uri: DERIV_REDIRECT_URI
    });
    if (DERIV_CLIENT_SECRET) form.set('client_secret', DERIV_CLIENT_SECRET);
    const response = await fetch(DERIV_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
      signal: AbortSignal.timeout(10000)
    });
    const tokenPayload = await derivJson(response);
    const accessToken = tokenPayload.access_token;
    const expiresIn = Number(tokenPayload.expires_in);
    if (typeof accessToken !== 'string' || !accessToken || !Number.isFinite(expiresIn) || expiresIn <= 0) {
      throw new DerivApiError(502, 'Deriv did not return a valid access token.');
    }

    const sessionId = randomBytes(32).toString('hex');
    const maxAge = Math.min(Math.floor(expiresIn), SESSION_MAX_AGE_SECONDS);
    sessions.set(sessionId, {
      accessToken,
      expiresAt: Date.now() + expiresIn * 1000,
      accounts: []
    });
    res.setHeader('Set-Cookie', [
      clearStateCookie,
      cookieHeader(SESSION_COOKIE, sessionId, { path: '/api/deriv', maxAge })
    ]);
    redirectAuthResult(res, 'connected', returnTo);
  } catch (error) {
    console.error('Deriv OAuth exchange failed:', error.message);
    res.setHeader('Set-Cookie', clearStateCookie);
    redirectAuthResult(res, 'failed', returnTo);
  }
});

app.get('/api/deriv/session', (req, res) => {
  const entry = getSession(req);
  if (!entry) {
    res.json({ connected: false });
    return;
  }
  res.json({ connected: true, expiresAt: entry.session.expiresAt });
});

app.get('/api/deriv/accounts', async (req, res) => {
  const entry = activeSession(req, res);
  if (!entry) return;
  try {
    const response = await fetch(`${DERIV_API_URL}/trading/v1/options/accounts`, {
      headers: { Authorization: `Bearer ${entry.session.accessToken}` },
      signal: AbortSignal.timeout(10000)
    });
    const payload = await derivJson(response);
    if (!Array.isArray(payload.data)) throw new DerivApiError(502, 'Deriv returned an invalid account list.');
    const accounts = payload.data.map(account => {
      if (typeof account.account_id !== 'string' || !['demo', 'real'].includes(account.account_type) ||
          typeof account.currency !== 'string' || account.balance === null || account.balance === '' ||
          !Number.isFinite(Number(account.balance))) {
        throw new DerivApiError(502, 'Deriv returned an incomplete account record.');
      }
      return {
        accountId: account.account_id,
        account_id: account.account_id,
        id: account.account_id,
        loginid: account.account_id,
        accountType: account.account_type,
        account_type: account.account_type,
        currency: account.currency,
        balance: Number(account.balance),
        status: account.status
      };
    }).filter(account => account.status === 'active');
    entry.session.accounts = accounts;
    res.json({ accounts });
  } catch (error) {
    sendDerivError(res, error);
  }
});

app.post('/api/deriv/otp', async (req, res) => {
  if (!requireSameOrigin(req, res)) return;
  const entry = activeSession(req, res);
  if (!entry) return;
  const accountId = req.body?.accountId;
  if (typeof accountId !== 'string' || !accountId) {
    res.status(400).json({ error: 'Choose a Deriv account before connecting.' });
    return;
  }
  const account = entry.session.accounts.find(item => item.accountId === accountId);
  if (!account) {
    res.status(404).json({ error: 'Choose an account returned by Deriv before connecting.' });
    return;
  }
  try {
    const response = await fetch(`${DERIV_API_URL}/trading/v1/options/accounts/${encodeURIComponent(account.accountId)}/otp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${entry.session.accessToken}` },
      signal: AbortSignal.timeout(10000)
    });
    const payload = await derivJson(response);
    const socketUrl = payload.data?.url;
    if (typeof socketUrl !== 'string') throw new DerivApiError(502, 'Deriv did not return an authenticated WebSocket URL.');
    const parsedUrl = new URL(socketUrl);
    const expectedPath = `/trading/v1/options/ws/${account.accountType}`;
    if (parsedUrl.protocol !== 'wss:' || parsedUrl.host !== 'api.derivws.com' || parsedUrl.pathname !== expectedPath) {
      throw new DerivApiError(502, 'Deriv returned an unexpected account connection URL.');
    }
    res.json({ url: socketUrl });
  } catch (error) {
    sendDerivError(res, error);
  }
});

app.post('/api/deriv/accounts/:accountId/otp', async (req, res) => {
  if (!requireSameOrigin(req, res)) return;
  const entry = activeSession(req, res);
  if (!entry) return;
  const account = entry.session.accounts.find(item => item.accountId === req.params.accountId);
  if (!account) {
    res.status(404).json({ error: 'Choose an account returned by Deriv before connecting.' });
    return;
  }
  try {
    const response = await fetch(`${DERIV_API_URL}/trading/v1/options/accounts/${encodeURIComponent(account.accountId)}/otp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${entry.session.accessToken}` },
      signal: AbortSignal.timeout(10000)
    });
    const payload = await derivJson(response);
    const socketUrl = payload.data?.url;
    if (typeof socketUrl !== 'string') throw new DerivApiError(502, 'Deriv did not return an authenticated WebSocket URL.');
    const parsedUrl = new URL(socketUrl);
    const expectedPath = `/trading/v1/options/ws/${account.accountType}`;
    if (parsedUrl.protocol !== 'wss:' || parsedUrl.host !== 'api.derivws.com' || parsedUrl.pathname !== expectedPath) {
      throw new DerivApiError(502, 'Deriv returned an unexpected account connection URL.');
    }
    res.json({ url: socketUrl });
  } catch (error) {
    sendDerivError(res, error);
  }
});

app.post('/api/deriv/logout', (req, res) => {
  if (!requireSameOrigin(req, res)) return;
  const sessionId = cookieValue(req, SESSION_COOKIE);
  if (sessionId) sessions.delete(sessionId);
  res.setHeader('Set-Cookie', clearCookieHeader(SESSION_COOKIE, '/api/deriv'));
  res.json({ disconnected: true });
});

app.get('/', async (req, res, next) => {
  if (!req.query.code && !req.query.error) {
    next();
    return;
  }

  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const savedState = cookieValue(req, STATE_COOKIE);
  const pending = pendingAuthorizations.get(state);
  const clearStateCookie = clearCookieHeader(STATE_COOKIE, '/');
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');

  if (req.query.error) {
    pendingAuthorizations.delete(state);
    res.setHeader('Set-Cookie', clearStateCookie);
    res.redirect('/?deriv_auth=cancelled');
    return;
  }

  const code = typeof req.query.code === 'string' ? req.query.code : '';
  if (!code || !state || savedState !== state || !pending || Date.now() - pending.createdAt > 10 * 60 * 1000) {
    pendingAuthorizations.delete(state);
    res.setHeader('Set-Cookie', clearStateCookie);
    res.redirect('/?deriv_auth=failed');
    return;
  }
  pendingAuthorizations.delete(state);

  try {
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: DERIV_CLIENT_ID,
      code,
      code_verifier: pending.verifier,
      redirect_uri: DERIV_REDIRECT_URI
    });
    if (DERIV_CLIENT_SECRET) form.set('client_secret', DERIV_CLIENT_SECRET);
    const response = await fetch(DERIV_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
      signal: AbortSignal.timeout(10000)
    });
    const tokenPayload = await derivJson(response);
    const accessToken = tokenPayload.access_token;
    const expiresIn = Number(tokenPayload.expires_in);
    if (typeof accessToken !== 'string' || !accessToken || !Number.isFinite(expiresIn) || expiresIn <= 0) {
      throw new DerivApiError(502, 'Deriv did not return a valid access token.');
    }

    const sessionId = randomBytes(32).toString('hex');
    const maxAge = Math.min(Math.floor(expiresIn), SESSION_MAX_AGE_SECONDS);
    sessions.set(sessionId, {
      accessToken,
      expiresAt: Date.now() + expiresIn * 1000,
      accounts: []
    });
    res.setHeader('Set-Cookie', [
      clearStateCookie,
      cookieHeader(SESSION_COOKIE, sessionId, { path: '/api/deriv', maxAge })
    ]);
    res.redirect('/?deriv_auth=connected');
  } catch (error) {
    console.error('Deriv OAuth root callback failed:', error.message);
    res.setHeader('Set-Cookie', clearStateCookie);
    res.redirect('/?deriv_auth=failed');
  }
});

app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, () => console.log(`BKM TRADING FX running at http://localhost:${PORT}`));
