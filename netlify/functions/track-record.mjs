// GET /api/track-record: resumen del historial de pronósticos (exige sesión)
import { getStore } from '@netlify/blobs';
import { handleTrackRecordRequest } from '../../server/track-record/http.mjs';
import { blobStore } from '../../server/track-record/stores.mjs';

export default (req) => handleTrackRecordRequest(req, process.env, blobStore(getStore('track-record')));

export const config = { path: '/api/track-record' };
