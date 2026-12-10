// Trabajo del historial: corre cada 30 minutos (función programada en Netlify; en desarrollo, el plugin de Vite).
//
// 1. Guarda el pronóstico de los partidos que empiezan en las próximas 3 horas, con el mismo modelo y los
//    mismos datos que ve el usuario en Picks IA. En la última hora lo vuelve a guardar con las cuotas más
//    nuevas. Una vez que empieza el partido, el pronóstico ya no se toca.
// 2. Unas 2 horas después del inicio, califica cada pronóstico con el resultado de ESPN.
// 3. Recalcula las estadísticas y deja un resumen listo para la página.
//
// Almacenamiento (ver stores.mjs):
//   pending            partidos guardados que todavía no se califican
//   settled/AAAA-MM    partidos calificados o anulados de ese mes
//   agg/AAAA-MM~VER    sumas del mes para la versión VER del modelo
//   recent             últimos partidos calificados, para la tabla
//   summary            lo que devuelve /api/track-record

import { fetchEspnScoreboard, fetchEspnMatchSummary, fetchTeamRecentStats } from '../../src/api/espnApi.js';
import { mergeMatchDetail } from '../../src/api/matchMerge.js';
import { buildPrediction, MODEL_VERSION } from '../../src/api/predictionModel.js';
import { r4, readOutcome, settleRecord, voidRecord } from './settle.mjs';
import { aggregate, emptyAggregate, finalize, mergeAggregates } from './stats.mjs';

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/soccer';

const WINDOW_MS = 3 * 3600e3;        // se guardan los partidos que empiezan en las próximas 3 horas
const REFRESH_MS = 65 * 60e3;        // en la última hora se vuelve a guardar con las cuotas más nuevas...
const MIN_GAP_MS = 20 * 60e3;        // ...como mucho una vez cada 20 minutos
const LEAD_MS = 2 * 60e3;            // a 2 minutos del inicio ya no se toca
const SETTLE_AFTER_MS = 115 * 60e3;  // se califica unas 2 horas después del inicio
const GIVE_UP_MS = 72 * 3600e3;      // sin resultado en 3 días: se anula
const MAX_RECENT_FETCH = 8;          // partidos por corrida a los que se piden córners y tarjetas recientes
const MAX_SETTLE = 25;
const CONCURRENCY = 4;
const ITEM_TIMEOUT_MS = 8000;
const RECENT_KEEP = 80;
const GENERIC_LEAGUE = 'Fútbol internacional';

const ymd = (ms, timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
  .format(new Date(ms)).replace(/-/g, '');
const monthOf = (iso) => String(iso || '').slice(0, 7) || 'sin-fecha';
const r2 = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label}: más de ${ms} ms`)), ms); }),
  ]).finally(() => clearTimeout(timer));
}

async function pool(items, limit, fn) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      await fn(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

async function fetchRawSummary(id, league) {
  const res = await fetch(`${ESPN}/${league || 'all'}/summary?event=${encodeURIComponent(id)}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(ITEM_TIMEOUT_MS),
  });
  return res.ok ? res.json() : null;
}

function sourceOf(pred) {
  if (pred.quality?.hasOdds) return 'market';
  if (pred.quality?.hasForm) return 'form';
  return 'prior';
}

