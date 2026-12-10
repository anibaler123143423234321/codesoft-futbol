import path from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { WebSocketServer } from 'ws';
import { handleAuthRequest, requireSession } from './server/auth.mjs';
import { handleTrackRecordRequest } from './server/track-record/http.mjs';
import { runTrackRecordJob } from './server/track-record/job.mjs';
import { fileStore } from './server/track-record/stores.mjs';

function chatWebSocketPlugin() {
  return {
    name: 'codesoft-chat-websocket',
    configureServer(server) {
      const wss = new WebSocketServer({ noServer: true });

      server.httpServer?.on('upgrade', (request, socket, head) => {
        if (request.url === '/ws-chat') {
          wss.handleUpgrade(request, socket, head, (ws) => {
            wss.emit('connection', ws, request);
          });
        }
      });

      wss.on('connection', (ws) => {
        console.log('⚡ [WebSocket Server] Nuevo usuario conectado al chat en vivo.');

        ws.on('message', (rawData) => {
          const str = rawData.toString();
          // Broadcast to ALL connected clients (including sender or others)
          wss.clients.forEach((client) => {
            if (client !== ws && client.readyState === 1) {
              client.send(str);
            }
          });
        });

        ws.on('close', () => {
          console.log('🔌 [WebSocket Server] Usuario desconectado.');
        });
      });
    },
  };
}

function rewriteM3u8Content(content, baseUrl, proxyEndpoint, customReferer = '') {
  const lines = content.split(/\r?\n/);
  const out = [];
  const refParam = customReferer ? `&referer=${encodeURIComponent(customReferer)}` : '';

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const line = rawLine.trim();

    if (!line) {
      out.push(rawLine);
      continue;
    }

    if (line.startsWith('#')) {
      if (line.includes('URI="')) {
        const rewrittenTag = line.replace(/URI="([^"]+)"/g, (_, uri) => {
          try {
            const absolute = new URL(uri, baseUrl).href;
            return `URI="${proxyEndpoint}?url=${encodeURIComponent(absolute)}${refParam}"`;
          } catch {
            return `URI="${uri}"`;
          }
        });
        out.push(rewrittenTag);
      } else {
        out.push(rawLine);
      }
    } else {
      try {
        const absolute = new URL(line, baseUrl).href;
        out.push(`${proxyEndpoint}?url=${encodeURIComponent(absolute)}${refParam}`);
      } catch {
        out.push(rawLine);
      }
    }
  }

  return out.join('\n');
}

function hlsProxyDevPlugin() {
  return {
    name: 'codesoft-hls-proxy-dev',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url.startsWith('/api/hls-proxy')) return next();

        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', '*');
        res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');

        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          return res.end();
        }

        try {
          const reqUrl = new URL(req.url, 'http://localhost:3000');
          const targetUrl = reqUrl.searchParams.get('url');
          if (!targetUrl) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            return res.end(JSON.stringify({ error: 'Parámetro url requerido' }));
          }

          const parsedTarget = new URL(targetUrl);
          const customReferer = reqUrl.searchParams.get('referer') || req.headers['x-proxy-referer'] || '';

          const forwardHeaders = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
            'Accept': '*/*',
            'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
          };

          // Solo enviar Referer / Origin si se solicita explícitamente.
          // Enviar parsedTarget.origin como Referer causa 403 Forbidden ("deny by referer access rule") en servidores como Byte-nginx / ebaclofen.
          if (customReferer) {
            try {
              const parsedRef = new URL(customReferer);
              forwardHeaders['Referer'] = customReferer;
              forwardHeaders['Origin'] = parsedRef.origin;
            } catch {
              forwardHeaders['Referer'] = customReferer;
            }
          }

          if (req.headers.range) {
            forwardHeaders['Range'] = req.headers.range;
          }

          let upstreamRes = await fetch(parsedTarget.toString(), {
            headers: forwardHeaders,
            redirect: 'follow',
          });

          // Si el servidor upstream devuelve 403 y se había enviado un Referer,
          // reintentar de inmediato sin Referer ni Origin. Servidores como Byte-nginx / ebaclofen
          // rechazan el referer ("deny by referer access rule") pero funcionan sin él.
          let effectiveReferer = customReferer;
          if (upstreamRes.status === 403 && forwardHeaders['Referer']) {
            const cleanHeaders = { ...forwardHeaders };
            delete cleanHeaders['Referer'];
            delete cleanHeaders['Origin'];
            const retryRes = await fetch(parsedTarget.toString(), {
              headers: cleanHeaders,
              redirect: 'follow',
            });
            if (retryRes.ok) {
              upstreamRes = retryRes;
              effectiveReferer = '';
            }
          }

          // Reenviar x-block-reason o x-exception-info si el servidor remoto lo envía
          const blockReason = upstreamRes.headers.get('x-block-reason') || upstreamRes.headers.get('x-exception-info');
          if (blockReason) {
            res.setHeader('x-block-reason', blockReason);
          }

          if (!upstreamRes.ok) {
            res.statusCode = upstreamRes.status;
            res.setHeader('Content-Type', 'application/json');
            return res.end(JSON.stringify({
              error: `El servidor de streaming remoto respondió con código ${upstreamRes.status}`,
              status: upstreamRes.status,
              blockReason: blockReason || null,
            }));
          }

          const finalBaseUrl = upstreamRes.url || targetUrl;
          const contentType = (upstreamRes.headers.get('content-type') || '').toLowerCase();
          const isM3u8ByPath = parsedTarget.pathname.toLowerCase().endsWith('.m3u8') || parsedTarget.search.toLowerCase().includes('.m3u8');
          const isM3u8ByType = contentType.includes('mpegurl') || contentType.includes('application/x-mpegurl');

          if (isM3u8ByPath || isM3u8ByType) {
            const text = await upstreamRes.text();
            if (text.startsWith('#EXTM3U')) {
              const rewritten = rewriteM3u8Content(text, finalBaseUrl, '/api/hls-proxy', effectiveReferer);
              res.statusCode = upstreamRes.status;
              res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
              res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
              return res.end(rewritten);
            }
          }

          res.statusCode = upstreamRes.status;
          if (contentType) res.setHeader('Content-Type', contentType);
          else if (parsedTarget.pathname.endsWith('.ts')) res.setHeader('Content-Type', 'video/mp2t');

          const contentLength = upstreamRes.headers.get('content-length');
          if (contentLength) res.setHeader('Content-Length', contentLength);
          const contentRange = upstreamRes.headers.get('content-range');
          if (contentRange) res.setHeader('Content-Range', contentRange);
          const acceptRanges = upstreamRes.headers.get('accept-ranges');
          if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);

          const buf = await upstreamRes.arrayBuffer();
          return res.end(Buffer.from(buf));
        } catch (err) {
          res.statusCode = 502;
          res.setHeader('Content-Type', 'application/json');
          return res.end(JSON.stringify({ error: err.message }));
        }
      });
    },
  };
}

