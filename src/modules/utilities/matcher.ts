export interface LostFoundCandidate {
  id: string;
  reporterId: string;
  kind: 'LOST' | 'FOUND';
  title: string;
  description: string;
  category: string;
  buildingId: string | null;
  occurredAt: Date;
}

const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'in',
  'on',
  'at',
  'near',
  'my',
  'lost',
  'found',
  'item',
  'with',
  'and',
  'or',
  'of',
  'for',
]);

function tokenize(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  return new Set(tokens);
}

function bigrams(text: string): Set<string> {
  const normalized = text.toLowerCase().replace(/[^a-z0-9]/g, '');
  const set = new Set<string>();
  for (let i = 0; i < normalized.length - 1; i++) {
    set.add(normalized.slice(i, i + 2));
  }
  return set;
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const val of a) {
    if (b.has(val)) intersection++;
  }
  return intersection / (a.size + b.size - intersection);
}

/**
 * Computes a normalized match score in [0, 1] between a newly posted Lost/Found item
 * and an opposite-kind candidate report.
 */
export function computeLostFoundMatchScore(
  source: LostFoundCandidate,
  candidate: LostFoundCandidate
): number {
  if (source.kind === candidate.kind || source.reporterId === candidate.reporterId) {
    return 0;
  }

  const sourceText = `${source.title} ${source.description}`;
  const candidateText = `${candidate.title} ${candidate.description}`;

  const tokenScore = jaccardSimilarity(tokenize(sourceText), tokenize(candidateText));
  const titleBigramScore = jaccardSimilarity(bigrams(source.title), bigrams(candidate.title));
  const categoryBonus =
    source.category.trim().toLowerCase() === candidate.category.trim().toLowerCase() ? 0.2 : 0;
  const buildingBonus =
    source.buildingId && candidate.buildingId && source.buildingId === candidate.buildingId
      ? 0.15
      : 0;

  const daysApart =
    Math.abs(source.occurredAt.getTime() - candidate.occurredAt.getTime()) /
    (1000 * 60 * 60 * 24);
  const timeBonus = daysApart <= 2 ? 0.1 : daysApart <= 7 ? 0.05 : 0;

  const score = tokenScore * 0.4 + titleBigramScore * 0.25 + categoryBonus + buildingBonus + timeBonus;
  return Number(Math.min(1, score).toFixed(3));
}
