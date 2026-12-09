// Traduce al español el relato que ESPN entrega en inglés (plantillas de Opta).
// Trabaja frase por frase con patrones conocidos; lo que no reconoce lo deja como está,
// así nunca se pierde información.

const SIDE = { right: 'derecha', left: 'izquierda' };
const HALF = { First: 'primer', Second: 'segundo' };

/** "Viking 2, Feyenoord 1" → "Viking 2 - 1 Feyenoord" */
function scoreline(text) {
  const m = text.match(/^(.+?) (\d+), (.+?) (\d+)$/);
  return m ? `${m[1]} ${m[2]} - ${m[4]} ${m[3]}` : text;
}

// Partes de la descripción de un remate, de la más específica a la más general
const SHOT_PHRASES = [
  [/\bconverts the penalty with a (right|left) footed shot\b/g, (_, f) => `convierte el penal con la ${f === 'right' ? 'derecha' : 'zurda'}`],
  [/\bfrom a free kick with a (right|left) footed shot\b/g, (_, f) => `de tiro libre con la ${f === 'right' ? 'derecha' : 'zurda'}`],
  [/\bfrom a free kick with a header\b/g, 'de cabeza tras un tiro libre'],
  [/\bright footed shot\b/g, 'remate de derecha'],
  [/\bleft footed shot\b/g, 'remate de zurda'],
  [/\bwith a headed pass\b/g, 'con un pase de cabeza'],
  [/\bheader\b/g, 'cabezazo'],
  [/\bfrom the (right|left) side of the six yard box\b/g, (_, s) => `desde el lado ${s === 'right' ? 'derecho' : 'izquierdo'} del área chica`],
  [/\bfrom the centre of the six yard box\b/g, 'desde el centro del área chica'],
  [/\bfrom the (right|left) side of the box\b/g, (_, s) => `desde el sector ${s === 'right' ? 'derecho' : 'izquierdo'} del área`],
  [/\bfrom the centre of the box\b/g, 'desde el centro del área'],
  [/\bfrom outside the box\b/g, 'desde fuera del área'],
  [/\bfrom very close range\b/g, 'desde muy cerca'],
  [/\bfrom a difficult angle and long range on the (right|left)\b/g, (_, s) => `desde un ángulo cerrado y de larga distancia por la ${SIDE[s]}`],
  [/\bfrom a difficult angle on the (right|left)\b/g, (_, s) => `desde un ángulo cerrado por la ${SIDE[s]}`],
  [/\bfrom long range on the (right|left)\b/g, (_, s) => `de larga distancia por la ${SIDE[s]}`],
  [/\bfrom long range on the centre\b/g, 'de larga distancia por el centro'],
  [/\bfrom more than (\d+) yards\b/g, 'desde más de $1 yardas'],
  [/\bon the (right|left) wing\b/g, (_, s) => `por la banda ${SIDE[s]}`],
  [/\bfrom a direct free kick\b/g, 'de tiro libre directo'],
  [/\bwith an attempt\b/g, 'con un intento'],
  [/\bfrom the (right|left) wing\b/g, (_, s) => `desde la banda ${SIDE[s]}`],
  [/\bis blocked\b/g, 'es bloqueado'],
  [/\bis close, but misses to the (right|left)\b/g, (_, s) => `pasa cerca, pero se va por la ${SIDE[s]}`],
  [/\bis close, but misses the top (right|left) corner\b/g, (_, s) => `pasa cerca del ángulo superior ${s === 'right' ? 'derecho' : 'izquierdo'}`],
  [/\bis close, but misses\b/g, 'pasa cerca, pero se va desviado'],
  [/\bmisses to the (right|left)\b/g, (_, s) => `se va por la ${SIDE[s]}`],
  [/\bis high and wide to the (right|left)\b/g, (_, s) => `se va alto y desviado por la ${SIDE[s]}`],
  [/\bis just a bit too high\b/g, 'se va apenas por arriba'],
  [/\bis too high\b/g, 'se va por arriba'],
  [/\bhits the bar\b/g, 'da en el travesaño'],
  [/\bhits the (right|left) post\b/g, (_, s) => `da en el palo ${s === 'right' ? 'derecho' : 'izquierdo'}`],
  [/\bhits the post\b/g, 'da en el palo'],
  [/\bis saved in the bottom (right|left) corner\b/g, (_, s) => `es atajado abajo a la ${SIDE[s]}`],
  [/\bis saved in the top (right|left) corner\b/g, (_, s) => `es atajado arriba a la ${SIDE[s]}`],
  [/\bis saved in the top centre of the goal\b/g, 'es atajado arriba, al centro'],
  [/\bis saved in the centre of the goal\b/g, 'es atajado al centro del arco'],
  [/\bis saved\b/g, 'es atajado'],
  [/\bto the bottom (right|left) corner\b/g, (_, s) => `a la esquina inferior ${s === 'right' ? 'derecha' : 'izquierda'}`],
  [/\bto the top (right|left) corner\b/g, (_, s) => `al ángulo superior ${s === 'right' ? 'derecho' : 'izquierdo'}`],
  [/\bto the high centre of the goal\b/g, 'arriba, al centro del arco'],
  [/\bto the centre of the goal\b/g, 'al centro del arco'],
  [/\bwith a cross\b/g, 'con un centro'],
  [/\bwith a through ball\b/g, 'con un pase al hueco'],
  [/\bfollowing a short corner\b/g, 'tras un córner en corto'],
  [/\bfollowing a corner\b/g, 'tras un córner'],
  // A veces ESPN pega dos frases sin espacio ("...corner.Goal confirmed...")
  [/\.?\s*Goal confirmed following VAR Review\.?/g, '. Gol confirmado por el VAR.'],
  [/\bfollowing a fast break\b/g, 'tras un contragolpe'],
  [/\bfollowing a set piece situation\b/g, 'tras una jugada a balón parado'],
  [/\bafter a corner\b/g, 'tras un córner'],
  [/\bAssisted by\b/g, 'Asistencia de'],
  // "es atajado ... by X (Equipo)" → "por X (Equipo)"
  [/\b(atajado[^.]*?) by\b/g, '$1 por'],
];

