import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PlayIcon } from './SportIcon';
import { playIconKind } from '../utils/playIconKind';

// Qué se puede mostrar en la cronología. Por defecto, goles y tarjetas: lo que cambia el partido.
const TL_CATS = [
  { key: 'goal', label: 'Goles' },
  { key: 'card', label: 'Tarjetas' },
  { key: 'sub', label: 'Cambios' },
  { key: 'shot', label: 'Tiros' },
  { key: 'corner', label: 'Córners' },
  { key: 'foul', label: 'Faltas' },
  { key: 'offside', label: 'Fuera de juego' },
];
const DEFAULT_SHOWN = ['goal', 'card'];

const MARK_W = 46; // ancho aproximado de una marca (ícono + minuto), en px
const LEVEL_H = 26; // separación vertical entre marcas apiladas, en px
const MAX_LEVELS = 3;
const TICKS = [0, 15, 30, 45, 60, 75, 90];

/** Ancho de un elemento, actualizado al cambiar de tamaño. */
function useWidth(ref) {
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    setW(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

/**
 * Apila las marcas que quedarían encimadas (por ejemplo, dos cambios en el mismo minuto):
 * cada marca toma el primer nivel libre; si no hay, se queda en el último.
 */
function stack(plays, totalSeconds, widthPx) {
  const gapPct = widthPx > 0 ? ((MARK_W + 4) / widthPx) * 100 : 4;
  const lastX = Array(MAX_LEVELS).fill(-Infinity);
  return plays.map((p) => {
    const x = Math.min(100, (p.seconds / totalSeconds) * 100);
    let level = lastX.findIndex((lx) => x - lx >= gapPct);
    if (level < 0) level = MAX_LEVELS - 1;
    lastX[level] = x;
    return { p, x, level };
  });
}

/**
 * Cronología del partido: un eje de 0' a 90' con el entretiempo marcado; las jugadas del
 * local arriba y las del visitante abajo, cada una con su ícono y su minuto.
 */
export default function MatchTimeline({
  plays = [],
  selected,
  onSelect,
  homeName,
  awayName,
  homeColor,
  awayColor,
  totalSeconds,
  liveSeconds = null,
  typeLabel,
}) {
  const [shown, setShown] = useState(() => new Set(DEFAULT_SHOWN));
  const trackRef = useRef(null);
  const width = useWidth(trackRef);

  const counts = useMemo(() => {
    const c = {};
    plays.forEach((p) => { if (p.team) c[p.category] = (c[p.category] || 0) + 1; });
    return c;
  }, [plays]);

  const lanes = useMemo(() => {
    const pick = (side) => plays.filter((p) => p.team === side && shown.has(p.category));
    return {
      home: stack(pick('home'), totalSeconds, width),
      away: stack(pick('away'), totalSeconds, width),
    };
  }, [plays, shown, totalSeconds, width]);

  const laneHeight = (marks) => (Math.max(0, ...marks.map((m) => m.level)) + 1) * LEVEL_H + 8;
  const pct = (s) => `${Math.min(100, (s / totalSeconds) * 100)}%`;

  const toggle = (key) => setShown((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const describe = (p) => {
    const team = p.team === 'away' ? awayName : homeName;
    return [p.minute, `${typeLabel(p)} · ${team}`, p.player].filter(Boolean).join(' · ');
  };

  const renderMark = ({ p, x, level }, side) => {
    const color = side === 'away' ? awayColor : homeColor;
    const active = selected?.id === p.id;
    return (
      <button
        key={p.id}
        type="button"
        className={`mt-mark ${side}${active ? ' active' : ''}`}
        style={{ left: `${x}%`, [side === 'home' ? 'bottom' : 'top']: `${level * LEVEL_H}px`, '--team': color }}
        onClick={() => onSelect(p)}
        aria-label={describe(p)}
        aria-pressed={active}
        title={describe(p)}
      >
        <span className="mt-stalk" style={{ height: `${level * LEVEL_H + 4}px` }} aria-hidden="true" />
        <PlayIcon kind={playIconKind(p.category, p.typeText)} size={13} />
        <span className="mt-min">{p.minute}</span>
      </button>
    );
  };

  const nothing = lanes.home.length === 0 && lanes.away.length === 0;

  return (
    <div className="tw-panel mt">
      <div className="mt-head">
        <span className="mt-title">Cronología</span>
        <div className="mt-filters" role="group" aria-label="Qué mostrar en la cronología">
          {TL_CATS.map((c) => {
            const on = shown.has(c.key);
            return (
              <button
                key={c.key}
                type="button"
                className={`mt-chip${on ? ' on' : ''}`}
                aria-pressed={on}
                onClick={() => toggle(c.key)}
              >
                <PlayIcon kind={playIconKind(c.key)} size={12} />
                {c.label}
                {counts[c.key] > 0 && <small>{counts[c.key]}</small>}
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-grid">
        <div className="mt-team home"><i style={{ background: homeColor }} /><span>{homeName}</span></div>
        <div className="mt-lane home" style={{ height: laneHeight(lanes.home) }}>
          {lanes.home.map((m) => renderMark(m, 'home'))}
        </div>

        <div className="mt-axis-label" aria-hidden="true" />
        <div className="mt-axis" ref={trackRef}>
          <span className="mt-half" style={{ left: pct(45 * 60) }} aria-hidden="true" />
          {TICKS.map((t) => (
            <em key={t} style={{ left: pct(t * 60) }}>{`${t}'`}</em>
          ))}
          {liveSeconds != null && (
            <span className="mt-now" style={{ left: pct(liveSeconds) }} title="Minuto actual" aria-hidden="true" />
          )}
        </div>

        <div className="mt-team away"><i style={{ background: awayColor }} /><span>{awayName}</span></div>
        <div className="mt-lane away" style={{ height: laneHeight(lanes.away) }}>
          {lanes.away.map((m) => renderMark(m, 'away'))}
        </div>
      </div>

      {nothing && (
        <p className="mt-empty">
          {plays.length === 0 ? 'Todavía no hay jugadas registradas.' : 'No hay jugadas de este tipo. Activa otros tipos arriba.'}
        </p>
      )}

      {selected ? (
        <div className="tw-tl-detail" aria-live="polite">
          <span className="tw-tl-min">{selected.minute}</span>
          <span className="tw-tl-team" style={{ '--team': selected.team === 'away' ? awayColor : homeColor }}>
            {selected.team === 'away' ? awayName : selected.team === 'home' ? homeName : 'Sin equipo'}
          </span>
          <b>{typeLabel(selected)}</b>
          {selected.player && <span>{selected.player}{selected.player2 ? ` → ${selected.player2}` : ''}</span>}
          {/* El resumen "Gol de X (Equipo) · 7'" repite lo de arriba: solo se muestra el relato con más detalle */}
          {selected.text && !/ · \d+'(\+\d+')?$/.test(selected.text) && <p>{selected.text}</p>}
        </div>
      ) : (
        !nothing && <p className="tw-tl-hint">Toca un ícono para ver el detalle de la jugada.</p>
      )}
    </div>
  );
}
