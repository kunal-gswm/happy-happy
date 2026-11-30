import type { ContentCategory, IdentityValidationStatus } from '@happy-happy/shared';

export type MatchOutcome = 'ACCEPT' | 'REJECT' | 'LOW_CONFIDENCE';

export type ArchiveContentType = 'movie' | 'series' | 'documentary' | 'short';

export interface ArchiveMatchQuery {
  title: string;
  originalTitle?: string;
  alternateTitles?: string[];
  year?: number;
  category?: ContentCategory;
  genres?: string[];
  directors?: string[];
  expectedRuntimeMinutes?: number;
  seasonNumber?: number;
  episodeNumber?: number;
}

export interface ArchiveCandidateMetadata {
  identifier: string;
  title: string;
  year?: number;
  durationSeconds?: number;
  mediatype?: string;
  subjects?: string[];
  description?: string;
  director?: string;
  creator?: string | string[];
}

export interface ArchiveMatchResult {
  outcome: MatchOutcome;
  identityStatus: IdentityValidationStatus;
  confidence: number;
  reason: string;
  matchedTitle?: string;
  matchedYear?: number;
}

export function extractYearFromTitle(raw: string): number | undefined {
  if (!raw) return undefined;
  const bracketed = raw.match(/(?:\(|\[)\s*((?:18\d{2}|19\d{2}|20[0-3]\d))\s*(?:\)|\])/);
  if (bracketed) {
    const y = Number(bracketed[1]);
    if (y >= 1888 && y <= 2035) return y;
  }
  const trailing = raw.match(/(?:^|\s|[-–:])((?:18\d{2}|19\d{2}|20[0-3]\d))$/);
  if (trailing) {
    const y = Number(trailing[1]);
    if (y >= 1888 && y <= 2035) return y;
  }
  return undefined;
}

const DISQUALIFYING_EXTRA_TOKENS = new Set([
  'trailer',
  'teaser',
  'clip',
  'clips',
  'sample',
  'preview',
  'promo',
  'promotional',
  'making',
  'behind',
  'interview',
  'interviews',
  'review',
  'recap',
  'reaction',
  'parody',
  'spoof',
  'remix',
  'rises',
  'returns',
  'reloaded',
  'revolutions',
  'resurrections',
  'forever',
  'begins',
  'part',
  'ii',
  'iii',
  'iv',
  'v',
  '2',
  '3',
  '4',
  '5',
  'documentary',
]);

const LEADING_ARTICLES = new Set(['the', 'a', 'an']);

export function normalizeArchiveTitle(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\(\s*(?:19|20)\d{2}\s*\)|\[\s*(?:19|20)\d{2}\s*\]/g, ' ')
    .replace(/&/g, ' and ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(normalized: string): string[] {
  return normalized ? normalized.split(' ').filter(Boolean) : [];
}

function stripLeadingArticle(tokens: string[]): string[] {
  if (tokens.length > 1 && LEADING_ARTICLES.has(tokens[0]!)) {
    return tokens.slice(1);
  }
  return tokens;
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i]![0] = i;
  for (let j = 0; j <= n; j++) dp[0]![j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i]![j] = Math.min(dp[i - 1]![j]! + 1, dp[i]![j - 1]! + 1, dp[i - 1]![j - 1]! + cost);
    }
  }
  return dp[m]![n]!;
}

export function inferArchiveContentType(query: ArchiveMatchQuery): ArchiveContentType {
  const genreSet = new Set((query.genres || []).map((g) => g.toLowerCase()));
  if (genreSet.has('short') || (query.expectedRuntimeMinutes && query.expectedRuntimeMinutes <= 40 && query.category === 'movie')) {
    return 'short';
  }
  if (query.category === 'documentary' || genreSet.has('documentary')) {
    return 'documentary';
  }
  if (query.category === 'series' || query.seasonNumber !== undefined || query.episodeNumber !== undefined) {
    return 'series';
  }
  return 'movie';
}