function translateShot(text) {
  return SHOT_PHRASES.reduce((s, [re, to]) => s.replace(re, to), text);
}

const CARD_REASON = {
  ' for a bad foul': ' por falta fuerte',
  ' for hand ball': ' por mano',
  ' for dangerous play': ' por juego peligroso',
  ' for a dive': ' por simular',
  ' for time wasting': ' por hacer tiempo',
  ' for dissent': ' por protestar',
  ' for unsporting behaviour': ' por conducta antideportiva',
};
const cardReason = (r = '') => CARD_REASON[r] ?? (r ? r : '');

const KEY_EVENT = {
  Goal: (who, min) => `Gol de ${who} · ${min}`,
  'Own Goal': (who, min) => `Autogol de ${who} · ${min}`,
  'Yellow Card': (who, min) => `Tarjeta amarilla para ${who} · ${min}`,
  'Red Card': (who, min) => `Tarjeta roja para ${who} · ${min}`,
  'Second Yellow Card': (who, min) => `Segunda amarilla para ${who} · ${min}`,
  Substitution: (who, min) => `Cambio: ${who} · ${min}`,
  'Penalty - Scored': (who, min) => `Gol de penal de ${who} · ${min}`,
  'Penalty - Missed': (who, min) => `Penal fallado por ${who} · ${min}`,
  'Penalty - Saved': (who, min) => `Penal atajado a ${who} · ${min}`,
};

const VAR_DECISION = [
  [/^No Goal\b/, 'no es gol'],
  [/^Goal\b/, 'es gol'],
  [/^No Penalty\b/, 'no es penal'],
  [/^Penalty\b/, 'es penal'],
  [/^Card upgraded\b/, 'se cambia la tarjeta a'],
  [/^No Red Card\b/, 'no es roja'],
  [/^Red Card\b/, 'es roja'],
];