/** Lo que se guarda de cada pronóstico: probabilidades, cuotas del momento y los picks destacados. */
export function toRecord(match, pred, prev, savedAt) {
  const o = match.oddsInfo?.hasMoneyline ? match.oddsInfo : null;
  const marketP = (id) => pred.markets.find((m) => m.id === id)?.p;
  const team = (t, short) => ({ id: String(t?.id ?? ''), name: t?.name || short, short, logo: t?.logo || '' });
  return {
    id: String(match.id),
    league: match.league || 'all',
    leagueName: match.leagueName || 'Fútbol',
    ...(match.isWomen ? { women: true } : {}),
    kickoff: match.rawDate,
    home: team(match.homeTeam, pred.home),
    away: team(match.awayTeam, pred.away),
    names: [pred.home, pred.away],
    v: MODEL_VERSION,
    firstSavedAt: prev?.firstSavedAt || savedAt,
    savedAt,
    saves: (prev?.saves || 0) + 1,
    src: sourceOf(pred),
    conf: pred.confidence,
    p: [pred.outcome.p1, pred.outcome.px, pred.outcome.p2].map(r4),
    xg: [pred.expectedHome, pred.expectedAway].map(r2),
    o25: r4(marketP('o2.5')),
    btts: r4(marketP('btts-y')),
    odds: o ? { prov: o.provider, h: o.homeOdds, d: o.drawOdds, a: o.awayOdds, line: o.totalLine, over: o.overOdds, under: o.underOdds } : null,
    mkt: pred.market ? [pred.market.p1, pred.market.px, pred.market.p2].map(r4) : null,
    picks: (pred.picks || []).map((pk) => ({
      tier: pk.tier,
      id: pk.id,
      label: pk.label,
      group: pk.group,
      p: r4(pk.p),
      odds: pk.marketOdds > 1 ? pk.marketOdds : null,
      edge: pk.edge != null ? r4(pk.edge) : null,
    })),
  };
}

/** Fila compacta para la página. */
export function toRow(r) {
  return {
    id: r.id,
    league: r.leagueName,
    // Los registros guardados antes de existir la marca se reconocen por el nombre de la liga
    women: Boolean(r.women) || /👩|women|femen/i.test(r.leagueName || ''),
    kickoff: r.kickoff,
    savedAt: r.savedAt,
    saves: r.saves,
    v: r.v,
    home: { name: r.home?.short || r.home?.name, logo: r.home?.logo || '' },
    away: { name: r.away?.short || r.away?.name, logo: r.away?.logo || '' },
    p: r.p,
    src: r.src,
    conf: r.conf,
    odds: r.odds ? [r.odds.h, r.odds.d, r.odds.a] : null,
    status: r.status || 'pending',
    reason: r.reason || null,
    res: r.res ? { h: r.res.reg[0], a: r.res.reg[1], ...(r.res.et ? { et: true, ft: r.res.ft } : {}) } : null,
    picks: (r.picks || []).map((pk) => ({ tier: pk.tier, label: pk.label, p: pk.p, odds: pk.odds, hit: pk.hit ?? null })),
  };
}

// Días que hay que pedir al marcador de ESPN para cubrir la ventana: en hora de Nueva York (la que usa ESPN)
// y en UTC por si acaso; los partidos repetidos se descartan por id
function scoreboardDays(now) {
  const days = new Set();
  for (const t of [now, now + WINDOW_MS]) {
    days.add(ymd(t, 'America/New_York'));
    days.add(ymd(t, 'UTC'));
  }
  return [...days];
}

