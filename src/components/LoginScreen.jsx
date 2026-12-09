import React, { useEffect, useId, useRef, useState } from 'react';
import { Zap, Eye, EyeOff, LogIn, Mail, Phone, MessageCircle, AlertTriangle, Info, X, ArrowUpRight } from 'lucide-react';
import { login } from '../api/auth';
import { CONTACT, formatPhone } from '../config/contact';

const ERRORS = {
  invalid: 'Correo o contraseña incorrectos.',
  'not-configured': 'El acceso todavía no está configurado en el servidor. Escríbenos para activarlo.',
  network: 'No se pudo conectar. Revisa tu conexión e inténtalo de nuevo.',
};

function errorText(err) {
  if (err?.code === 'locked') {
    const min = Math.max(1, Math.ceil((err.retryAfter || 600) / 60));
    return `Demasiados intentos fallidos. Espera ${min} ${min === 1 ? 'minuto' : 'minutos'} y vuelve a intentarlo.`;
  }
  return ERRORS[err?.code] || ERRORS.network;
}

// Textos del panel de ayuda según para qué se abrió
const HELP = {
  access: {
    title: 'Solicita tu acceso',
    text: 'El acceso es solo con invitación. Escríbenos y te creamos una cuenta.',
    message: CONTACT.whatsappText,
    subject: CONTACT.emailSubject,
  },
  reset: {
    title: 'Recupera tu contraseña',
    text: 'Escríbenos desde el correo de tu cuenta y te enviamos una contraseña nueva.',
    message: 'Hola, olvidé mi contraseña de CodeSoft Fútbol.',
    subject: 'Olvidé mi contraseña de CodeSoft Fútbol',
  },
};

