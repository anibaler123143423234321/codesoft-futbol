import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import PitchTurf from './PitchTurf';
import PlayerAvatar from './PlayerAvatar';
import usePlayerPhoto from '../hooks/usePlayerPhoto';
import { isCutout, sizedPhoto } from '../api/playerPhotos';
import '../lineup.css';

const PITCH_W = 105;
const PITCH_H = 68;

// Por debajo de este ancho (px) la cancha se dibuja vertical: en horizontal no entran 22 nombres
const VERTICAL_BELOW_PX = 520;

// Medidas en unidades de la cancha para cada orientación
const LAYOUT = {
  h: { r: 2.9, fs: 2.6, depthFrom: 4, depthTo: 41, pad: 2 },
  // En vertical sobra margen en los fondos para que el nombre del arquero entre debajo de él
  v: { r: 2.5, fs: 2.3, depthFrom: 2.5, depthTo: 46, pad: 3.5 },
};

// Profundidad aproximada según la posición que entrega ESPN (G, RB, CD-L, CM, AM-R, F...)
function depthOf(pos = '') {
  const p = pos.toUpperCase();
  if (p === 'G' || p === 'GK') return 0;
  if (/WB/.test(p)) return 1.5;
  if (/^(CD|CB|RB|LB|D|SW)/.test(p)) return 1;
  if (/^(DM|CDM)/.test(p)) return 2;
  if (/^(AM|CAM)/.test(p)) return 4;
  if (/^(F|CF|ST|LF|RF|LW|RW|S)/.test(p)) return 5;
  return 3; // CM, LM, RM, M
}

// Lateralidad: negativo = derecha del equipo, positivo = izquierda
function sideOf(pos = '') {
  const p = pos.toUpperCase();
  if (/(^R|-R$)/.test(p)) return -1;
  if (/(^L|-L$)/.test(p)) return 1;
  return 0;
}

/** Agrupa los titulares en líneas según la formación ("4-2-3-1" → [1,4,2,3,1]). */
function buildLines(starters, formation) {
  const sorted = [...starters].sort(
    (a, b) => depthOf(a.position) - depthOf(b.position) || a.formationPlace - b.formationPlace,
  );
  const counts = formation ? [1, ...formation.split('-').map(Number).filter(Boolean)] : null;
  const total = counts?.reduce((a, b) => a + b, 0);
  let lines;
  if (counts && total === sorted.length) {
    let i = 0;
    lines = counts.map((n) => {
      const line = sorted.slice(i, i + n);
      i += n;
      return line;
    });
  } else {
    // Sin formación fiable: agrupar por profundidad
    const byDepth = new Map();
    sorted.forEach((p) => {
      const d = depthOf(p.position);
      byDepth.set(d, [...(byDepth.get(d) || []), p]);
    });
    lines = [...byDepth.values()];
  }
  // Dentro de cada línea: de la derecha a la izquierda del equipo
  return lines.map((line) => [...line].sort((a, b) => sideOf(a.position) - sideOf(b.position)));
}

/** Posición en la cancha (x a lo largo, 0 = arco local; y a lo ancho). */
function place(lines, side, { depthFrom, depthTo }) {
  const rows = lines.length;
  return lines.flatMap((row, r) => {
    const depth = rows > 1 ? depthFrom + (r / (rows - 1)) * (depthTo - depthFrom) : depthFrom;
    const x = side === 'home' ? depth : PITCH_W - depth;
    return row.map((p, i) => {
      const t = (PITCH_H * (i + 1)) / (row.length + 1);
      // El local ataca hacia la derecha: su lado derecho queda abajo
      const y = side === 'home' ? PITCH_H - t : t;
      return { ...p, x, y };
    });
  });
}

/**
 * Coordenadas en pantalla. En vertical la cancha gira 90°: el local queda arriba atacando
 * hacia abajo y el visitante abajo atacando hacia arriba (mismo giro que el césped).
 */
const toScreen = (p, orient) => (orient === 'v' ? { sx: PITCH_H - p.y, sy: p.x } : { sx: p.x, sy: p.y });

// ---- Medición de texto (para saber cuánto ocupa cada nombre) ----
let measureCtx;
function textWidth(text, fs) {
  if (typeof document !== 'undefined') {
    measureCtx ||= document.createElement('canvas').getContext('2d');
    if (measureCtx) {
      const family = getComputedStyle(document.body).getPropertyValue('--font-main') || 'Inter, sans-serif';
      measureCtx.font = `500 100px ${family}`;
      return (measureCtx.measureText(text).width / 100) * fs;
    }
  }
  return text.length * fs * 0.56;
}

