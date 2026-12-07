const config = require('../config');

const API = 'https://discord.com/api/v10';

let clientId = config.oauth.clientId;

const setClientId = (id) => {
  clientId = clientId || id;
};

const redirectUri = () => `${config.oauth.publicUrl}/callback`;

const authorizeUrl = (state) => {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: config.oauth.scopes.join(' '),
    prompt: 'consent',
    state,
  });
  return `https://discord.com/oauth2/authorize?${params}`;
};

const failure = async (response, label) => {
  let detail = '';
  try {
    detail = (await response.text()).slice(0, 200);
  } catch {
    detail = '';
  }
  const error = new Error(`${label} (${response.status}) ${detail}`.trim());
  error.status = response.status;
  return error;
};

const exchangeCode = async (code) => {
  const response = await fetch(`${API}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: config.oauth.clientSecret,
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri(),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw await failure(response, 'Scambio del codice fallito');
  return response.json();
};

const fetchIdentity = async (accessToken) => {
  const response = await fetch(`${API}/users/@me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw await failure(response, 'Lettura del profilo fallita');
  return response.json();
};

module.exports = { setClientId, redirectUri, authorizeUrl, exchangeCode, fetchIdentity };
