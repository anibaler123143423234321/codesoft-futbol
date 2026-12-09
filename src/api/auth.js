// Sesión del usuario (ver server/auth.mjs). La cookie es HttpOnly: el navegador la envía sola.

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

/** Usuario con sesión iniciada, o null si no hay sesión. Lanza un error si el servidor no responde. */
export async function getSession() {
  const res = await fetch('/api/auth/me', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`auth/me ${res.status}`);
  const data = await res.json().catch(() => ({}));
  return data.user || null;
}

/**
 * Inicia sesión. Si falla lanza un Error con `code`:
 * 'invalid' (datos incorrectos), 'locked' (demasiados intentos, con `retryAfter` en segundos),
 * 'not-configured' (falta configurar el servidor) o 'network'.
 */
export async function login(email, password) {
  let res;
  try {
    res = await fetch('/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: JSON_HEADERS,
      body: JSON.stringify({ email, password }),
    });
  } catch {
    throw Object.assign(new Error('network'), { code: 'network' });
  }
  const data = await res.json().catch(() => ({}));
  if (res.ok && data.user) return data.user;
  const code = data.error === 'locked' ? 'locked'
    : data.error === 'not-configured' ? 'not-configured'
      : res.status === 401 ? 'invalid'
        : 'network';
  throw Object.assign(new Error(code), { code, retryAfter: data.retryAfter });
}

export async function logout() {
  try {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin', headers: JSON_HEADERS });
  } catch {
    // Aunque falle la red, la app vuelve a la pantalla de ingreso
  }
}

// Si una petición protegida responde 401 (la sesión venció o se quitó la cuenta), se avisa a la app
export const SESSION_EXPIRED_EVENT = 'codesoft:session-expired';
export const notifySessionExpired = () => window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
