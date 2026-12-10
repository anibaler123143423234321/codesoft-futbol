// Estadísticas del historial.
//
// `aggregate` resume una lista de registros en sumas y conteos. Como todo es sumable, los resúmenes de
// cada mes se guardan por separado y se combinan con `mergeAggregates` sin volver a leer los partidos.
// `finalize` convierte las sumas en porcentajes y promedios para la página.

import { profit } from './settle.mjs';

const BINS = 10;
export const TIER_ORDER = ['Más probable', 'Equilibrado', 'Cuota alta', 'Con valor', 'Córners', 'Tarjetas'];
const SOURCES = [
  ['market', 'Con cuotas de la casa'],
  ['form', 'Solo forma reciente'],
  ['prior', 'Sin cuotas ni forma'],
];

const scoreBlock = () => ({ n: 0, hits: 0, brier: 0 });

export function emptyAggregate() {
  return {
    n: 0,
    void: 0,
    span: { first: null, last: null },
    x12: { n: 0, hits: 0, brier: 0, logloss: 0 },
    vsMarket: { n: 0, modelHits: 0, modelBrier: 0, mktHits: 0, mktBrier: 0 },
    bySrc: { market: scoreBlock(), form: scoreBlock(), prior: scoreBlock() },
    o25: scoreBlock(),
    btts: scoreBlock(),
    calib: Array.from({ length: BINS }, () => ({ n: 0, sumP: 0, sumY: 0 })),
    tiers: {},
    leagues: {},
  };
}

const argmax = (p) => p.reduce((best, x, i) => (x > p[best] ? i : best), 0);
const brierOf = (p, y) => p.reduce((s, pi, i) => s + (pi - y[i]) ** 2, 0);

function addRecord(agg, r) {
  if (r.status === 'void') {
    agg.void += 1;
    return;
  }
  if (r.status !== 'settled' || !r.res?.reg || !Array.isArray(r.p)) return;
  const [h, a] = r.res.reg;
  const y = [h > a, h === a, h < a].map(Number);
  const k = y.indexOf(1);
  const hit = (p) => (argmax(p) === k ? 1 : 0);
  const kickoff = Date.parse(r.kickoff);

  agg.n += 1;
  if (Number.isFinite(kickoff)) {
    agg.span.first = agg.span.first == null ? kickoff : Math.min(agg.span.first, kickoff);
    agg.span.last = agg.span.last == null ? kickoff : Math.max(agg.span.last, kickoff);
  }

  // 1X2: acierto del resultado más probable, puntaje de Brier y pérdida logarítmica
  const b = brierOf(r.p, y);
  agg.x12.n += 1;
  agg.x12.hits += hit(r.p);
  agg.x12.brier += b;
  agg.x12.logloss += -Math.log(Math.max(1e-6, r.p[k]));

  const src = agg.bySrc[r.src] || agg.bySrc.prior;
  src.n += 1;
  src.hits += hit(r.p);
  src.brier += b;

  // Contra la casa: cuotas de cierre sin margen o, si no hay, las del momento en que se guardó
  const q = r.closeP || r.mkt;
  if (Array.isArray(q)) {
    agg.vsMarket.n += 1;
    agg.vsMarket.modelHits += hit(r.p);
    agg.vsMarket.modelBrier += b;
    agg.vsMarket.mktHits += hit(q);
    agg.vsMarket.mktBrier += brierOf(q, y);
  }

  // Calibración: cada una de las tres probabilidades del 1X2 cae en un tramo de 10 puntos
  r.p.forEach((pi, i) => {
    const bin = agg.calib[Math.min(BINS - 1, Math.max(0, Math.floor(pi * BINS)))];
    bin.n += 1;
    bin.sumP += pi;
    bin.sumY += y[i];
  });

  const binary = (block, p, happened) => {
    if (!Number.isFinite(p)) return;
    block.n += 1;
    block.hits += (p >= 0.5) === happened ? 1 : 0;
    block.brier += (p - (happened ? 1 : 0)) ** 2;
  };
  binary(agg.o25, r.o25, h + a > 2.5);
  binary(agg.btts, r.btts, h > 0 && a > 0);

  const league = (agg.leagues[r.leagueName || 'Otras'] ||= scoreBlock());
  league.n += 1;
  league.hits += hit(r.p);
  league.brier += b;

  for (const pk of r.picks || []) {
    if (pk.hit == null) continue;
    const t = (agg.tiers[pk.tier] ||= { n: 0, hits: 0, sumP: 0, nOdds: 0, profit: 0, nClv: 0, clv: 0 });
    t.n += 1;
    t.hits += pk.hit ? 1 : 0;
    t.sumP += pk.p;
    if (pk.odds > 1 && pk.bet) {
      t.nOdds += 1;
      t.profit += profit(pk.bet, pk.odds);
    }
    if (pk.odds > 1 && pk.close > 1) {
      t.nClv += 1;
      t.clv += pk.odds / pk.close - 1;
    }
  }
}