// Inicio de sesión en desarrollo: las mismas reglas que la función de Netlify.
// Atiende /api/auth/* y exige sesión para la IA y las fotos antes de que actúe el proxy.
const AUTH_PROTECTED = ['/api/nvidia', '/api/sportsdb'];

async function sendWebResponse(res, response) {
  res.statusCode = response.status;
  response.headers.forEach((value, name) => res.setHeader(name, value));
  res.end(Buffer.from(await response.arrayBuffer()));
}

function authDevPlugin(env) {
  return {
    name: 'codesoft-auth-dev',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url || '';
        const isAuth = url.startsWith('/api/auth/');
        const isProtected = AUTH_PROTECTED.some((p) => url.startsWith(p));
        if (!isAuth && !isProtected) return next();

        const headers = new Headers();
        for (const [name, value] of Object.entries(req.headers)) {
          if (typeof value === 'string') headers.set(name, value);
        }
        const fullUrl = `http://${req.headers.host || 'localhost'}${url}`;

        if (isProtected) {
          const denied = requireSession(new Request(fullUrl, { headers }), env);
          return denied ? sendWebResponse(res, denied) : next();
        }

        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const hasBody = !['GET', 'HEAD'].includes(req.method) && chunks.length > 0;
        const request = new Request(fullUrl, { method: req.method, headers, body: hasBody ? Buffer.concat(chunks) : undefined });
        return sendWebResponse(res, await handleAuthRequest(request, env, req.socket.remoteAddress));
      });
    },
  };
}

// Historial de pronósticos en desarrollo: el mismo trabajo que la función programada de Netlify, guardado
// en .data/track-record (fuera de git). Corre al iniciar y cada 30 minutos mientras el servidor esté abierto.
const TRACK_RECORD_EVERY_MS = 30 * 60 * 1000;

function trackRecordDevPlugin(env) {
  const store = fileStore(path.resolve('.data/track-record'));
  let running = null;
  const run = (why) => {
    running ||= runTrackRecordJob(store, { budgetMs: 60000 })
      .then((r) => {
        const errors = r.errors.length ? ` · ${r.errors.length} errores` : '';
        console.log(`[historial] ${why}: ${r.saved} guardados, ${r.refreshed} actualizados, ${r.settled} calificados, ${r.voided} anulados, ${r.pending} pendientes (${r.ms} ms)${errors}`);
        return r;
      })
      .finally(() => { running = null; });
    return running;
  };
  const runQuietly = (why) => run(why).catch((e) => console.error('[historial]', e));

  return {
    name: 'codesoft-track-record-dev',
    configureServer(server) {
      const first = setTimeout(() => runQuietly('al iniciar'), 5000);
      const every = setInterval(() => runQuietly('cada 30 min'), TRACK_RECORD_EVERY_MS);
      server.httpServer?.once('close', () => {
        clearTimeout(first);
        clearInterval(every);
      });

      server.middlewares.use(async (req, res, next) => {
        const url = req.url || '';
        if (!url.startsWith('/api/track-record')) return next();
        const headers = new Headers();
        for (const [name, value] of Object.entries(req.headers)) {
          if (typeof value === 'string') headers.set(name, value);
        }
        const request = new Request(`http://${req.headers.host || 'localhost'}${url}`, { method: req.method, headers });

        // Solo en desarrollo: POST /api/track-record/run corre el trabajo ahora (en Netlify corre solo)
        if (url.startsWith('/api/track-record/run')) {
          if (req.method !== 'POST') return sendWebResponse(res, Response.json({ error: 'Usa POST' }, { status: 405 }));
          const denied = requireSession(request, env);
          if (denied) return sendWebResponse(res, denied);
          try {
            return sendWebResponse(res, Response.json(await run('manual')));
          } catch (e) {
            return sendWebResponse(res, Response.json({ error: e.message }, { status: 500 }));
          }
        }
        return sendWebResponse(res, await handleTrackRecordRequest(request, env, store));
      });
    },
  };
}

