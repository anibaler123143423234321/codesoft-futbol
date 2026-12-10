// Partidos de mujeres aparte y después de los de hombres.
// Dentro de cada grupo se respeta el orden recibido (hora, estado, etc.).

export const isWomenMatch = (m) => Boolean(m?.isWomen);

export function splitByGender(list = []) {
  const men = [];
  const women = [];
  for (const m of list) (isWomenMatch(m) ? women : men).push(m);
  return { men, women };
}

export function menFirst(list) {
  if (!Array.isArray(list)) return list;
  const { men, women } = splitByGender(list);
  return women.length ? men.concat(women) : list;
}

// Título del grupo de partidos de mujeres en las listas
export const WOMEN_GROUP_LABEL = 'Fútbol femenino';