/** Sumas y conteos de una lista de registros calificados o anulados. */
export function aggregate(records) {
  const agg = emptyAggregate();
  for (const r of records) addRecord(agg, r);
  return agg;
}

// Suma campo por campo (objetos y listas anidados); `span` se combina con mínimo y máximo
function sumInto(target, src) {
  for (const [key, value] of Object.entries(src || {})) {
    if (key === 'span') continue;
    if (typeof value === 'number') target[key] = (target[key] || 0) + value;
    else if (Array.isArray(value)) {
      target[key] ||= [];
      value.forEach((v, i) => sumInto((target[key][i] ||= {}), v));
    } else if (value && typeof value === 'object') sumInto((target[key] ||= {}), value);
  }
  return target;
}

export function mergeAggregates(list) {
  const out = emptyAggregate();
  for (const agg of list) {
    if (!agg) continue;
    sumInto(out, agg);
    const { first, last } = agg.span || {};
    if (first != null) out.span.first = out.span.first == null ? first : Math.min(out.span.first, first);
    if (last != null) out.span.last = out.span.last == null ? last : Math.max(out.span.last, last);
  }
  return out;
}

const ratio = (a, b) => (b > 0 ? a / b : null);
const iso = (ms) => (ms == null ? null : new Date(ms).toISOString());

/** Porcentajes y promedios listos para mostrar. */
export function finalize(agg) {
  const a = agg || emptyAggregate();
  const block = (x) => ({ n: x.n, hitRate: ratio(x.hits, x.n), brier: ratio(x.brier, x.n) });
  const calibration = a.calib.map((c, i) => ({
    lo: i / BINS,
    hi: (i + 1) / BINS,
    n: c.n,
    avgP: ratio(c.sumP, c.n),
    freq: ratio(c.sumY, c.n),
  }));
  const calibN = calibration.reduce((s, c) => s + c.n, 0);
  const ece = calibN ? calibration.reduce((s, c) => s + (c.n ? c.n * Math.abs(c.avgP - c.freq) : 0), 0) / calibN : null;

  const tierRow = (tier, t) => ({
    tier,
    n: t.n,
    hitRate: ratio(t.hits, t.n),
    avgP: ratio(t.sumP, t.n),
    nOdds: t.nOdds,
    roi: ratio(t.profit, t.nOdds),
    nClv: t.nClv,
    clv: ratio(t.clv, t.nClv),
  });
  const known = TIER_ORDER.filter((t) => a.tiers[t]);
  const extra = Object.keys(a.tiers).filter((t) => !TIER_ORDER.includes(t));
  const tiers = [...known, ...extra].map((t) => tierRow(t, a.tiers[t]));
  // Todos los picks juntos
  const total = Object.values(a.tiers).reduce((s, t) => sumInto(s, t), {});

  return {
    n: a.n,
    void: a.void,
    since: iso(a.span.first),
    until: iso(a.span.last),
    x12: { ...block(a.x12), logloss: ratio(a.x12.logloss, a.x12.n), uniformBrier: 2 / 3 },
    vsMarket: {
      n: a.vsMarket.n,
      model: { hitRate: ratio(a.vsMarket.modelHits, a.vsMarket.n), brier: ratio(a.vsMarket.modelBrier, a.vsMarket.n) },
      market: { hitRate: ratio(a.vsMarket.mktHits, a.vsMarket.n), brier: ratio(a.vsMarket.mktBrier, a.vsMarket.n) },
    },
    bySrc: SOURCES.map(([key, label]) => ({ key, label, ...block(a.bySrc[key] || scoreBlock()) })).filter((s) => s.n > 0),
    o25: block(a.o25),
    btts: block(a.btts),
    calibration,
    ece,
    tiers,
    picks: total.n ? tierRow('Todos', total) : null,
    leagues: Object.entries(a.leagues)
      .map(([name, x]) => ({ name, ...block(x) }))
      .sort((x, y) => y.n - x.n || x.name.localeCompare(y.name))
      .slice(0, 12),
  };
}
