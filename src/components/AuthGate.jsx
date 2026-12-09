import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Zap } from 'lucide-react';
import { getSession, logout as apiLogout, SESSION_EXPIRED_EVENT } from '../api/auth';
import LoginScreen from './LoginScreen';
import { AuthContext } from '../hooks/useAuth';
import '../auth.css';


/**
 * La app solo se muestra con sesión iniciada. Mientras se comprueba la sesión se ve una
 * pantalla de carga; sin sesión, la pantalla de ingreso con los datos para pedir acceso.
 */
export default function AuthGate({ children }) {
  // checking → comprobando · in → con sesión · out → sin sesión
  const [state, setState] = useState({ status: 'checking', user: null, notice: null });

  useEffect(() => {
    let alive = true;
    getSession()
      .then((user) => { if (alive) setState({ status: user ? 'in' : 'out', user, notice: null }); })
      .catch(() => {
        if (alive) setState({ status: 'out', user: null, notice: 'No se pudo comprobar tu sesión. Revisa tu conexión e inicia sesión.' });
      });
    return () => { alive = false; };
  }, []);

  // Una petición protegida respondió 401: la sesión venció o se quitó la cuenta
  useEffect(() => {
    const onExpired = () => setState((s) => (s.status === 'in'
      ? { status: 'out', user: null, notice: 'Tu sesión terminó. Vuelve a iniciar sesión.' }
      : s));
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);

  const logout = useCallback(async () => {
    await apiLogout();
    setState({ status: 'out', user: null, notice: 'Cerraste sesión.' });
  }, []);

  const value = useMemo(() => ({ user: state.user, logout }), [state.user, logout]);

  if (state.status === 'checking') {
    return (
      <div className="auth-splash" role="status" aria-live="polite">
        <span className="auth-logo"><Zap size={22} /></span>
        <span className="auth-splash-text">Cargando…</span>
      </div>
    );
  }

  if (state.status === 'out') {
    return (
      <LoginScreen
        notice={state.notice}
        onLoggedIn={(user) => setState({ status: 'in', user, notice: null })}
      />
    );
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
