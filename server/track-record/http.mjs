// GET /api/track-record: el resumen del historial para la página. Exige sesión, como la IA.
// Lo usan la función de Netlify y el servidor de desarrollo de Vite.

import { requireSession } from '../auth.mjs';
import { emptySummary } from './job.mjs';

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', ...headers },
});

export async function handleTrackRecordRequest(request, env, store) {
  if (request.method !== 'GET') return json({ error: 'Método no permitido' }, 405, { Allow: 'GET' });
  const denied = requireSession(request, env);
  if (denied) return denied;
  try {
    return json((await store.get('summary')) || emptySummary());
  } catch (e) {
    console.error('[historial] no se pudo leer el resumen:', e);
    return json({ error: 'No se pudo leer el historial' }, 500);
  }
}