// Frases completas: [patrón, traducción]
const SENTENCES = [
  // Eventos clave resumidos: "Vinicius Mello (Al Jazira Club) Goal at 44'"
  [/^(.+? \(.+?\)) (Goal|Own Goal|Yellow Card|Red Card|Second Yellow Card|Substitution|Penalty - Scored|Penalty - Missed|Penalty - Saved) at (.+)$/,
    (_, who, kind, min) => KEY_EVENT[kind](who, min)],
  [/^Goal! (.+?)\. (.+)$/, (_, score, rest) => `¡Gol! ${scoreline(score)}. ${translateShot(rest)}`],
  [/^Attempt missed\. (.+)$/, (_, rest) => `Remate desviado. ${translateShot(rest)}`],
  [/^Attempt blocked\. (.+)$/, (_, rest) => `Remate bloqueado. ${translateShot(rest)}`],
  [/^Attempt saved\. (.+)$/, (_, rest) => `Remate atajado. ${translateShot(rest)}`],
  [/^Penalty missed! (.+)$/, (_, rest) => `¡Penal fallado! ${translateShot(rest)}`],
  [/^Penalty saved! (.+)$/, (_, rest) => `¡Penal atajado! ${translateShot(rest)}`],
  [/^Corner, (.+?)\. Conceded by (.+?)\.$/, (_, team, who) => `Córner para ${team}. Lo concede ${who}.`],
  [/^Foul by (.+?)\.$/, (_, who) => `Falta de ${who}.`],
  [/^(.+?) wins a free kick in the defensive half\.$/, (_, who) => `${who} recibe falta en campo propio.`],
  [/^(.+?) wins a free kick in the attacking half\.$/, (_, who) => `${who} recibe falta en campo rival.`],
  [/^(.+?) wins a free kick on the (right|left) wing\.$/, (_, who, s) => `${who} recibe falta por la banda ${SIDE[s]}.`],
  [/^(.+?) wins a free kick\.$/, (_, who) => `${who} recibe falta.`],
  [/^Hand ?ball by (.+?)\.$/, (_, who) => `Mano de ${who}.`],
  [/^(.+? \(.+?\)) hits the (bar|left post|right post|post) with (?:a |an )?(.+)$/, (_, who, target, rest) => {
    const where = { bar: 'el travesaño', 'left post': 'el palo izquierdo', 'right post': 'el palo derecho', post: 'el palo' }[target];
    return `${who} da en ${where} con un ${translateShot(rest)}`;
  }],
  [/^(.+?) has gone down, but the referee deems it simulation\.$/, (_, who) => `${who} se deja caer, pero el árbitro lo considera simulación.`],
  [/^Dangerous play by (.+?)\.$/, (_, who) => `Juego peligroso de ${who}.`],
  [/^Back pass by (.+?)\.$/, (_, who) => `Cesión al arquero de ${who}: tiro libre indirecto.`],
  [/^Substitution, (.+?)\. (.+?) replaces (.+?)( because of an injury)?\.$/,
    (_, team, inP, outP, inj) => `Cambio en ${team}: entra ${inP} por ${outP}${inj ? ' (lesión)' : ''}.`],
  [/^Offside, (.+?)\. (.+?) is caught offside\.$/, (_, team, who) => `Fuera de juego de ${team}: ${who} estaba adelantado.`],
  [/^(.+?) is shown the yellow card( for .+?)?\.$/, (_, who, r) => `Tarjeta amarilla para ${who}${cardReason(r)}.`],
  [/^(.+?) is shown the red card( for .+?)?\.$/, (_, who, r) => `Tarjeta roja para ${who}${cardReason(r)}.`],
  [/^Second yellow card to (.+?)( for .+?)?\.$/, (_, who, r) => `Segunda amarilla y expulsión para ${who}${cardReason(r)}.`],
  [/^Penalty (.+?)\. (.+?) draws a foul in the penalty area\.$/, (_, team, who) => `Penal para ${team}: le cometen falta a ${who} en el área.`],
  [/^Penalty conceded by (.+?) after a foul in the penalty area\.$/, (_, who) => `Penal cometido por ${who}.`],
  [/^Penalty conceded by (.+?) with a hand ?ball in the penalty area\.$/, (_, who) => `Penal por mano de ${who}.`],
  [/^Own Goal by (.+?), (.+?)\. (.+?)\.$/, (_, who, team, score) => `Autogol de ${who} (${team}). ${scoreline(score)}.`],
  [/^GOAL OVERTURNED BY VAR: (.+?) scores but the goal is ruled out after a VAR review\.$/,
    (_, who) => `GOL ANULADO POR EL VAR: no vale el gol de ${who} tras la revisión.`],
  [/^VAR Decision: (.+)$/, (_, rest) => {
    const hit = VAR_DECISION.find(([re]) => re.test(rest));
    return `Decisión del VAR: ${hit ? rest.replace(hit[0], hit[1]) : rest}`;
  }],
  [/^Delay in match because of an injury (.+?)\.$/, (_, who) => `Partido detenido por lesión de ${who}.`],
  [/^Delay in match \((.+?)\)\.$/, (_, team) => `Partido detenido (${team}).`],
  [/^Delay in match\.$/, () => 'Partido detenido.'],
  [/^Delay over\. They are ready to continue\.$/, () => 'Se reanuda el partido.'],
  [/^Lineups are announced and players are warming up\.$/, () => 'Alineaciones confirmadas: los jugadores calientan.'],
  [/^(First|Second) Half begins\.$/, (_, h) => `Comienza el ${HALF[h]} tiempo.`],
  [/^(First|Second) Half begins (.+?)\.$/, (_, h, score) => `Comienza el ${HALF[h]} tiempo: ${scoreline(score)}.`],
  [/^(First|Second) Half ends, (.+?)\.$/, (_, h, score) => `Termina el ${HALF[h]} tiempo: ${scoreline(score)}.`],
  [/^(First|Second) Half Extra Time begins(?:,? (.+?))?\.$/, (_, h, score) => `Comienza la ${h === 'First' ? 'primera' : 'segunda'} parte de la prórroga${score ? `: ${scoreline(score)}` : ''}.`],
  [/^(First|Second) Half Extra Time ends, (.+?)\.$/, (_, h, score) => `Termina la ${h === 'First' ? 'primera' : 'segunda'} parte de la prórroga: ${scoreline(score)}.`],
  [/^Penalty Shootout begins(?:,? (.+?))?\.$/, () => 'Comienza la tanda de penales.'],
  [/^Penalty Shootout ends, (.+?)\.$/, (_, score) => `Termina la tanda de penales: ${scoreline(score)}.`],
  [/^Match ends, (.+?)\.$/, (_, score) => `Final del partido: ${scoreline(score)}.`],
  [/^Fourth official has announced (\d+) minutes? of added time\.$/,
    (_, n) => `El cuarto árbitro anuncia ${n} ${n === '1' ? 'minuto' : 'minutos'} de descuento.`],
  [/^Assisted by (.+)$/, (_, rest) => translateShot(`Assisted by ${rest}`)],
];