/** Versiones del nombre, de la más completa a la más corta. */
function labelVariants(p) {
  const full = (p.shortName || p.name || '').trim();
  const words = (p.name || full).trim().split(/\s+/);
  const surname = words.length > 1 ? words[words.length - 1] : full;
  const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  const out = [cut(full, 12), cut(surname, 12), cut(surname, 8)];
  return [...new Set(out.filter(Boolean))];
}

const overlap = (a, b) =>
  Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)) * Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));

/**
 * Elige para cada jugador dónde va su nombre (abajo o arriba del círculo), cuánto correrlo
 * para que no se salga de la cancha y si hace falta acortarlo, evitando que se pise con
 * otros nombres o con otros jugadores. Es un acomodo voraz: rápido y suficiente para 22 jugadores.
 */
function layoutLabels(players, { r, fs }, bounds) {
  const off = r + 0.5 + fs / 2; // distancia del centro del jugador al centro del nombre
  const circles = players.map((p) => ({ x1: p.sx - r, x2: p.sx + r, y1: p.sy - r, y2: p.sy + r }));
  const placed = [];

  players.forEach((p, idx) => {
    let best = null;
    labelVariants(p).forEach((text, vi) => {
      const w = textWidth(text, fs) + 0.6;
      // Correr el nombre hacia adentro si se sale por los costados
      const cx = Math.min(Math.max(p.sx, bounds.x1 + w / 2), bounds.x2 - w / 2);
      [1, -1].forEach((dir) => {
        const cy = p.sy + dir * off;
        const box = { x1: cx - w / 2, x2: cx + w / 2, y1: cy - fs / 2, y2: cy + fs / 2 };
        let cost = 0;
        placed.forEach((b) => { cost += overlap(box, b) * 3; });
        circles.forEach((c, ci) => { if (ci !== idx) cost += overlap(box, c) * 2; });
        if (box.y1 < bounds.y1 || box.y2 > bounds.y2) cost += 50;
        // A igual costo: nombre completo y debajo del círculo
        const score = cost + vi * 0.4 + (dir === -1 ? 0.1 : 0);
        if (!best || score < best.score) best = { score, text, box, dy: dir * off, dx: cx - p.sx };
      });
    });
    placed.push(best.box);
    // `dy` del <text> es la línea base: se baja un poco respecto del centro de la caja
    p.label = { text: best.text, dx: best.dx, dy: best.dy + fs * 0.36 };
  });
  return players;
}

/** true cuando la imagen ya cargó (así no aparece un recuadro roto dentro del SVG). */
function useImageReady(src) {
  const [state, setState] = useState({ src: null, ok: false });
  useEffect(() => {
    if (!src) return undefined;
    let alive = true;
    const img = new Image();
    img.onload = () => { if (alive) setState({ src, ok: true }); };
    img.onerror = () => { if (alive) setState({ src, ok: false }); };
    img.src = src;
    return () => { alive = false; };
  }, [src]);
  return state.src === src && state.ok;
}

