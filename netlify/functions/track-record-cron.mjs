// Cada 30 minutos: guarda los pronósticos de los partidos que están por empezar y califica los terminados.
// Las funciones programadas no tienen URL pública: solo las ejecuta Netlify en el sitio publicado.
import { getStore } from '@netlify/blobs';
import { runTrackRecordJob } from '../../server/track-record/job.mjs';
import { blobStore } from '../../server/track-record/stores.mjs';

export default async () => {
  const store = blobStore(getStore({ name: 'track-record', consistency: 'strong' }));
  const report = await runTrackRecordJob(store, { budgetMs: 15000, log: console.log });
  console.log('[historial]', JSON.stringify(report));
};

export const config = { schedule: '*/30 * * * *' };
