import React from 'react';
import { AlertTriangle, RotateCw } from 'lucide-react';
import { isChunkLoadError, reloadOnceForNewVersion } from '../utils/chunkReload';

/**
 * Si algo falla al dibujar una sección, muestra un aviso con "Reintentar" en lugar de
 * dejar toda la app en blanco. `resetKey` limpia el error al cambiar de vista o de partido.
 * Si el fallo es porque se publicó una versión nueva (falta un archivo de la anterior),
 * recarga la página una sola vez para traer la versión actual.
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, resetKey: props.resetKey };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  static getDerivedStateFromProps(props, state) {
    if (props.resetKey !== state.resetKey) return { error: null, resetKey: props.resetKey };
    return null;
  }

  componentDidCatch(error, info) {
    if (isChunkLoadError(error) && reloadOnceForNewVersion()) return;
    console.error(`[${this.props.name || 'App'}] Error al mostrar la sección:`, error, info?.componentStack);
  }

  retry = () => this.setState({ error: null });

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.fallback) return this.props.fallback({ error, retry: this.retry });

    const chunk = isChunkLoadError(error);
    return (
      <div className="eb-box" role="alert">
        <AlertTriangle size={26} />
        <b>{chunk ? 'Hay una versión nueva de la app' : 'No se pudo mostrar esta sección'}</b>
        <span>
          {chunk
            ? 'Recarga la página para seguir con la versión actual.'
            : 'Puede ser un dato inesperado del partido. Vuelve a intentarlo; si sigue fallando, recarga la página.'}
        </span>
        <div className="eb-actions">
          {!chunk && (
            <button type="button" className="eb-btn primary" onClick={this.retry}>
              <RotateCw size={14} /> Reintentar
            </button>
          )}
          <button type="button" className={`eb-btn${chunk ? ' primary' : ''}`} onClick={() => window.location.reload()}>
            Recargar la página
          </button>
        </div>
      </div>
    );
  }
}