async function saveUpcoming(pending, report, { now, clock, timeLeft, log }) {
  const lists = await Promise.all(scoreboardDays(now).map((dates) =>
    withTimeout(fetchEspnScoreboard('all', { dates }), ITEM_TIMEOUT_MS + 2000, `marcador ${dates}`).catch((e) => {
      report.errors.push(e.message);
      return [];
    })));
  const byId = new Map();
  for (const m of lists.flat()) if (m?.id != null && !byId.has(String(m.id))) byId.set(String(m.id), m);
  const candidates = [...byId.values()]
    .filter((m) => {
      const kickoff = Date.parse(m.rawDate);
      return m.status === 'scheduled' && m.rawEspnStatus?.state === 'pre' && kickoff - now > LEAD_MS && kickoff - now <= WINDOW_MS;
    })
    .sort((x, y) => Date.parse(x.rawDate) - Date.parse(y.rawDate));
  report.candidates = candidates.length;

  let recentBudget = MAX_RECENT_FETCH;
  await pool(candidates, CONCURRENCY, async (m) => {
    const id = String(m.id);
    const prev = pending[id];
    const kickoff = Date.parse(m.rawDate);
    // Primera vez, o en la última hora para tomar las cuotas más nuevas, o si faltaron córners y tarjetas
    const due = !prev
      || (kickoff - now <= REFRESH_MS && now - Date.parse(prev.savedAt) >= MIN_GAP_MS)
      || (prev.cache?.needsRecent && recentBudget > 0);
    if (!due) return;
    if (timeLeft() < 4000) {
      report.skipped += 1;
      return;
    }
    try {
      const detail = await withTimeout(fetchEspnMatchSummary(m.id, m.league || 'all'), ITEM_TIMEOUT_MS, `resumen ${id}`);
      if (!detail) throw new Error(`resumen ${id}: ESPN no respondió`);
      // Córners y tarjetas de los últimos partidos: no cambian antes del inicio, se piden una sola vez
      let recent = prev?.cache?.recent || null;
      if (!recent && recentBudget > 0) {
        recentBudget -= 1;
        try {
          const [home, away] = await withTimeout(Promise.all([
            fetchTeamRecentStats(detail.homeTeam?.id, detail.homeTeam?.recentGames),
            fetchTeamRecentStats(detail.awayTeam?.id, detail.awayTeam?.recentGames),
          ]), ITEM_TIMEOUT_MS, `estadísticas recientes ${id}`);
          recent = { home, away };
        } catch (e) {
          report.errors.push(e.message);
        }
      }
      const match = mergeMatchDetail(m, detail, recent);
      const pred = buildPrediction(match);
      // Si el partido ya está por empezar, no se guarda: el pronóstico tiene que quedar antes del inicio
      const at = clock();
      if (!pred || kickoff - at <= LEAD_MS) return;
      // El marcador general de ESPN no trae la liga de muchos partidos; el resumen sí (p. ej. "English League Championship")
      const leagueName = detail.leagueName && detail.leagueName !== GENERIC_LEAGUE ? detail.leagueName : match.leagueName;
      pending[id] = { ...toRecord({ ...match, leagueName }, pred, prev, new Date(at).toISOString()), cache: { recent, needsRecent: !recent } };
      if (prev) report.refreshed += 1;
      else report.saved += 1;
    } catch (e) {
      report.errors.push(e.message);
      log(`[historial] ${e.message}`);
    }
  });
}

async function settleFinished(pending, report, { now, clock, timeLeft, log }) {
  const due = Object.values(pending)
    .filter((r) => now - Date.parse(r.kickoff) >= SETTLE_AFTER_MS)
    .sort((x, y) => Date.parse(x.kickoff) - Date.parse(y.kickoff))
    .slice(0, MAX_SETTLE);
  const done = [];
  await pool(due, CONCURRENCY, async (r) => {
    if (timeLeft() < 3000) return;
    const stale = now - Date.parse(r.kickoff) > GIVE_UP_MS;
    const at = new Date(clock()).toISOString();
    try {
      const summary = await fetchRawSummary(r.id, r.league);
      const outcome = summary ? readOutcome(summary) : { state: 'wait' };
      if (outcome.state === 'final') done.push(settleRecord(r, outcome, at));
      else if (outcome.state === 'void') done.push(voidRecord(r, outcome.reason, at));
      else if (stale) done.push(voidRecord(r, 'Sin resultado de ESPN en 3 días', at));
    } catch (e) {
      report.errors.push(`resultado ${r.id}: ${e.message}`);
      log(`[historial] resultado ${r.id}: ${e.message}`);
      if (stale) done.push(voidRecord(r, 'Sin resultado de ESPN en 3 días', at));
    }
  });
  return done;
}