export function evaluateTitleSimilarity(
  queryTitle: string,
  candidateTitle: string
): { score: number; outcome: MatchOutcome; reason: string } {
  const nq = normalizeArchiveTitle(queryTitle);
  const nc = normalizeArchiveTitle(candidateTitle);
  if (!nq || !nc) {
    return { score: 0, outcome: 'REJECT', reason: 'Empty title' };
  }

  if (nq === nc) {
    return { score: 1.0, outcome: 'ACCEPT', reason: 'Exact normalized title match' };
  }

  const qTokens = tokenize(nq);
  const cTokens = tokenize(nc);
  const qNoArt = stripLeadingArticle(qTokens);
  const cNoArt = stripLeadingArticle(cTokens);

  if (qNoArt.join(' ') === cNoArt.join(' ')) {
    return { score: 0.96, outcome: 'ACCEPT', reason: 'Exact title match (article-normalized)' };
  }

  const qSet = new Set(qNoArt);
  const cSet = new Set(cNoArt);

  // Any extra token in candidate that is not in query must be inspected strictly
  const extraCandidateTokens = cNoArt.filter((t) => !qSet.has(t));
  const missingQueryTokens = qNoArt.filter((t) => !cSet.has(t));

  // If candidate repeats query words (e.g. "Dishoom Dishoom Diabetes") or adds disqualifying tokens
  if (cNoArt.length > qNoArt.length) {
    for (const extra of extraCandidateTokens) {
      if (DISQUALIFYING_EXTRA_TOKENS.has(extra)) {
        return {
          score: 0.25,
          outcome: 'REJECT',
          reason: `Disqualifying extra token "${extra}" in candidate title "${candidateTitle}"`,
        };
      }
    }
    // Single-word or short queries must NOT match multi-word unrelated titles (e.g., Dishoom -> Dishoom Dishoom Diabetes)
    const tokenRatio = qNoArt.length / cNoArt.length;
    if (tokenRatio < 0.75) {
      return {
        score: tokenRatio,
        outcome: 'REJECT',
        reason: `Candidate title "${candidateTitle}" contains extra unrequested words`,
      };
    }
  }

  // Symmetric token Jaccard
  const intersection = [...qSet].filter((t) => cSet.has(t)).length;
  const union = new Set([...qSet, ...cSet]).size;
  const jaccard = union > 0 ? intersection / union : 0;

  // Allow minor single-character typo only when token counts match
  if (qNoArt.length === cNoArt.length && missingQueryTokens.length <= 1 && extraCandidateTokens.length <= 1) {
    const dist = levenshtein(qNoArt.join(' '), cNoArt.join(' '));
    const maxLen = Math.max(qNoArt.join(' ').length, cNoArt.join(' ').length);
    const charSim = maxLen > 0 ? 1 - dist / maxLen : 0;
    if (charSim >= 0.88) {
      return { score: charSim, outcome: 'ACCEPT', reason: 'Close fuzzy title match' };
    }
  }

  if (jaccard >= 0.85 && missingQueryTokens.length === 0) {
    return { score: jaccard, outcome: 'LOW_CONFIDENCE', reason: `Ambiguous subtitle/variant match: "${candidateTitle}"` };
  }

  return {
    score: jaccard,
    outcome: 'REJECT',
    reason: `Title mismatch: "${queryTitle}" vs "${candidateTitle}" (score ${jaccard.toFixed(2)})`,
  };
}

