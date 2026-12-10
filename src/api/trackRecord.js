// Historial de pronósticos: resumen que arma el servidor (server/track-record)
import { notifySessionExpired } from './auth';

export async function fetchTrackRecord() {
  const res = await fetch('/api/track-record', { headers: { Accept: 'application/json' } });
  if (res.status === 401) {
    notifySessionExpired();
    throw new Error('Tu sesión terminó.');
  }
  if (!res.ok) throw new Error(`El historial respondió ${res.status}`);
  return res.json();
}