function sportsdbDevPlugin(env) {
  const CACHE = new Map();
  const inflight = new Map();
  const TTL = 24 * 60 * 60 * 1000;
  let rateLimitedUntil = 0;

  return {
    name: 'codesoft-sportsdb-dev',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/sportsdb')) return next();

        const reqUrl = new URL(req.url, 'http://localhost:3000');
        const cleanPlayer = (reqUrl.searchParams.get('p') || '').trim();
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Access-Control-Allow-Origin', '*');

        if (!cleanPlayer) {
          res.statusCode = 200;
          return res.end(JSON.stringify({ player: null }));
        }

        const cached = CACHE.get(cleanPlayer);
        if (cached && Date.now() - cached.time < TTL) {
          res.statusCode = 200;
          return res.end(JSON.stringify(cached.data));
        }

        if (Date.now() < rateLimitedUntil) {
          res.statusCode = 200;
          return res.end(JSON.stringify({ player: null, rateLimited: true }));
        }

        try {
          let job = inflight.get(cleanPlayer);
          if (!job) {
            const apiKey = env.THESPORTSDB_KEY || env.VITE_THESPORTSDB_KEY || '123';
            const targetUrl = `https://www.thesportsdb.com/api/v1/json/${apiKey}/searchplayers.php?p=${encodeURIComponent(cleanPlayer.replace(/\s+/g, '_'))}`;
            job = fetch(targetUrl, {
              headers: {
                'Accept': 'application/json',
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
              },
            })
              .then(async (upstreamRes) => {
                if (upstreamRes.status === 429) {
                  rateLimitedUntil = Date.now() + 60000;
                  return { player: null, rateLimited: true };
                }
                if (!upstreamRes.ok) return { player: null };
                const data = await upstreamRes.json();
                CACHE.set(cleanPlayer, { data, time: Date.now() });
                return data;
              })
              .finally(() => inflight.delete(cleanPlayer));
            inflight.set(cleanPlayer, job);
          }

          const payload = await job;
          res.statusCode = 200;
          return res.end(JSON.stringify(payload));
        } catch {
          res.statusCode = 200;
          return res.end(JSON.stringify({ player: null }));
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const nvidiaKey = env.NVIDIA_API_KEY || env.VITE_NVIDIA_API_KEY || '';
  // La clave de RapidAPI vive solo en .env y la agrega el proxy: nunca llega al navegador
  const rapidApiKey = env.RAPIDAPI_KEY || '';

  return {
    plugins: [authDevPlugin(env), trackRecordDevPlugin(env), sportsdbDevPlugin(env), react(), chatWebSocketPlugin(), hlsProxyDevPlugin()],
    define: {
      '__NVIDIA_MODEL__': JSON.stringify(env.NVIDIA_MODEL || ''),
      // Señal por defecto del reproductor (SIGNAL_URL en .env); el usuario puede cambiarla en la app
      '__SIGNAL_URL__': JSON.stringify(env.SIGNAL_URL || ''),
    },
    server: {
      port: 3000,
      open: false,
      proxy: {
        '/api/rapidapi-stream': {
          target: 'https://football-live-stream-api.p.rapidapi.com',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/rapidapi-stream/, ''),
          headers: {
            'X-RapidAPI-Key': rapidApiKey,
            'X-RapidAPI-Host': 'football-live-stream-api.p.rapidapi.com',
            'Accept': 'application/json',
          },
        },
        '/api/espn': {
          target: 'https://site.api.espn.com',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/espn/, ''),
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
            'Accept': 'application/json',
          },
        },
        // La clave de NVIDIA se agrega aquí, en el servidor: nunca llega al navegador
        '/api/nvidia': {
          target: 'https://integrate.api.nvidia.com',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/nvidia/, ''),
          headers: { Authorization: `Bearer ${nvidiaKey}` },
          proxyTimeout: 190000,
          timeout: 190000,
        },
      },
    },
  };
});
