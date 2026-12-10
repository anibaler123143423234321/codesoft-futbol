import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ClipboardCheck, CircleCheck, CircleX, CircleMinus, Clock, Lock, RotateCw, AlertTriangle } from 'lucide-react';
import { fetchTrackRecord } from '../api/trackRecord';
import TeamLogo from './TeamLogo';
import { WOMEN_GROUP_LABEL } from '../utils/matchOrder';
import '../trackrecord.css';

const REFRESH_MS = 5 * 60 * 1000;
// Partidos con cuotas que hacen falta para decir si el modelo es mejor o peor que la casa
const MIN_FOR_VERDICT = 30;
// Casos que hacen falta para que un punto de la calibración sea confiable (con menos se dibuja hueco)
const MIN_BIN = 10;

// Mismo formato que Picks IA: punto decimal, sin espacio antes del %, cuotas con dos decimales
const pct = (x, precise = false) => (x == null ? '—' : `${(x * 100).toFixed(precise ? 1 : 0)}%`);
const signedPct = (x) => (x == null ? '—' : `${x > 0 ? '+' : x < 0 ? '−' : ''}${(Math.abs(x) * 100).toFixed(1)}%`);
const dec3 = (x) => (x == null ? '—' : x.toFixed(3));
const fmtOdds = (x) => (x > 1 ? x.toFixed(2) : null);
const fmtKickoff = (iso) => new Date(iso).toLocaleString('es', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const fmtTime = (iso) => new Date(iso).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
const fmtDay = (iso) => new Date(iso).toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' });

function ago(iso) {
  if (!iso) return 'todavía no';
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (mins < 1) return 'hace un momento';
  if (mins < 60) return `hace ${mins} min`;
  const hours = Math.round(mins / 60);
  return hours < 24 ? `hace ${hours} h` : fmtDay(iso);
}

const outcomeOf = (res) => (res.h > res.a ? 0 : res.h === res.a ? 1 : 2);
const argmax = (p) => p.reduce((best, x, i) => (x > p[best] ? i : best), 0);

// ---------------------------------------------------------------- Cifras

function Kpi({ label, value, note, text = false }) {
  return (
    <div className="tr-kpi">
      <span className="tr-kpi-label">{label}</span>
      <b className={`tr-kpi-value ${text ? 'is-text' : ''}`}>{value}</b>
      {note && <span className="tr-kpi-note">{note}</span>}
    </div>
  );
}

function marketVerdict(vs) {
  if (!vs?.n) return { value: 'Sin datos', note: 'Todavía no hay partidos con cuotas calificados.' };
  if (vs.n < MIN_FOR_VERDICT) {
    return { value: 'Pocos datos', note: `${vs.n} de ${MIN_FOR_VERDICT} partidos con cuotas que hacen falta para comparar.` };
  }
  const diff = vs.market.brier - vs.model.brier; // positivo: el modelo se equivoca menos que la casa
  const value = Math.abs(diff) < 0.005 ? 'Igual que la casa' : diff > 0 ? 'Mejor que la casa' : 'Peor que la casa';
  return { value, note: `Brier ${dec3(vs.model.brier)} del modelo contra ${dec3(vs.market.brier)} de la casa, en ${vs.n} partidos.` };
}

// ---------------------------------------------------------------- Calibración

const VB_W = 360;
const VB_H = 300;
const M = { left: 46, right: 16, top: 16, bottom: 46 };
const PW = VB_W - M.left - M.right;
const PH = VB_H - M.top - M.bottom;
const sx = (v) => M.left + v * PW;
const sy = (v) => M.top + (1 - v) * PH;
const TICKS = [0, 0.2, 0.4, 0.6, 0.8, 1];

function CalibrationChart({ bins }) {
  const [active, setActive] = useState(null);
  const points = bins.filter((b) => b.n > 0);
  const path = points.map((b, i) => `${i ? 'L' : 'M'}${sx(b.avgP).toFixed(1)},${sy(b.freq).toFixed(1)}`).join(' ');
  const tip = active != null ? points[active] : null;

  return (
    <div className="tr-chart">
      <svg viewBox={`0 0 ${VB_W} ${VB_H}`} role="group" aria-label="Calibración: probabilidad que dio el modelo contra la frecuencia con que pasó">
        {TICKS.map((t) => (
          <g key={t} className="tr-gridline" aria-hidden="true">
            <line x1={sx(0)} x2={sx(1)} y1={sy(t)} y2={sy(t)} />
            <line x1={sx(t)} x2={sx(t)} y1={sy(0)} y2={sy(1)} />
            <text className="tr-tick" x={M.left - 8} y={sy(t)} dy="0.32em" textAnchor="end">{pct(t)}</text>
            <text className="tr-tick" x={sx(t)} y={sy(0) + 18} textAnchor="middle">{pct(t)}</text>
          </g>
        ))}
        <text className="tr-axis-title" x={sx(0.5)} y={VB_H - 6} textAnchor="middle">Probabilidad que dio el modelo</text>
        <text className="tr-axis-title" transform={`translate(12 ${sy(0.5)}) rotate(-90)`} textAnchor="middle">Veces que pasó</text>

        <line className="tr-diagonal" x1={sx(0)} y1={sy(0)} x2={sx(1)} y2={sy(1)} />

        {points.length > 1 && <path className="tr-series-line" d={path} />}
        {points.map((b, i) => (
          <g key={b.lo}>
            <circle
              className={`tr-dot ${b.n >= MIN_BIN ? '' : 'is-thin'}`}
              cx={sx(b.avgP)}
              cy={sy(b.freq)}
              r={4.5}
            />
            <circle
              className="tr-hit"
              cx={sx(b.avgP)}
              cy={sy(b.freq)}
              r={13}
              tabIndex={0}
              role="img"
              aria-label={`Tramo de ${pct(b.lo)} a ${pct(b.hi)}: el modelo dio ${pct(b.avgP)} y pasó ${pct(b.freq)} de las veces, en ${b.n} casos`}
              onMouseEnter={() => setActive(i)}
              onMouseLeave={() => setActive(null)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
            />
          </g>
        ))}
        {!points.length && (
          <text className="tr-chart-empty" x={sx(0.5)} y={sy(0.5)} textAnchor="middle">Aparece cuando haya partidos calificados</text>
        )}
      </svg>
      {tip && (() => {
        const left = (sx(tip.avgP) / VB_W) * 100;
        // Cerca de los bordes el recuadro se corre hacia adentro para no salirse en pantallas angostas
        const shift = left < 28 ? '-14%' : left > 72 ? '-86%' : '-50%';
        return (
          <div
            className="tr-tooltip"
            style={{ left: `${left}%`, top: `${(sy(tip.freq) / VB_H) * 100}%`, transform: `translate(${shift}, calc(-100% - 14px))` }}
            role="status"
          >
            <b>Pasó {pct(tip.freq)}</b>
            <span>El modelo dio {pct(tip.avgP)} · {tip.n} casos</span>
          </div>
        );
      })()}
    </div>
  );
}

// ---------------------------------------------------------------- Partidos

function ProbChips({ p, outcome }) {
  const labels = ['1', 'X', '2'];
  const fav = argmax(p);
  return (
    <div className="tr-probs">
      {p.map((x, i) => (
        <span
          key={labels[i]}
          className={`tr-prob ${outcome === i ? 'is-result' : ''} ${fav === i ? 'is-fav' : ''}`}
          title={outcome === i ? 'Resultado del partido' : fav === i ? 'Lo más probable según el modelo' : undefined}
        >
          <i>{labels[i]}</i>
          {pct(x)}
        </span>
      ))}
    </div>
  );
}

function PickChip({ pick, settled }) {
  const state = !settled ? 'open' : pick.hit === true ? 'hit' : pick.hit === false ? 'miss' : 'none';
  const Icon = state === 'hit' ? CircleCheck : state === 'miss' ? CircleX : state === 'none' ? CircleMinus : null;
  const word = { hit: 'Acierto', miss: 'Fallo', none: 'Sin calificar', open: null }[state];
  return (
    <li className={`tr-pick is-${state}`}>
      {Icon && <Icon size={14} aria-label={word} role="img" />}
      <span className="tr-pick-tier">{pick.tier}</span>
      <span className="tr-pick-label">{pick.label}</span>
      <span className="tr-pick-p">
        {pct(pick.p)}
        {fmtOdds(pick.odds) ? ` · ${fmtOdds(pick.odds)}` : ''}
      </span>
    </li>
  );
}

function MatchRow({ row }) {
  const settled = row.status === 'settled';
  const isVoid = row.status === 'void';
  const outcome = settled && row.res ? outcomeOf(row.res) : null;
  const gotIt = outcome != null && argmax(row.p) === outcome;
  const savedMins = Math.round((Date.parse(row.kickoff) - Date.parse(row.savedAt)) / 60000);

  return (
    <li className={`tr-row ${isVoid ? 'is-void' : ''}`}>
      <div className="tr-row-meta">
        <span>{fmtKickoff(row.kickoff)}</span>
        <span className="tr-row-league">{row.league}</span>
      </div>
      <div className="tr-row-match">
        <span className="tr-team">
          <TeamLogo src={row.home.logo} alt={row.home.name} size={22} isHome />
          <span>{row.home.name}</span>
        </span>
        <b className="tr-score">
          {settled && row.res ? `${row.res.h} - ${row.res.a}` : isVoid ? 'Anulado' : 'vs'}
        </b>
        <span className="tr-team is-away">
          <span>{row.away.name}</span>
          <TeamLogo src={row.away.logo} alt={row.away.name} size={22} isHome={false} />
        </span>
      </div>
      {row.res?.et && <div className="tr-row-note">Se cuentan los 90 minutos: terminó {row.res.ft.join(' - ')} con alargue.</div>}
      {isVoid && <div className="tr-row-note">{row.reason || 'No se jugó'}: no cuenta en las estadísticas.</div>}
      <div className="tr-row-line">
        <ProbChips p={row.p} outcome={outcome} />
        {settled ? (
          <span className={`tr-verdict ${gotIt ? 'is-hit' : 'is-miss'}`}>
            {gotIt ? <CircleCheck size={14} aria-hidden="true" /> : <CircleX size={14} aria-hidden="true" />}
            {gotIt ? 'Acertó el resultado' : 'Falló el resultado'}
          </span>
        ) : !isVoid && (
          <span className="tr-saved">
            <Lock size={12} aria-hidden="true" />
            Guardado {fmtTime(row.savedAt)}{savedMins > 0 ? `, ${savedMins} min antes del inicio` : ''}
          </span>
        )}
      </div>
      {row.picks?.length > 0 && !isVoid && (
        <ul className="tr-picks" aria-label="Picks destacados">
          {row.picks.map((pk) => <PickChip key={`${pk.tier}-${pk.label}`} pick={pk} settled={settled} />)}
        </ul>
      )}
    </li>
  );
}

function MatchList({ title, icon: Icon, rows, initial = 8, empty }) {
  const [all, setAll] = useState(false);
  // Partidos de mujeres aparte, después de los de hombres
  const ordered = useMemo(() => [...rows.filter((r) => !r.women), ...rows.filter((r) => r.women)], [rows]);
  const shown = all ? ordered : ordered.slice(0, initial);
  return (
    <section className="tr-panel">
      <h2 className="tr-h2"><Icon size={15} aria-hidden="true" />{title}<span className="tr-count"><span className="tr-sr">, </span>{rows.length}</span></h2>
      {rows.length ? (
        <>
          <ul className="tr-rows">
            {shown.map((r, i) => (
              <React.Fragment key={r.id}>
                {r.women && !shown[i - 1]?.women && <li className="tr-group">{WOMEN_GROUP_LABEL}</li>}
                <MatchRow row={r} />
              </React.Fragment>
            ))}
          </ul>
          {rows.length > initial && (
            <button type="button" className="tr-more" onClick={() => setAll((v) => !v)}>
              {all ? 'Ver menos' : `Ver los ${rows.length}`}
            </button>
          )}
        </>
      ) : <p className="tr-hint">{empty}</p>}
    </section>
  );
}

// ---------------------------------------------------------------- Vista

export default function TrackRecordView() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await fetchTrackRecord());
      setError(null);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);

  if (!data) {
    return (
      <div className="tr">
        <div className="tr-panel tr-state" role="status">
          {error ? (
            <>
              <AlertTriangle size={20} aria-hidden="true" />
              <b>No se pudo cargar el historial</b>
              <span>{error.message}</span>
              <button type="button" className="tr-btn" onClick={load}><RotateCw size={14} aria-hidden="true" />Reintentar</button>
            </>
          ) : (
            <>
              <div className="app-splash-bar" aria-hidden="true"><i /></div>
              <span>Cargando el historial…</span>
            </>
          )}
        </div>
      </div>
    );
  }

  const s = data.stats;
  const hasStats = s.n > 0;
  const verdict = marketVerdict(s.vsMarket);
  const older = (data.older || []).reduce((sum, o) => sum + o.n, 0);

  return (
    <div className={`tr ${loading ? 'is-refreshing' : ''}`}>
      <header className="tr-head">
        <div>
          <span className="tr-eyebrow"><ClipboardCheck size={13} aria-hidden="true" />Transparencia</span>
          <h1 className="tr-title">Historial de pronósticos</h1>
          <p className="tr-lead">
            Guardamos cada pronóstico antes de que empiece el partido y no lo cambiamos después.
            Aquí ves cuánto acierta el modelo, partido por partido.
          </p>
        </div>
        <div className="tr-head-side">
          <span className="tr-meta">
            Modelo {data.version}
            {s.since ? ` · desde el ${fmtDay(s.since)}` : ''}
            {` · actualizado ${ago(data.updatedAt)}`}
          </span>
          <button type="button" className="tr-btn" onClick={load} disabled={loading} aria-label="Actualizar el historial">
            <RotateCw size={14} className={loading ? 'tr-spin' : ''} aria-hidden="true" />Actualizar
          </button>
        </div>
      </header>

      {error && <p className="tr-error" role="alert">No se pudo actualizar: {error.message}</p>}

      {!hasStats && (
        <section className="tr-panel tr-empty">
          <Clock size={22} aria-hidden="true" />
          <b>Todavía no termina ningún partido guardado</b>
          <span>
            Cada 30 minutos se guardan los pronósticos de los partidos que empiezan en las próximas 3 horas.
            Unas 2 horas después del inicio se califican y las cifras aparecen aquí.
          </span>
        </section>
      )}

      {hasStats && (
        <>
          <div className="tr-kpis">
            <Kpi
              label="Partidos calificados"
              value={s.n}
              note={`${s.void ? `${s.void} anulados · ` : ''}${data.upcoming.length} guardados por jugarse`}
            />
            <Kpi
              label="Acierta el resultado"
              value={pct(s.x12.hitRate)}
              note="Partidos en que pasó el resultado (1, X o 2) al que el modelo dio más probabilidad."
            />
            <Kpi
              label="Desvío de calibración"
              value={s.ece == null ? '—' : `${(s.ece * 100).toFixed(1)} pts`}
              note="Diferencia media entre la probabilidad que dimos y lo que pasó. Menos es mejor."
            />
            <Kpi label="Frente a la casa" value={verdict.value} note={verdict.note} text />
          </div>

          <div className="tr-grid">
            <section className="tr-panel">
              <h2 className="tr-h2">¿Las probabilidades son reales?</h2>
              <p className="tr-hint">
                Cada punto junta los resultados a los que el modelo dio una probabilidad parecida.
                Si el modelo está bien calibrado, los puntos caen sobre la diagonal: lo que dijo 60% pasó 6 de cada 10 veces.
              </p>
              <CalibrationChart bins={s.calibration} />
              <p className="tr-legend">
                <span><i className="tr-key is-line" /> calibración perfecta</span>
                <span><i className="tr-key" /> {MIN_BIN} casos o más</span>
                <span><i className="tr-key is-thin" /> menos de {MIN_BIN}: todavía poco confiable</span>
              </p>
              <details className="tr-details">
                <summary>Ver los datos de la gráfica</summary>
                <table className="tr-table">
                  <thead><tr><th scope="col">Tramo</th><th scope="col">Casos</th><th scope="col">Dijimos</th><th scope="col">Pasó</th></tr></thead>
                  <tbody>
                    {s.calibration.filter((b) => b.n > 0).map((b) => (
                      <tr key={b.lo}>
                        <td>{pct(b.lo)}–{pct(b.hi)}</td>
                        <td>{b.n}</td>
                        <td>{pct(b.avgP, true)}</td>
                        <td>{pct(b.freq, true)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            </section>

            <section className="tr-panel">
              <h2 className="tr-h2">Picks destacados</h2>
              <p className="tr-hint">Los mismos picks que muestra Picks IA, calificados con el resultado de los 90 minutos.</p>
              {s.tiers.length ? (
                <div className="tr-table-wrap">
                  <table className="tr-table">
                    <thead>
                      <tr>
                        <th scope="col">Tipo</th>
                        <th scope="col">Picks</th>
                        <th scope="col">Acierto</th>
                        <th scope="col" title="Probabilidad media que dio el modelo">Esperado</th>
                        <th scope="col" title="Rentabilidad simulada con 1 unidad por pick a la cuota guardada">Rentab.</th>
                        <th scope="col" className="tr-col-clv" title="Cuánto mejor fue la cuota guardada que la de cierre">CLV</th>
                      </tr>
                    </thead>
                    <tbody>
                      {s.tiers.map((t) => (
                        <tr key={t.tier}>
                          <th scope="row">{t.tier}</th>
                          <td>{t.n}</td>
                          <td>{pct(t.hitRate)}</td>
                          <td>{pct(t.avgP)}</td>
                          <td>{t.nOdds ? signedPct(t.roi) : '—'}</td>
                          <td className="tr-col-clv">{t.nClv ? signedPct(t.clv) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                    {s.picks && (
                      <tfoot>
                        <tr>
                          <th scope="row">Todos</th>
                          <td>{s.picks.n}</td>
                          <td>{pct(s.picks.hitRate)}</td>
                          <td>{pct(s.picks.avgP)}</td>
                          <td>{s.picks.nOdds ? signedPct(s.picks.roi) : '—'}</td>
                          <td className="tr-col-clv">{s.picks.nClv ? signedPct(s.picks.clv) : '—'}</td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              ) : <p className="tr-hint">Sin picks calificados todavía.</p>}
              <p className="tr-foot">
                Si «Acierto» queda cerca de «Esperado», las probabilidades de los picks son honestas.
                La rentabilidad es simulada (1 unidad por pick, a la cuota que había al guardar) y solo
                cuenta los picks con cuota: resultado y total de goles.
              </p>

              <h3 className="tr-h3">Goles: acierto del modelo</h3>
              <dl className="tr-mini">
                <div><dt>Más o menos de 2.5 goles</dt><dd>{pct(s.o25.hitRate)} <small>en {s.o25.n} partidos</small></dd></div>
                <div><dt>Ambos marcan: sí o no</dt><dd>{pct(s.btts.hitRate)} <small>en {s.btts.n} partidos</small></dd></div>
              </dl>
            </section>
          </div>

          <div className="tr-grid">
            <section className="tr-panel">
              <h2 className="tr-h2">Según los datos que tenía</h2>
              <p className="tr-hint">Con cuotas de la casa el modelo parte de su precio; sin cuotas usa la forma reciente de cada equipo.</p>
              <table className="tr-table">
                <thead><tr><th scope="col">Datos</th><th scope="col">Partidos</th><th scope="col">Acierto</th><th scope="col">Brier</th></tr></thead>
                <tbody>
                  {s.bySrc.map((x) => (
                    <tr key={x.key}><th scope="row">{x.label}</th><td>{x.n}</td><td>{pct(x.hitRate)}</td><td>{dec3(x.brier)}</td></tr>
                  ))}
                </tbody>
              </table>
            </section>
            <section className="tr-panel">
              <h2 className="tr-h2">Por liga</h2>
              <table className="tr-table">
                <thead><tr><th scope="col">Liga</th><th scope="col">Partidos</th><th scope="col">Acierto</th><th scope="col">Brier</th></tr></thead>
                <tbody>
                  {s.leagues.map((x) => (
                    <tr key={x.name}><th scope="row">{x.name}</th><td>{x.n}</td><td>{pct(x.hitRate)}</td><td>{dec3(x.brier)}</td></tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
        </>
      )}

      <MatchList
        title="Últimos partidos calificados"
        icon={ClipboardCheck}
        rows={data.recent}
        empty="Aquí aparecen los partidos cuando terminan y se califican."
      />
      {data.awaiting.length > 0 && (
        <MatchList title="Esperando resultado" icon={Clock} rows={data.awaiting} initial={4} />
      )}
      <MatchList
        title="Próximos, ya guardados"
        icon={Lock}
        rows={data.upcoming}
        initial={6}
        empty="No hay partidos guardados por empezar. Se guardan los que empiezan en las próximas 3 horas."
      />

      <p className="tr-legal">
        +18 · Lo que pasó antes no garantiza lo que pasará. Brier mide el error de las probabilidades:
        0 es perfecto y adivinar al azar da 0.667.
        {older > 0 && ` Hay ${older} partidos de versiones anteriores del modelo que no se cuentan aquí.`}
      </p>
    </div>
  );
}
