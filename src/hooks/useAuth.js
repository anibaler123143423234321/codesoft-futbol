import { createContext, useContext } from 'react';

/** Sesión del usuario: { user, logout }. La provee AuthGate. */
export const AuthContext = createContext(null);

export function useAuth() {
  return useContext(AuthContext);
}
