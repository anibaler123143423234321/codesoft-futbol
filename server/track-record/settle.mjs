// Calificación de los pronósticos guardados con el resultado real del partido.
//
// Cada mercado se califica con la MISMA definición que usa el modelo para calcular su probabilidad
// (buildMarkets y buildPropMarkets en src/api/predictionModel.js). Si cambias o agregas un mercado
// allí, hazlo también aquí: la prueba de consistencia compara las dos definiciones.

import { parseEspnOdds } from '../../src/api/espnApi.js';
import { shinProbabilities } from '../../src/api/predictionModel.js';

const num = (x) => Number.parseFloat(x);
export const r4 = (x) => (Number.isFinite(x) ? Math.round(x * 10000) / 10000 : null);

const TOTAL_RE = /^([ou])(\d+(?:\.\d+)?)$/;

/**
 * ¿Ocurrió el evento del mercado `id`, tal como lo define el modelo?
 * Devuelve true/false, o null si no se puede saber: empate en "empate no válido", estadística que ESPN
 * no publicó o equipo que no se reconoce.
 * @param res { h, a } goles en los 90 minutos y, si se conocen, corners/yellow/red/saves como [local, visita]
 * @param names [local, visita] con los nombres que usa el modelo en los mercados de cada equipo
 */
export function marketOutcome(id, res, names = []) {
  const { h, a } = res;
  switch (id) {
    case '1': return h > a;
    case 'X': return h === a;
    case '2': return a > h;
    case '1X': return h >= a;
    case 'X2': return a >= h;
    case '12': return h !== a;
    case 'dnb1': return h === a ? null : h > a;
    case 'dnb2': return h === a ? null : a > h;
    case 'btts-y': return h > 0 && a > 0;
    case 'btts-n': return !(h > 0 && a > 0);
    case 'h-1.5': return h - a >= 2;
    case 'a+1.5': return a - h > -2;
    case 'a-1.5': return a - h >= 2;
    case 'h+1.5': return h - a > -2;
    case 'cs-h': return a === 0;
    case 'cs-a': return h === 0;
    case 'c1o15': return h > a && h + a > 1.5;
    case 'c2o15': return a > h && h + a > 1.5;
    case 'c1btts': return h > a && a > 0;
    case 'c2btts': return a > h && h > 0;
    case 'cbtts25': return h > 0 && a > 0 && h + a > 2.5;
    case 'cxu25': return h === a && h + a < 2.5;
    case 'corners-more-h': return res.corners ? res.corners[0] > res.corners[1] : null;
    case 'corners-more-a': return res.corners ? res.corners[1] > res.corners[0] : null;
    case 'red-yes': return res.red ? res.red[0] + res.red[1] > 0 : null;
    default: break;
  }
  let m = TOTAL_RE.exec(id);
  if (m) {
    const over = h + a > num(m[2]);
    return m[1] === 'o' ? over : !over;
  }
  m = /^([ha])o(\d+(?:\.\d+)?)$/.exec(id);
  if (m) return (m[1] === 'h' ? h : a) > num(m[2]);
  m = /^cs(\d+)-(\d+)$/.exec(id);
  if (m) return h === Number(m[1]) && a === Number(m[2]);
  m = /^(corners|yellow)-([ou])(\d+(?:\.\d+)?)$/.exec(id);
  if (m) {
    const c = res[m[1]];
    if (!c) return null;
    const over = c[0] + c[1] > num(m[3]);
    return m[2] === 'o' ? over : !over;
  }
  m = /^(corners|yellow|saves)-(.+)-o(\d+(?:\.\d+)?)$/.exec(id);
  if (m) {
    const c = res[m[1]];
    const side = names[0] === names[1] ? -1 : names.indexOf(m[2]);
    if (!c || side < 0) return null;
    return c[side] > num(m[3]);
  }
  return null;
}

// Dos mitades de una apuesta de cuarto de línea: ganada + devuelta = media ganada, etc.
function combine(x, y) {
  if (x === y) return x;
  const pair = [x, y].sort().join();
  if (pair === 'P,W') return 'HW';
  if (pair === 'L,P') return 'HL';
  return 'P';
}

// Total de goles liquidado como en una casa: en línea entera se devuelve la apuesta si el total cae justo
// en la línea, y las de cuarto (2.25, 2.75) se reparten en dos mitades.
function totalBet(side, line, total) {
  const q = line * 4;
  if (Number.isInteger(q) && q % 2 === 1) return combine(totalBet(side, line - 0.25, total), totalBet(side, line + 0.25, total));
  if (total === line) return 'P';
  return (total > line) === (side === 'o') ? 'W' : 'L';
}

/** Liquidación de la apuesta: 'W' ganada, 'L' perdida, 'P' devuelta, 'HW'/'HL' media ganada/perdida. */
export function betResult(id, res, names) {
  const m = TOTAL_RE.exec(id);
  if (m) return totalBet(m[1], num(m[2]), res.h + res.a);
  const hit = marketOutcome(id, res, names);
  if (hit == null) return id.startsWith('dnb') && res.h === res.a ? 'P' : null;
  return hit ? 'W' : 'L';
}

/** Ganancia de 1 unidad apostada a `odds` según la liquidación. */
export function profit(bet, odds) {
  switch (bet) {
    case 'W': return odds - 1;
    case 'HW': return (odds - 1) / 2;
    case 'HL': return -0.5;
    case 'L': return -1;
    default: return 0;
  }
}

const VOID_STATUS = /POSTPONED|CANCELED|CANCELLED|ABANDONED|FORFEIT/;
const EXTRA_STATUS = /AET|PEN|EXTRA|SHOOTOUT|OVERTIME/;