/** Ancho del contenedor, para elegir la orientación de la cancha. */
function useWidth(ref) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    setWidth(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

/** Jugador en la cancha: su foto dentro del círculo y el dorsal en una insignia; sin foto, el dorsal. */
function PitchPlayer({ p, r, fs, clipId }) {
  const url = usePlayerPhoto(p.name, p.teamName, p.headshot, 2);
  const href = url ? sizedPhoto(url, 200) : null;
  const ok = useImageReady(href);
  const k = r / 2.9; // las medidas de la foto y la insignia están pensadas para un radio de 2,9
  // Los recortes de TheSportsDB son de medio cuerpo: se amplían 1,7× hacia la cara
  const box = ok && isCutout(url) ? { x: -4.93 * k, y: -3.23 * k, s: 9.86 * k } : { x: -r, y: -r, s: r * 2 };

  return (
    <g className={`lp-player${ok ? ' has-photo' : ''}`} transform={`translate(${p.sx} ${p.sy})`}>
      <title>{`${p.name} · ${p.jersey ?? ''}${p.subbedOut ? ' (salió)' : ''}`}</title>
      <circle r={r} fill={p.fill} className={p.subbedOut ? 'out' : ''} />
      {ok ? (
        <>
          <image
            href={href}
            x={box.x}
            y={box.y}
            width={box.s}
            height={box.s}
            preserveAspectRatio="xMidYMin slice"
            clipPath={`url(#${clipId})`}
            className={p.subbedOut ? 'out' : ''}
          />
          <circle r={r} className="lp-ring" style={{ stroke: p.fill }} />
          <g className="lp-badge" transform={`translate(${2.3 * k} ${2.2 * k}) scale(${k})`}>
            <circle r="1.3" fill={p.fill} />
            <text dy="0.46">{p.jersey}</text>
          </g>
        </>
      ) : (
        <text className="lp-num" dy={0.95 * k} style={{ fontSize: `${2.7 * k}px` }}>{p.jersey}</text>
      )}
      <text className="lp-pname" x={p.label.dx} dy={p.label.dy} style={{ fontSize: `${fs}px` }}>{p.label.text}</text>
      {p.subbedOut && <text className="lp-out-mark" x={-3.4 * k} y={-2 * k}>▼</text>}
    </g>
  );
}

function Bench({ roster, color }) {
  const subs = roster?.substitutes || [];
  const outs = (roster?.starters || []).filter((p) => p.subbedOut);
  return (
    <div className="lp-bench">
      <div className="lp-bench-head">
        <i style={{ background: color }} />
        {roster?.teamName}
        <small>Suplentes · {subs.length}</small>
      </div>
      {subs.length === 0 ? (
        <p className="lp-muted">Sin suplentes confirmados.</p>
      ) : (
        <ul>
          {subs.map((p) => (
            <li key={`${p.jersey}-${p.name}`} className={p.subbedIn ? 'in' : ''}>
              <span className="lp-jersey">{p.jersey}</span>
              <PlayerAvatar name={p.name} team={roster?.teamName} headshot={p.headshot} size={24} priority={1} color={color} />
              <span className="lp-name">{p.name}</span>
              {p.subbedIn && <span className="lp-tag in">Entró</span>}
            </li>
          ))}
        </ul>
      )}
      {outs.length > 0 && (
        <p className="lp-outs">
          Salieron: {outs.map((p) => p.shortName || p.name).join(', ')}
        </p>
      )}
    </div>
  );
}

export default function LineupPitch({ rosters = [], homeName, awayName, homeColor, awayColor }) {
  const clipId = `lp-clip-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const wrapRef = useRef(null);
  const width = useWidth(wrapRef);
  const orient = width > 0 && width < VERTICAL_BELOW_PX ? 'v' : 'h';
  const dims = LAYOUT[orient];

  const home = rosters.find((r) => r.homeAway === 'home') || rosters[0];
  const away = rosters.find((r) => r.homeAway === 'away') || rosters[1];
  const hasLineups = home?.starters?.length && away?.starters?.length;

  if (!hasLineups) {
    return (
      <div className="lp-wrap" ref={wrapRef}>
        <div className="lp-empty">Las alineaciones aparecen cuando se confirman, normalmente una hora antes del partido.</div>
      </div>
    );
  }

  const viewW = orient === 'v' ? PITCH_H : PITCH_W;
  const viewH = orient === 'v' ? PITCH_W : PITCH_H;
  const { pad } = dims;
  const bounds = { x1: -pad, x2: viewW + pad, y1: -pad, y2: viewH + pad };

  const players = layoutLabels([
    ...place(buildLines(home.starters, home.formation), 'home', dims)
      .map((p) => ({ ...p, fill: homeColor, side: 'home', teamName: home.teamName })),
    ...place(buildLines(away.starters, away.formation), 'away', dims)
      .map((p) => ({ ...p, fill: awayColor, side: 'away', teamName: away.teamName })),
  ].map((p) => ({ ...p, ...toScreen(p, orient) })), dims, bounds);

  return (
    <div className={`lp-wrap lp-${orient}`} ref={wrapRef}>
      <div className="lp-head">
        <span><i style={{ background: homeColor }} />{homeName || home.teamName} <b>{home.formation}</b></span>
        <span><b>{away.formation}</b> {awayName || away.teamName}<i style={{ background: awayColor }} /></span>
      </div>
      <svg
        className="lp-pitch"
        viewBox={`${-pad} ${-pad} ${viewW + pad * 2} ${viewH + pad * 2}`}
        role="img"
        aria-label={`Alineaciones: ${home.teamName} ${home.formation || ''} contra ${away.teamName} ${away.formation || ''}`}
      >
        {orient === 'v' ? (
          // El césped se dibuja en horizontal: se gira para la vista vertical
          <g transform={`translate(${PITCH_H} 0) rotate(90)`}>
            <PitchTurf w={PITCH_W} h={PITCH_H} pad={pad} />
          </g>
        ) : (
          <PitchTurf w={PITCH_W} h={PITCH_H} pad={pad} />
        )}
        <defs>
          <clipPath id={clipId}><circle r={dims.r} /></clipPath>
        </defs>
        {players.map((p) => (
          <PitchPlayer key={`${p.side}-${p.jersey}-${p.name}`} p={p} r={dims.r} fs={dims.fs} clipId={clipId} />
        ))}
      </svg>
      <div className="lp-benches">
        <Bench roster={home} color={homeColor} />
        <Bench roster={away} color={awayColor} />
      </div>
    </div>
  );
}
