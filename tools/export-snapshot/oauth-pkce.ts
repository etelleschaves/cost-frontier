import { createServer } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { AuthProvider, ExportConfig } from './index.js';

/** Public-client OAuth. No token, verifier, cookie, or authorization code is written to disk. */
export async function createAuthProvider(config: ExportConfig): Promise<AuthProvider> {
  const clientId = config.oauth?.clientId ?? process.env.FCF_CLIENT_ID;
  if (!clientId) throw new Error('Set config.oauth.clientId to the registered public Developer Console application ID.');
  const redirectUri = config.oauth?.redirectUri ?? 'http://localhost:8788/callback';
  const callback = new URL(redirectUri);
  if (callback.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(callback.hostname) || callback.pathname !== '/callback' || callback.search || callback.hash) throw new Error('OAuth callback must be an explicit loopback http://localhost:<port>/callback URL.');
  const port = Number(callback.port || '80');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('OAuth callback must use a nonprivileged loopback port.');
  const scopes = config.oauth?.scopes ?? ['api:use-ontologies-read'];
  if (scopes.includes('offline_access')) throw new Error('This one-time exporter intentionally does not request offline_access.');
  const base = new URL(config.baseUrl);
  if (base.protocol !== 'https:') throw new Error('OAuth issuer must be HTTPS.');
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(32).toString('base64url');
  const authorize = new URL('/multipass/api/oauth2/authorize', base);
  authorize.search = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirectUri, scope: scopes.join(' '), state, code_challenge: challenge, code_challenge_method: 'S256' }).toString();

  return await new Promise<AuthProvider>((accept, reject) => {
    let settled = false; let exchanging = false;
    const server = createServer(async (request, response) => {
      response.setHeader('Cache-Control', 'no-store'); response.setHeader('Pragma', 'no-cache'); response.setHeader('Referrer-Policy', 'no-referrer'); response.setHeader('X-Content-Type-Options', 'nosniff');
      if (request.method !== 'GET') { response.writeHead(405); response.end('Method not allowed'); return; }
      const location = new URL(request.url ?? '/', redirectUri);
      if (location.pathname !== callback.pathname) { response.writeHead(404); response.end('Not found'); return; }
      const supplied = Buffer.from(location.searchParams.get('state') ?? ''); const expected = Buffer.from(state);
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) { response.writeHead(400); response.end('OAuth state did not match. Return to the original authorization request.'); return; }
      if (settled || exchanging) { response.writeHead(409); response.end('Authorization response already processed.'); return; }
      if (location.searchParams.has('error')) { response.writeHead(403); response.end('Authorization was not granted. No credentials were saved.'); finish(new Error('Foundry authorization was denied or failed.')); return; }
      const code = location.searchParams.get('code');
      if (!code) { response.writeHead(400); response.end('Missing authorization code'); return; }
      exchanging = true;
      try {
        const tokenResponse = await fetch(new URL('/multipass/api/oauth2/token', base), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, redirect_uri: redirectUri, code, code_verifier: verifier }), signal: AbortSignal.timeout(30000), redirect: 'error' });
        if (!tokenResponse.ok) throw new Error(`Foundry token exchange returned HTTP ${tokenResponse.status}. Check the registered callback and requested scopes.`);
        const body = await tokenResponse.json() as { access_token?: unknown; token_type?: unknown; expires_in?: unknown };
        if (typeof body.access_token !== 'string' || typeof body.token_type !== 'string' || body.token_type.toLowerCase() !== 'bearer') throw new Error('Foundry token response did not contain a supported bearer token.');
        const seconds = Number(body.expires_in); if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('Foundry token response did not include a valid expiry.');
        const token = body.access_token; const expiresAt = Date.now() + seconds * 1000;
        const provider: AuthProvider = async () => { if (Date.now() >= expiresAt - 15000) throw new Error('In-memory OAuth session expired. Restart export and authorize again.'); return token; };
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        response.end('<!doctype html><html><head><meta charset="utf-8"><title>Foundry export authorized</title></head><body><h1>Foundry export authorized</h1><p>The read-only export can continue. Credentials stay in the local process memory.</p><script>history.replaceState(null,"","/complete");</script></body></html>');
        finish(undefined, provider);
      } catch (error) { response.writeHead(502); response.end('Authorization exchange failed. No credentials were saved. Return to the exporter for the sanitized error.'); finish(error instanceof Error ? error : new Error('OAuth exchange failed.')); }
    });
    const timeout = setTimeout(() => finish(new Error('Foundry authorization timed out. No credentials were saved.')), config.oauth?.timeoutMs ?? 600000);
    function finish(error?: Error, provider?: AuthProvider) { if (settled) return; settled = true; clearTimeout(timeout); server.close(); if (error) reject(error); else if (provider) accept(provider); }
    server.once('error', error => finish(new Error(`Cannot listen on the loopback OAuth callback: ${(error as NodeJS.ErrnoException).code ?? 'server error'}`)));
    server.listen(port, '127.0.0.1', () => { console.log('Open this authorization URL in the signed-in Foundry browser. The URL contains no access token:'); console.log(authorize.toString()); console.log(`Waiting on ${redirectUri}. This callback is bound to loopback only.`); });
  });
}