// Agrega los calificados a su mes (sin duplicar por id) y recalcula las sumas de ese mes por versión
async function storeSettled(store, done) {
  const byMonth = new Map();
  for (const r of done) {
    const key = monthOf(r.kickoff);
    if (!byMonth.has(key)) byMonth.set(key, []);
    byMonth.get(key).push(r);
  }
  for (const [month, records] of byMonth) {
    const list = new Map(((await store.get(`settled/${month}`)) || []).map((r) => [r.id, r]));
    for (const r of records) list.set(r.id, r);
    const all = [...list.values()];
    await store.set(`settled/${month}`, all);
    const versions = new Set(all.map((r) => r.v || 'sin-version'));
    for (const v of versions) await store.set(`agg/${month}~${v}`, aggregate(all.filter((r) => (r.v || 'sin-version') === v)));
  }
  const recent = (await store.get('recent')) || [];
  const fresh = done.map(toRow);
  const ids = new Set(fresh.map((r) => r.id));
  const merged = [...fresh, ...recent.filter((r) => !ids.has(r.id))]
    .sort((x, y) => Date.parse(y.kickoff) - Date.parse(x.kickoff))
    .slice(0, RECENT_KEEP);
  await store.set('recent', merged);
}

/** Resumen que lee la página: estadísticas de la versión actual del modelo y las listas de partidos. */
export async function buildSummary(store, pending, now = Date.now()) {
  const keys = await store.list('agg/');
  const current = [];
  const older = new Map();
  for (const key of keys) {
    const version = key.split('~')[1] || 'sin-version';
    const agg = await store.get(key);
    if (!agg) continue;
    if (version === MODEL_VERSION) current.push(agg);
    else older.set(version, (older.get(version) || 0) + (agg.n || 0));
  }
  const rows = Object.values(pending || {});
  return {
    updatedAt: new Date(now).toISOString(),
    version: MODEL_VERSION,
    stats: finalize(current.length ? mergeAggregates(current) : emptyAggregate()),
    older: [...older].map(([version, n]) => ({ version, n })).filter((x) => x.n > 0),
    recent: ((await store.get('recent')) || []).slice(0, 40),
    upcoming: rows.filter((r) => Date.parse(r.kickoff) > now)
      .sort((x, y) => Date.parse(x.kickoff) - Date.parse(y.kickoff)).slice(0, 40).map(toRow),
    awaiting: rows.filter((r) => Date.parse(r.kickoff) <= now)
      .sort((x, y) => Date.parse(y.kickoff) - Date.parse(x.kickoff)).slice(0, 40).map(toRow),
  };
}

export function emptySummary() {
  return {
    updatedAt: null,
    version: MODEL_VERSION,
    stats: finalize(emptyAggregate()),
    older: [],
    recent: [],
    upcoming: [],
    awaiting: [],
  };
}

/**
 * Una corrida completa. `budgetMs` limita el trabajo con ESPN (las funciones programadas de Netlify
 * se cortan a los 30 s); lo que no alcance queda para la siguiente corrida.
 */
export async function runTrackRecordJob(store, { budgetMs = 15000, clock = () => Date.now(), log = () => {} } = {}) {
  const started = clock();
  const now = started;
  const timeLeft = () => budgetMs - (clock() - started);
  const report = { saved: 0, refreshed: 0, settled: 0, voided: 0, skipped: 0, candidates: 0, pending: 0, errors: [] };
  const pending = (await store.get('pending')) || {};
  const ctx = { now, clock, timeLeft, log };

  await saveUpcoming(pending, report, ctx);
  const done = await settleFinished(pending, report, ctx);

  // Primero los calificados y después la lista de pendientes: si algo falla en medio, en la siguiente
  // corrida el partido se vuelve a calificar y reemplaza al anterior por id, sin duplicarse
  if (done.length) await storeSettled(store, done);
  for (const r of done) delete pending[r.id];
  await store.set('pending', pending);
  await store.set('summary', await buildSummary(store, pending, clock()));

  report.settled = done.filter((r) => r.status === 'settled').length;
  report.voided = done.filter((r) => r.status === 'void').length;
  report.pending = Object.keys(pending).length;
  report.ms = clock() - started;
  report.errors = report.errors.slice(0, 10);
  return report;
}