/** Separa en frases sin cortar en iniciales ("J. Smith") ni en abreviaturas. */
function splitSentences(text) {
  const parts = [];
  let start = 0;
  const re = /\.\s+(?=[A-ZÁÉÍÓÚÑ¡¿])/g;
  let m;
  while ((m = re.exec(text))) {
    const before = text.slice(start, m.index);
    // Una sola letra antes del punto = inicial de un nombre: no es fin de frase
    if (/(^|\s)[A-Z]$/.test(before)) continue;
    parts.push(text.slice(start, m.index + 1));
    start = m.index + m[0].length;
  }
  parts.push(text.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}

function translateSentence(s) {
  for (const [re, to] of SENTENCES) {
    const m = s.match(re);
    if (m) return to(...m);
  }
  return s;
}

const cache = new Map();

/** Traduce un texto del relato. Si no reconoce una frase, la deja en inglés. */
export function translateCommentary(text) {
  if (!text || typeof text !== 'string') return text;
  if (cache.has(text)) return cache.get(text);
  // Las frases de un "Goal!" o "Attempt ..." se traducen juntas (el remate sigue en la siguiente)
  const whole = translateSentence(text);
  const out = whole !== text ? whole : splitSentences(text).map(translateSentence).join(' ');
  if (cache.size > 2000) cache.clear();
  cache.set(text, out);
  return out;
}