function voidReason(name) {
  if (/POSTPONED/.test(name)) return 'Partido postergado';
  if (/CANCEL/.test(name)) return 'Partido cancelado';
  if (/ABANDONED/.test(name)) return 'Partido suspendido';
  return 'Partido no disputado';
}

function readBoxStats(summary, homeId, awayId) {
  const teams = summary.boxscore?.teams || [];
  const statsOf = (id) => {
    const t = teams.find((x) => String(x.team?.id) === String(id));
    return t ? Object.fromEntries((t.statistics || []).map((s) => [s.name, num(s.displayValue)])) : null;
  };
  const hs = statsOf(homeId);
  const as = statsOf(awayId);
  if (!hs || !as) return null;
  const pair = (k) => (Number.isFinite(hs[k]) && Number.isFinite(as[k]) ? [hs[k], as[k]] : null);
  return { corners: pair('wonCorners'), yellow: pair('yellowCards'), red: pair('redCards'), saves: pair('saves') };
}

/**
 * Lee el resultado de un resumen crudo de ESPN.
 * - { state: 'wait' } si todavía no termina.
 * - { state: 'void', reason } si no se jugó o no se puede saber el marcador de los 90 minutos.
 * - { state: 'final', reg, ft, extra, stats, closing } con los goles de los 90 minutos (reg), el marcador
 *   final (ft), si hubo alargue, córners/tarjetas/atajadas (sin alargue) y las cuotas de cierre.
 */
export function readOutcome(summary) {
  const comp = summary?.header?.competitions?.[0];
  const type = comp?.status?.type || {};
  const name = String(type.name || '');
  if (VOID_STATUS.test(name)) return { state: 'void', reason: voidReason(name) };
  if (!(type.completed && type.state === 'post')) return { state: 'wait' };

  const competitors = comp.competitors || [];
  const home = competitors.find((c) => c.homeAway === 'home');
  const away = competitors.find((c) => c.homeAway === 'away');
  const ft = [Number.parseInt(home?.score, 10), Number.parseInt(away?.score, 10)];
  if (!home || !away || ft.some((x) => !Number.isFinite(x))) return { state: 'void', reason: 'ESPN no publicó el marcador final' };
  const homeId = home.team?.id || home.id;
  const awayId = away.team?.id || away.id;

  // Los mercados se pagan a 90 minutos: si hubo alargue, se cuentan solo los goles de los dos tiempos
  const extra = EXTRA_STATUS.test(name);
  let reg = ft;
  if (extra) {
    const goals = (summary.keyEvents || []).filter((e) => e.scoringPlay && Number(e.period?.number) <= 4);
    const count = (list, teamId) => list.filter((e) => String(e.team?.id) === String(teamId)).length;
    if (count(goals, homeId) !== ft[0] || count(goals, awayId) !== ft[1]) {
      return { state: 'void', reason: 'Hubo alargue y no se pudo separar el marcador de los 90 minutos' };
    }
    const inRegulation = goals.filter((e) => Number(e.period?.number) <= 2);
    reg = [count(inRegulation, homeId), count(inRegulation, awayId)];
  }

  const closing = parseEspnOdds(summary.pickcenter?.[0] || summary.odds?.[0] || comp.odds?.[0]);
  return {
    state: 'final',
    reg,
    ft,
    extra,
    // Con alargue, córners y tarjetas incluyen la prórroga: esos mercados no se califican
    stats: extra ? null : readBoxStats(summary, homeId, awayId),
    closing: closing?.hasMoneyline ? closing : null,
  };
}

// Cuota de cierre de la misma selección (solo 1X2 y el total principal, que son los que tienen precio)
function closingFor(id, close) {
  if (!close) return null;
  if (id === '1') return close.h;
  if (id === 'X') return close.d;
  if (id === '2') return close.a;
  const m = TOTAL_RE.exec(id);
  if (m && close.line === num(m[2])) return (m[1] === 'o' ? close.over : close.under) || null;
  return null;
}

// El caché de córners y tarjetas solo sirve mientras el partido está pendiente
function withoutCache(record) {
  const copy = { ...record };
  delete copy.cache;
  return copy;
}

/** Registro calificado: resultado, cuotas de cierre y acierto de cada pick. */
export function settleRecord(record, outcome, settledAt) {
  const [h, a] = outcome.reg;
  const res = { h, a, ...(outcome.stats || {}) };
  const names = record.names || [record.home?.short, record.away?.short];
  const c = outcome.closing;
  const close = c ? { h: c.homeOdds, d: c.drawOdds, a: c.awayOdds, line: c.totalLine, over: c.overOdds, under: c.underOdds } : null;
  const closeP = close ? shinProbabilities([close.h, close.d, close.a]).probs.map(r4) : null;
  const picks = (record.picks || []).map((pk) => ({
    ...pk,
    hit: marketOutcome(pk.id, res, names),
    bet: pk.odds > 1 ? betResult(pk.id, res, names) : null,
    close: pk.odds > 1 ? closingFor(pk.id, close) : null,
  }));
  return {
    ...withoutCache(record),
    status: 'settled',
    settledAt,
    res: {
      reg: [h, a],
      ...(outcome.extra ? { ft: outcome.ft, et: true } : {}),
      ...(outcome.stats || {}),
    },
    close,
    closeP,
    picks,
  };
}

/** Registro anulado (no se jugó o no se pudo saber el resultado): no cuenta en las estadísticas. */
export function voidRecord(record, reason, settledAt) {
  return { ...withoutCache(record), status: 'void', reason, settledAt };
}
