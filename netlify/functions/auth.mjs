// Inicio y cierre de sesión (ver server/auth.mjs).
import { handleAuthRequest } from '../../server/auth.mjs';

export default (req, context) => handleAuthRequest(req, process.env, context?.ip || 'desconocida');

export const config = { path: ['/api/auth/login', '/api/auth/logout', '/api/auth/me'] };
