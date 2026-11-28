export function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const matrix: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0)
  );

  for (let i = 0; i <= a.length; i++) matrix[i][0] = i;
  for (let j = 0; j <= b.length; j++) matrix[0][j] = j;

  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost
      );
    }
  }

  return matrix[a.length][b.length];
}

/**
 * Returns similarity score between 0 and 1, supporting typos and partial token matches.
 */
export function computeFuzzyScore(query: string, target: string): number {
  const nq = normalizeText(query);
  const nt = normalizeText(target);
  if (!nq || !nt) return 0;
  if (nt === nq) return 1;
  if (nt.startsWith(nq)) return 0.95;
  if (nt.includes(nq)) return 0.88;

  const qTokens = nq.split(' ');
  const tTokens = nt.split(' ');

  let tokenHits = 0;
  for (const qt of qTokens) {
    let bestToken = 0;
    for (const tt of tTokens) {
      if (tt === qt) {
        bestToken = 1;
        break;
      }
      if (tt.includes(qt)) {
        bestToken = Math.max(bestToken, 0.85);
      } else {
        const dist = levenshteinDistance(qt, tt);
        const maxLen = Math.max(qt.length, tt.length);
        const sim = maxLen > 0 ? 1 - dist / maxLen : 0;
        if (sim >= 0.65) {
          bestToken = Math.max(bestToken, sim);
        }
      }
    }
    tokenHits += bestToken;
  }

  const tokenScore = tokenHits / qTokens.length;
  const overallDist = levenshteinDistance(nq, nt);
  const overallSim = 1 - overallDist / Math.max(nq.length, nt.length);

  return Math.max(tokenScore * 0.9, overallSim);
}
