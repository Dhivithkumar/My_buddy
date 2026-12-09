import type { ScoreComponentBreakdown } from './types';

/**
 * Formats a neutral ranking explanation string without forbidden probability claims.
 */
export function buildLeadScoreSummaryText(
  displayedTotal: number,
  weightsVersion: string,
  components: readonly ScoreComponentBreakdown[],
): string {
  const sorted = [...components].sort((a, b) => b.contribution - a.contribution);
  const topTwo = sorted
    .filter((c) => c.contribution > 0)
    .slice(0, 2)
    .map((c) => `${c.label}: ${c.contribution.toFixed(1)}/${c.weight}`);

  const drivers = topTwo.length > 0 ? topTwo.join(', ') : 'no positive components';
  return `Sort score ${displayedTotal}/100 (${weightsVersion}; ranking signal, not purchase probability). Top drivers: ${drivers}.`;
}
