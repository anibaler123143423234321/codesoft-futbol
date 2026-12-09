// Crea cuentas para CodeSoft Fútbol (no hay registro público: las cuentas las da el dueño).
//
//   npm run auth:user -- correo@ejemplo.com "contraseña segura"
//       Imprime la línea para AUTH_USERS. Si ya hay cuentas, sepáralas con comas:
//       AUTH_USERS=uno@correo.com:s1....,dos@correo.com:s1....
//
//   npm run auth:secret
//       Imprime un AUTH_SECRET aleatorio (se configura una sola vez).
//
// Pega los valores en .env (para desarrollo) y en Netlify → Site settings → Environment variables.
// Para quitarle el acceso a alguien, borra su entrada de AUTH_USERS: su sesión deja de valer al instante.

import { randomBytes } from 'node:crypto';
import { hashPassword } from '../server/auth.mjs';

const args = process.argv.slice(2);

if (args[0] === '--secret') {
  console.log(`AUTH_SECRET=${randomBytes(48).toString('base64url')}`);
  process.exit(0);
}

const [email, password] = args;
if (!email || !password) {
  console.error('Uso: npm run auth:user -- correo@ejemplo.com "contraseña"');
  process.exit(1);
}
if (!/^[^\s@:,;]+@[^\s@:,;]+\.[^\s@:,;]+$/.test(email)) {
  console.error('El correo no parece válido (tampoco puede tener ":", "," ni ";").');
  process.exit(1);
}
if (password.length < 8) {
  console.error('Usa una contraseña de al menos 8 caracteres.');
  process.exit(1);
}

console.log(`${email.trim().toLowerCase()}:${hashPassword(password)}`);
