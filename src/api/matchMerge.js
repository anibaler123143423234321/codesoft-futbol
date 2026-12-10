// Mezcla el partido del marcador con su resumen de ESPN y las estadísticas recientes de cada equipo.
// La usan Picks IA (en el navegador) y el historial (en el servidor): así el pronóstico que se guarda
// es el mismo que ve el usuario.

/**
 * Agrega al partido del marcador la forma reciente, el enlace oficial y las cuotas completas del resumen,
 * sin pisar el marcador ni el minuto del marcador en vivo.
 * @param m partido del marcador (fetchEspnScoreboard)
 * @param d resumen del partido (fetchEspnMatchSummary) o null
 * @param recent { home, away } de fetchTeamRecentStats, o null/undefined
 */
export function mergeMatchDetail(m, d, recent) {
  if (!d) return m;
  const team = (t, dt, rs) => ({
    ...t,
    recentGames: dt?.recentGames,
    form: dt?.form,
    yellowCards: dt?.yellowCards ?? t?.yellowCards,
    redCards: dt?.redCards ?? t?.redCards,
    recentStats: rs || undefined,
  });
  const oddsFrom = m.oddsInfo?.hasMoneyline && m.oddsInfo.overOdds ? m.oddsInfo : (d.oddsInfo?.hasMoneyline ? d.oddsInfo : m.oddsInfo);
  return {
    ...m,
    espnLink: d.espnLink || m.espnLink,
    h2hHistory: d.h2hHistory,
    stats: d.stats?.hasData ? d.stats : m.stats,
    oddsInfo: oddsFrom,
    table: d.table,
    rawKeyEvents: d.rawKeyEvents,
    gameInfo: d.gameInfo || m.gameInfo,
    scorers: d.scorers?.length ? d.scorers : m.scorers,
    homeTeam: team(m.homeTeam, d.homeTeam, recent?.home),
    awayTeam: team(m.awayTeam, d.awayTeam, recent?.away),
  };
}
