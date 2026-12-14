/** Main-process trust policy. Do not accept arbitrary URL schemes or prefix matches. */
export interface DesktopConfig { appOrigin: string; apiOrigin: string; issuer: string; clientId: string; externalUrls: string[] }
export const CALLBACK_PORT = 18765;
export const LOGIN_PATH = '/desktop/callback';
export const LOGOUT_PATH = '/desktop/logout';
export const redirectUri = (path: string, port = CALLBACK_PORT) => `http://127.0.0.1:${port}${path}`;
export const defaults: DesktopConfig = { appOrigin: 'http://localhost:3000', apiOrigin: 'http://localhost:3001', issuer: 'http://127.0.0.1:18080/realms/master', clientId: 'motionexai-web', externalUrls: [] };
function secureUrl(raw: unknown): URL {
  if (typeof raw !== 'string' || raw.length > 4096 || raw !== raw.trim()) throw new Error('Invalid URL');
  const u = new URL(raw);
  if (u.username || u.password || u.hash || (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(u.hostname)))) throw new Error('Untrusted URL');
  return u;
}
export function parseConfig(input: unknown): DesktopConfig {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid desktop configuration');
  const x = {...defaults, ...input} as DesktopConfig;
  const app = secureUrl(x.appOrigin), api = secureUrl(x.apiOrigin), iss = secureUrl(x.issuer);
  if (app.pathname !== '/' || api.pathname !== '/' || app.search || api.search || iss.search || !/^\/realms\/[A-Za-z0-9._-]+\/?$/.test(iss.pathname)) throw new Error('Invalid application origins or issuer');
  if (typeof x.clientId !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(x.clientId) || !Array.isArray(x.externalUrls) || x.externalUrls.length > 30) throw new Error('Invalid desktop configuration');
  const externalUrls = x.externalUrls.map(raw => { const u = secureUrl(raw); if (u.protocol !== 'https:' || u.search) throw new Error('Invalid external URL'); return u.href; });
  return { appOrigin: app.origin, apiOrigin: api.origin, issuer: iss.href.replace(/\/$/,''), clientId: x.clientId, externalUrls };
}
export function trustedOrigin(raw: string, origin: string): boolean { try { const u = new URL(raw); return !u.username && !u.password && ['https:','http:'].includes(u.protocol) && u.origin === origin; } catch { return false; } }
export function trustedSender(raw: string, origin: string, mainFrame: boolean): boolean { return mainFrame && trustedOrigin(raw, origin); }
export function externalUrl(raw: unknown, config: DesktopConfig): string | null { try { const u = secureUrl(raw); return config.externalUrls.includes(u.href) ? u.href : null; } catch { return null; } }
export function singleParam(u: URL, key: string): string | null { const values = u.searchParams.getAll(key); return values.length === 1 ? values[0] : null; }
const randomValue = /^[A-Za-z0-9_-]{22,128}$/;
export function validateAuthorization(raw: unknown, config: DesktopConfig): { url: string; state: string } {
  const u = secureUrl(raw); const endpoint = new URL(config.issuer + '/protocol/openid-connect/auth');
  const allowed = ['client_id','response_type','redirect_uri','code_challenge','code_challenge_method','state','scope','nonce'];
  if (u.origin !== endpoint.origin || u.pathname !== endpoint.pathname || [...u.searchParams.keys()].some(k => !allowed.includes(k)) || allowed.some(k => singleParam(u,k) === null)) throw new Error('Invalid authorization URL');
  const p = (key: string) => singleParam(u,key) ?? '';
  if (p('client_id') !== config.clientId || p('redirect_uri') !== redirectUri(LOGIN_PATH) || p('response_type') !== 'code' || p('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(p('code_challenge')) || !randomValue.test(p('state')) || !randomValue.test(p('nonce')) || !p('scope').split(' ').includes('openid')) throw new Error('Invalid authorization parameters');
  return {url:u.href,state:p('state')};
}
export type LoginResult = {code:string;state:string;iss:string};
export function parseCallback(raw: string, path: string, state: string, issuer?: string, port = CALLBACK_PORT): LoginResult | {state:string} | null {
  try {
    if (!raw.startsWith('/') || raw.startsWith('//') || raw.length > 8192) return null;
    const u = new URL(raw,redirectUri('/',port));
    if (u.origin !== new URL(redirectUri('/',port)).origin || u.pathname !== path || singleParam(u,'state') !== state) return null;
    if (u.searchParams.has('error')) throw new Error('Identity provider declined the request');
    if (issuer) { const code = singleParam(u,'code'), iss = singleParam(u,'iss'); if (!code || code.length > 4096 || /[\x00-\x20\x7f]/.test(code) || iss !== issuer) return null; return {code,state,iss}; }
    return {state};
  } catch (err) { if (err instanceof Error && err.message === 'Identity provider declined the request') throw err; return null; }
}
