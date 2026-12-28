/** Fisher-Yates sin modificar las listas compartidas con otras salas. */
export function fisherYatesShuffle<T>(array: readonly T[], random = Math.random): T[] {
  const result = [...array];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