export function evaluateArchiveCandidate(
  query: ArchiveMatchQuery,
  candidate: ArchiveCandidateMetadata
): ArchiveMatchResult {
  const candidateTitles = [query.title, query.originalTitle, ...(query.alternateTitles || [])].filter(
    (t): t is string => Boolean(t && t.trim())
  );

  let bestTitle = evaluateTitleSimilarity(query.title, candidate.title);
  let matchedTitle = query.title;
  for (const alt of candidateTitles.slice(1)) {
    const res = evaluateTitleSimilarity(alt, candidate.title);
    if (res.score > bestTitle.score) {
      bestTitle = res;
      matchedTitle = alt;
    }
  }

  if (bestTitle.outcome === 'REJECT') {
    return {
      outcome: 'REJECT',
      identityStatus: 'REJECTED',
      confidence: bestTitle.score,
      reason: bestTitle.reason,
    };
  }

  // Reject obvious trailer/clip/sample items by subject or title keywords unless query asked for them
  const combinedMetaText = normalizeArchiveTitle(
    [candidate.title, ...(candidate.subjects || [])].join(' ')
  );
  const queryNorm = normalizeArchiveTitle(matchedTitle);
  for (const kw of ['trailer', 'teaser', 'sample', 'preview']) {
    if (combinedMetaText.includes(kw) && !queryNorm.includes(kw)) {
      return {
        outcome: 'REJECT',
        identityStatus: 'REJECTED',
        confidence: 0.1,
        reason: `Candidate appears to be a ${kw}, not the full title`,
      };
    }
  }

  // Release year validation (never accept missing year as verified for movies/adaptations)
  const validQueryYear =
    query.year && Number.isFinite(query.year) && query.year >= 1888 && query.year <= 2035
      ? query.year
      : undefined;
  const extractedTitleYear = extractYearFromTitle(candidate.title);
  const effectiveCandidateYear =
    candidate.year && Number.isFinite(candidate.year) && candidate.year >= 1888 && candidate.year <= 2035
      ? candidate.year
      : extractedTitleYear;

  let confidence = bestTitle.score;
  const contentType = inferArchiveContentType(query);

  if (validQueryYear && effectiveCandidateYear) {
    const diff = Math.abs(validQueryYear - effectiveCandidateYear);
    if (diff > 2) {
      return {
        outcome: 'REJECT',
        identityStatus: 'REJECTED',
        confidence: 0.15,
        reason: `Release year mismatch: expected ${validQueryYear}, got ${effectiveCandidateYear}`,
        matchedYear: effectiveCandidateYear,
      };
    }
  } else if (validQueryYear && !effectiveCandidateYear) {
    return {
      outcome: 'LOW_CONFIDENCE',
      identityStatus: 'POSSIBLE_MATCH',
      confidence: Math.min(confidence, 0.7),
      reason: `Missing candidate release year; cannot verify version match against ${validQueryYear}`,
      matchedTitle,
    };
  } else if (!validQueryYear && effectiveCandidateYear && contentType === 'movie') {
    return {
      outcome: 'LOW_CONFIDENCE',
      identityStatus: 'POSSIBLE_MATCH',
      confidence: Math.min(confidence, 0.72),
      reason: `Missing requested release year; cannot confirm adaptation (${effectiveCandidateYear})`,
      matchedTitle,
      matchedYear: effectiveCandidateYear,
    };
  }

  // Media-type-aware runtime validation
  const dur = candidate.durationSeconds;

  if (dur === undefined || !Number.isFinite(dur) || dur <= 0) {
    return {
      outcome: 'LOW_CONFIDENCE',
      identityStatus: 'POSSIBLE_MATCH',
      confidence: Math.min(confidence, 0.72),
      reason: 'Missing runtime metadata; cannot verify full-length match',
      matchedTitle,
      matchedYear: effectiveCandidateYear,
    };
  }

  if (contentType === 'movie') {
    if (dur < 40 * 60) {
      return {
        outcome: 'REJECT',
        identityStatus: 'REJECTED',
        confidence: 0.15,
        reason: `Runtime ${(dur / 60).toFixed(1)}m is too short for a feature film (minimum 40m)`,
        matchedYear: effectiveCandidateYear,
      };
    }
    if (query.expectedRuntimeMinutes && dur < query.expectedRuntimeMinutes * 60 * 0.55) {
      return {
        outcome: 'REJECT',
        identityStatus: 'REJECTED',
        confidence: 0.2,
        reason: `Runtime ${(dur / 60).toFixed(1)}m contradicts expected ${query.expectedRuntimeMinutes}m`,
        matchedYear: effectiveCandidateYear,
      };
    }
  } else if (contentType === 'documentary') {
    if (dur < 15 * 60) {
      return {
        outcome: 'REJECT',
        identityStatus: 'REJECTED',
        confidence: 0.2,
        reason: `Runtime ${(dur / 60).toFixed(1)}m is too short for a documentary`,
        matchedYear: effectiveCandidateYear,
      };
    }
  } else if (contentType === 'short') {
    if (dur < 30 || dur > 60 * 60) {
      return {
        outcome: 'REJECT',
        identityStatus: 'REJECTED',
        confidence: 0.2,
        reason: `Runtime ${(dur / 60).toFixed(1)}m is outside plausible short-film range`,
        matchedYear: effectiveCandidateYear,
      };
    }
  } else if (contentType === 'series') {
    if (dur < 10 * 60) {
      return {
        outcome: 'REJECT',
        identityStatus: 'REJECTED',
        confidence: 0.2,
        reason: `Runtime ${(dur / 60).toFixed(1)}m is too short for a TV episode`,
        matchedYear: effectiveCandidateYear,
      };
    }
  }

  if (bestTitle.outcome === 'LOW_CONFIDENCE' || confidence < 0.85) {
    return {
      outcome: 'LOW_CONFIDENCE',
      identityStatus: 'POSSIBLE_MATCH',
      confidence,
      reason: bestTitle.outcome === 'LOW_CONFIDENCE' ? bestTitle.reason : 'Insufficient metadata confidence',
      matchedTitle,
      matchedYear: effectiveCandidateYear,
    };
  }

  return {
    outcome: 'ACCEPT',
    identityStatus: 'VERIFIED_MATCH',
    confidence: Math.min(1, confidence),
    reason: bestTitle.reason,
    matchedTitle,
    matchedYear: effectiveCandidateYear,
  };
}
