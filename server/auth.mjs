// Acceso a CodeSoft Fútbol: cuentas que crea el dueño (no hay registro público).
//
// Variables de entorno (en .env para desarrollo y en Netlify → Environment variables):
//   AUTH_SECRET  Texto aleatorio largo para firmar las sesiones (npm run auth:secret).
//   AUTH_USERS   Cuentas permitidas: "correo:hash,otro@correo.com:hash" (npm run auth:user).
//
// La sesión es una cookie HttpOnly firmada con HMAC: el navegador no puede leerla ni falsificarla,
// y si se quita una cuenta de AUTH_USERS su sesión deja de valer en la siguiente petición.
// Lo usan la función de Netlify (netlify/functions/auth.mjs) y el servidor de desarrollo (vite.config.js).

import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'cs_session';
const SESSION_DAYS = 30;
const SCRYPT = { N: 16384, r: 8, p: 1 };
const KEY_LEN = 32;

// Intentos fallidos: tras 5 en 10 minutos, esa IP espera 10 minutos (mejor esfuerzo, en memoria)
const MAX_FAILS = 5;
const FAIL_WINDOW_MS = 10 * 60 * 1000;
const failures = new Map();

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const fromB64u = (s) => Buffer.from(String(s), 'base64url');

/** Contraseña → "s1.<sal>.<hash>". Sin "$" para que no lo altere la expansión de variables de .env. */
export function hashPassword(password) {
  const salt = randomBytes(16);
  return `s1.${b64u(salt)}.${b64u(scryptSync(String(password), salt, KEY_LEN, SCRYPT))}`;
}

// Hash de relleno: con un correo inexistente se calcula igual, así la demora no delata qué correos existen
const DUMMY_HASH = hashPassword(randomBytes(12).toString('hex'));

export function verifyPassword(password, stored) {
  const [version, salt, hash] = String(stored || '').split('.');
  if (version !== 's1' || !salt || !hash) return false;
  const expected = fromB64u(hash);
  if (expected.length !== KEY_LEN) return false;
  const actual = scryptSync(String(password), fromB64u(salt), KEY_LEN, SCRYPT);
  return timingSafeEqual(actual, expected);
}

/** "correo:hash,otro:hash" (también admite saltos de línea o ";") → Map(correo en minúsculas → hash) */
export function parseUsers(raw = '') {
  const users = new Map();
  String(raw)
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .forEach((entry) => {
      const i = entry.lastIndexOf(':');
      if (i > 0) users.set(entry.slice(0, i).trim().toLowerCase(), entry.slice(i + 1).trim());
    });
  return users;
}

function getConfig(env) {
  const secret = env.AUTH_SECRET || '';
  return {
    secret,
    configured: secret.length >= 32,
    users: parseUsers(env.AUTH_USERS),
  };
}

const sign = (data, secret) => b64u(createHmac('sha256', secret).update(data).digest());

export function signSession(email, secret, days = SESSION_DAYS) {
  const payload = b64u(JSON.stringify({ e: email, x: Math.floor(Date.now() / 1000) + days * 86400 }));
  return `${payload}.${sign(payload, secret)}`;
}

function parseCookies(header = '') {
  const out = {};
  String(header).split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

/** Devuelve { email } si la cookie es válida, no venció y la cuenta sigue existiendo; si no, null. */
export function readSession(cookieHeader, env) {
  const { secret, configured, users } = getConfig(env);
  if (!configured) return null;
  const token = parseCookies(cookieHeader)[SESSION_COOKIE];
  if (!token) return null;
  const [payload, mac] = token.split('.');
  if (!payload || !mac) return null;
  const expected = fromB64u(sign(payload, secret));
  const given = fromB64u(mac);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const { e, x } = JSON.parse(fromB64u(payload).toString('utf8'));
    if (!e || !x || x * 1000 < Date.now() || !users.has(e)) return null;
    return { email: e };
  } catch {
    return null;
  }
}

const isHttps = (request) => {
  const proto = request.headers.get('x-forwarded-proto');
  return proto ? proto.split(',')[0].trim() === 'https' : new URL(request.url).protocol === 'https:';
};

function cookieHeader(value, request, maxAge) {
  return [
    `${SESSION_COOKIE}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
    isHttps(request) ? 'Secure' : null,
  ].filter(Boolean).join('; ');
}

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function tooManyFailures(ip) {
  const f = failures.get(ip);
  if (!f) return 0;
  if (Date.now() - f.first > FAIL_WINDOW_MS) { failures.delete(ip); return 0; }
  return f.count >= MAX_FAILS ? Math.ceil((f.first + FAIL_WINDOW_MS - Date.now()) / 1000) : 0;
}
function noteFailure(ip) {
  const f = failures.get(ip);
  if (!f || Date.now() - f.first > FAIL_WINDOW_MS) failures.set(ip, { first: Date.now(), count: 1 });
  else f.count += 1;
}

/**
 * Atiende /api/auth/login (POST), /api/auth/logout (POST) y /api/auth/me (GET).
 * Recibe y devuelve objetos Request/Response estándar.
 */
export async function handleAuthRequest(request, env, ip = 'local') {
  const { pathname } = new URL(request.url);
  const route = pathname.replace(/\/+$/, '').split('/').pop();
  const cfg = getConfig(env);

  if (route === 'me' && request.method === 'GET') {
    const session = readSession(request.headers.get('cookie'), env);
    return session ? json({ user: session }) : json({ user: null, configured: cfg.configured }, 401);
  }

  if (route === 'logout' && request.method === 'POST') {
    return json({ ok: true }, 200, { 'Set-Cookie': cookieHeader('', request, 0) });
  }

  if (route === 'login' && request.method === 'POST') {
    if (!cfg.configured) return json({ error: 'not-configured' }, 503);
    // Solo JSON: un formulario de otro sitio no puede enviar este tipo sin permiso del navegador
    if (!(request.headers.get('content-type') || '').includes('application/json')) {
      return json({ error: 'bad-request' }, 415);
    }
    const retryAfter = tooManyFailures(ip);
    if (retryAfter) return json({ error: 'locked', retryAfter }, 429, { 'Retry-After': String(retryAfter) });

    let body = {};
    try { body = await request.json(); } catch { /* cuerpo vacío o inválido */ }
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const stored = cfg.users.get(email);
    const ok = verifyPassword(password, stored || DUMMY_HASH) && Boolean(stored);

    if (!ok) {
      noteFailure(ip);
      await wait(400); // frena los intentos automáticos
      return json({ error: 'invalid' }, 401);
    }
    failures.delete(ip);
    return json(
      { user: { email } },
      200,
      { 'Set-Cookie': cookieHeader(signSession(email, cfg.secret), request, SESSION_DAYS * 86400) },
    );
  }

  return json({ error: 'not-found' }, 404);
}

/** Para proteger otras funciones: null si hay sesión válida; si no, una respuesta 401. */
export function requireSession(request, env) {
  if (readSession(request.headers.get('cookie'), env)) return null;
  return json({ error: 'unauthorized' }, 401);
}