/** Pantalla de inicio de sesión. No hay registro: las cuentas se piden desde el panel de ayuda. */
export default function LoginScreen({ onLoggedIn, notice }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [help, setHelp] = useState(null); // null | 'access' | 'reset'
  const emailRef = useRef(null);
  const helpTitleRef = useRef(null);
  const accessBtnRef = useRef(null);
  const resetBtnRef = useRef(null);
  const openedFrom = useRef(null); // 'access' | 'reset': a qué enlace devolver el foco al cerrar
  const ids = { email: useId(), password: useId(), error: useId(), caps: useId(), help: useId() };

  useEffect(() => {
    emailRef.current?.focus();
    const previous = document.title;
    document.title = 'Iniciar sesión · CodeSoft Fútbol';
    return () => { document.title = previous; };
  }, []);

  // Al abrir la ayuda, el foco va a su título (lectores de pantalla y teclado)
  useEffect(() => {
    if (help) helpTitleRef.current?.focus();
  }, [help]);

  const openHelp = (kind) => {
    openedFrom.current = kind;
    setHelp(kind);
  };
  const closeHelp = () => {
    setHelp(null);
    // Devolver el foco al enlace que abrió el panel ("Solicita acceso" se vuelve a montar al cerrar)
    requestAnimationFrame(() => (openedFrom.current === 'reset' ? resetBtnRef : accessBtnRef).current?.focus());
  };

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!email.trim() || !password) {
      setError('Escribe tu correo y tu contraseña.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const user = await login(email.trim(), password);
      onLoggedIn(user);
    } catch (err) {
      setError(errorText(err));
      setPassword('');
      setBusy(false);
    }
  };

  const trackCaps = (e) => {
    if (typeof e.getModifierState === 'function') setCapsLock(e.getModifierState('CapsLock'));
  };

  const copy = help ? HELP[help] : null;
  const phone = formatPhone(CONTACT.phone);
  const whatsapp = copy
    ? `https://wa.me/${CONTACT.phoneIntl.replace(/\D/g, '')}?text=${encodeURIComponent(copy.message)}`
    : '#';
  const mailto = copy ? `mailto:${CONTACT.emails.join(',')}?subject=${encodeURIComponent(copy.subject)}` : '#';

  return (
    <main className="auth-page">
      <div className="auth-card">
        <div className="auth-brand">
          <span className="auth-logo" aria-hidden="true"><Zap size={22} /></span>
          <span>CodeSoft <b>Fútbol</b></span>
        </div>

        <h1>Inicia sesión</h1>
        <p className="auth-lead">Partidos en vivo, estadísticas y análisis con IA.</p>

        {notice && !error && (
          <p className="auth-notice" role="status"><Info size={15} aria-hidden="true" /> {notice}</p>
        )}

        <form className="auth-form" onSubmit={submit} noValidate>
          <div className="auth-field">
            <label htmlFor={ids.email}>Correo</label>
            <input
              ref={emailRef}
              id={ids.email}
              type="email"
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="tu@correo.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? ids.error : undefined}
              disabled={busy}
            />
          </div>

          <div className="auth-field">
            <div className="auth-label-row">
              <label htmlFor={ids.password}>Contraseña</label>
              <button
                ref={resetBtnRef}
                type="button"
                className="auth-link auth-link-small"
                onClick={() => openHelp('reset')}
                aria-expanded={help === 'reset'}
                aria-controls={ids.help}
              >
                ¿La olvidaste?
              </button>
            </div>
            <div className="auth-password">
              <input
                id={ids.password}
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={trackCaps}
                onKeyUp={trackCaps}
                onBlur={() => setCapsLock(false)}
                aria-invalid={Boolean(error)}
                aria-describedby={[error ? ids.error : null, capsLock ? ids.caps : null].filter(Boolean).join(' ') || undefined}
                disabled={busy}
              />
              <button
                type="button"
                className="auth-eye"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                aria-pressed={showPassword}
              >
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
            {capsLock && <p className="auth-hint" id={ids.caps}>Bloq Mayús está activado.</p>}
          </div>

          {error && (
            <p className="auth-error" id={ids.error} role="alert"><AlertTriangle size={15} aria-hidden="true" /> {error}</p>
          )}

          <button type="submit" className="auth-submit" disabled={busy} aria-busy={busy}>
            {busy ? <span className="auth-spinner" aria-hidden="true" /> : <LogIn size={17} aria-hidden="true" />}
            {busy ? 'Entrando…' : 'Entrar'}
          </button>
        </form>

        {!help ? (
          <p className="auth-alt">
            ¿No tienes cuenta?{' '}
            <button
              ref={accessBtnRef}
              type="button"
              className="auth-link"
              onClick={() => openHelp('access')}
              aria-expanded={false}
              aria-controls={ids.help}
            >
              Solicita acceso
            </button>
          </p>
        ) : (
          <section
            className="auth-help"
            id={ids.help}
            aria-labelledby={`${ids.help}-title`}
            onKeyDown={(e) => { if (e.key === 'Escape') closeHelp(); }}
          >
            <div className="auth-help-head">
              <h2 id={`${ids.help}-title`} ref={helpTitleRef} tabIndex={-1}>{copy.title}</h2>
              <button type="button" className="auth-help-close" onClick={closeHelp} aria-label="Cerrar">
                <X size={16} />
              </button>
            </div>
            <p>{copy.text}</p>

            <a className="auth-help-primary" href={whatsapp} target="_blank" rel="noreferrer">
              <MessageCircle size={18} aria-hidden="true" />
              <span>Escribir por WhatsApp</span>
              <ArrowUpRight size={16} aria-hidden="true" className="auth-help-arrow" />
            </a>
            <div className="auth-help-row">
              <a className="auth-help-secondary" href={`tel:${CONTACT.phoneIntl}`}>
                <Phone size={15} aria-hidden="true" /> Llamar
              </a>
              <a className="auth-help-secondary" href={mailto}>
                <Mail size={15} aria-hidden="true" /> Enviar correo
              </a>
            </div>
            <p className="auth-help-plain">
              {phone} · {CONTACT.emails.join(' · ')}
            </p>
          </section>
        )}
      </div>

      <p className="auth-legal">+18 · Los pronósticos son informativos, no garantías.</p>
    </main>
  );
}
