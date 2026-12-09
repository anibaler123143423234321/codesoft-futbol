// Tras publicar una versión nueva en Netlify, los archivos con hash de la versión anterior
// dejan de existir: quien tenía la página abierta falla al cargar una vista bajo demanda.
// Se recarga la página una vez para traer la versión actual (sin entrar en un bucle).

const KEY = 'codesoft.chunkReloadAt';
const WINDOW_MS = 60_000;

const CHUNK_ERROR = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|ChunkLoadError|Unable to preload CSS/i;

export const isChunkLoadError = (error) => CHUNK_ERROR.test(String(error?.message || error || ''));

/** Recarga la página si no se recargó por este motivo en el último minuto. Devuelve true si recarga. */
export function reloadOnceForNewVersion() {
  try {
    const last = Number(sessionStorage.getItem(KEY) || 0);
    if (Date.now() - last < WINDOW_MS) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    // Sin almacenamiento no hay forma de evitar el bucle: no se recarga sola
    return false;
  }
  window.location.reload();
  return true;
}

/** Escucha los fallos de precarga que informa Vite (vite:preloadError). */
export function installChunkReloadHandler() {
  window.addEventListener('vite:preloadError', (event) => {
    if (reloadOnceForNewVersion()) event.preventDefault();
  });
}
