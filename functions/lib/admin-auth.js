const ADMIN = 'epicinvites.in@gmail.com';
let cachedKeys;
let cachedIssuer;
let cachedUntil = 0;

function bytes(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid encoding');
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), character => character.charCodeAt(0));
}

function decode(value) {
  return JSON.parse(new TextDecoder().decode(bytes(value)));
}

export function issuer(env) {
  if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(env.ACCESS_TEAM_DOMAIN || '')) return null;
  return 'https://' + env.ACCESS_TEAM_DOMAIN;
}

export async function authorize(request, env, now = Date.now()) {
  const team = issuer(env);
  if (!team || !env.ACCESS_AUD || !env.ADMIN_ORIGIN) return 503;
  if (new URL(request.url).origin !== env.ADMIN_ORIGIN) return 403;
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token || token.length > 8192) return 401;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return 401;
    const [header, payload, signature] = parts;
    const { alg, kid } = decode(header);
    const claims = decode(payload);
    const seconds = Math.floor(now / 1000);
    if (alg !== 'RS256' || typeof kid !== 'string' || claims.iss !== team ||
        !Array.isArray(claims.aud) || !claims.aud.includes(env.ACCESS_AUD) ||
        !Number.isInteger(claims.exp) || claims.exp <= seconds ||
        !Number.isInteger(claims.iat) || claims.iat > seconds + 30 ||
        (claims.nbf !== undefined && (!Number.isInteger(claims.nbf) || claims.nbf > seconds))) return 401;

    if (cachedIssuer !== team || now >= cachedUntil) {
      const response = await fetch(team + '/cdn-cgi/access/certs', { signal: AbortSignal.timeout(5000) });
      if (!response.ok) return 503;
      cachedKeys = (await response.json()).keys;
      cachedIssuer = team;
      cachedUntil = now + 300000;
    }
    const jwk = cachedKeys.find(key => key.kid === kid && key.kty === 'RSA');
    if (!jwk) return 401;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, bytes(signature),
      new TextEncoder().encode(header + '.' + payload));
    if (!valid) return 401;
    return claims.email === ADMIN ? ADMIN : 403;
  } catch {
    return 401;
  }
}

export async function protect(context) {
  const result = await authorize(context.request, context.env);
  if (typeof result === 'number') {
    return new Response(result === 503 ? 'Admin authentication is not configured or unavailable.' : 'Access denied.', {
      status: result, headers: { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' },
    });
  }
  context.data.admin = result;
  if (!['GET', 'HEAD'].includes(context.request.method) &&
      (context.request.headers.get('Origin') !== context.env.ADMIN_ORIGIN ||
       context.request.headers.get('X-Epic-Admin') !== '1')) {
    return new Response('Request origin rejected.', {
      status: 403, headers: { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' },
    });
  }
  const response = await context.next();
  const secured = new Response(response.body, response);
  secured.headers.set('Cache-Control', 'private, no-store');
  for (const [name, value] of Object.entries({
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex',
  })) {
    if (!secured.headers.has(name)) secured.headers.set(name, value);
  }
  return secured;
}
