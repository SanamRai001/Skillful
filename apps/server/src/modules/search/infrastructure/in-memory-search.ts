import type {
  DocumentKind,
  DocumentRef,
  DocumentSummary,
  Embedder,
  IndexedDocument,
  SearchDeps,
  SearchIndex,
} from '../application/ports.ts';

const keyOf = (kind: DocumentKind, slug: string): string => `${kind}:${slug}`;

const STOP_WORDS = new Set([
  'a',
  'about',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'by',
  'can',
  'do',
  'does',
  'for',
  'from',
  'help',
  'how',
  'i',
  'in',
  'into',
  'is',
  'it',
  'me',
  'my',
  'of',
  'on',
  'or',
  'that',
  'the',
  'this',
  'to',
  'use',
  'using',
  'when',
  'with',
]);

const TOKEN_RE = /[\p{L}\p{N}]+/gu;

function extractTokens(text: string): string[] {
  return text.toLowerCase().match(TOKEN_RE) ?? [];
}

/** Lightweight English suffix stemmer for local full-text matching. */
function stem(token: string): string {
  if (token.length <= 3 || !/^[a-z]+$/.test(token)) return token;
  let w = token;
  if (w.endsWith('ies') && w.length >= 5) {
    w = `${w.slice(0, -3)}y`;
  } else if (w.endsWith('ied') && w.length >= 5) {
    w = `${w.slice(0, -3)}y`;
  } else if (w.endsWith('ing') && w.length >= 6) {
    w = w.slice(0, -3);
    if (w.length >= 3 && w.at(-1) === w.at(-2)) w = w.slice(0, -1);
  } else if (w.endsWith('ed') && w.length >= 5) {
    w = w.slice(0, -2);
    if (w.length >= 3 && w.at(-1) === w.at(-2)) w = w.slice(0, -1);
  } else if (w.endsWith('es') && w.length >= 5 && /(?:sh|ch|x|z|s)es$/.test(w)) {
    w = w.slice(0, -2);
  } else if (w.endsWith('s') && !w.endsWith('ss') && w.length >= 4) {
    w = w.slice(0, -1);
  }
  return w;
}

/** True when a and b are within Damerau-Levenshtein distance 1 (single insert/delete/sub/swap). */
function withinEditDistanceOne(a: string, b: string): boolean {
  const lenA = a.length;
  const lenB = b.length;
  if (Math.abs(lenA - lenB) > 1) return false;
  if (a === b) return true;

  let i = 0;
  let j = 0;
  let edits = 0;

  while (i < lenA && j < lenB) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    edits++;
    if (edits > 1) return false;

    if (lenA === lenB) {
      // Check adjacent transposition (e.g. "reveiw" vs "review")
      if (i + 1 < lenA && a[i] === b[j + 1] && a[i + 1] === b[j]) {
        i += 2;
        j += 2;
      } else {
        i++;
        j++;
      }
    } else if (lenA > lenB) {
      i++;
    } else {
      j++;
    }
  }
  if (i < lenA || j < lenB) edits++;
  return edits <= 1;
}

type PreparedField = {
  raw: string;
  tokens: string[];
  stems: string[];
  tokenCounts: Map<string, number>;
  stemCounts: Map<string, number>;
};

function prepareField(text: string): PreparedField {
  const raw = text.toLowerCase();
  const tokens = extractTokens(raw);
  const stems = tokens.map(stem);
  const tokenCounts = new Map<string, number>();
  const stemCounts = new Map<string, number>();
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    const s = stems[i]!;
    tokenCounts.set(t, (tokenCounts.get(t) ?? 0) + 1);
    stemCounts.set(s, (stemCounts.get(s) ?? 0) + 1);
  }
  return { raw, tokens, stems, tokenCounts, stemCounts };
}

type PreparedDoc = {
  doc: IndexedDocument;
  slug: PreparedField;
  name: PreparedField;
  description: PreparedField;
  body: PreparedField;
};

function prepareDoc(doc: IndexedDocument): PreparedDoc {
  return {
    doc,
    slug: prepareField(doc.slug),
    name: prepareField(doc.name),
    description: prepareField(doc.description),
    body: prepareField(doc.body),
  };
}

function tokenizeQuery(query: string): { terms: string[]; phrase: string } {
  const rawTokens = extractTokens(query);
  if (rawTokens.length === 0) return { terms: [], phrase: '' };
  const meaningful = rawTokens.filter((t) => !STOP_WORDS.has(t));
  const selected = meaningful.length > 0 ? meaningful : rawTokens;
  const deduped = [...new Set(selected)];
  return { terms: deduped, phrase: rawTokens.join(' ') };
}

/**
 * Match strength for a single query term against a field (0 = no match).
 * Exact > stem/prefix > substring > single-edit typo.
 */
function matchField(field: PreparedField, term: string, termStem: string): number {
  const exactCount = field.tokenCounts.get(term);
  if (exactCount !== undefined) {
    return 1.0 * (1 + Math.log1p(exactCount - 1) * 0.35);
  }

  const stemCount = field.stemCounts.get(termStem);
  if (stemCount !== undefined) {
    return 0.82 * (1 + Math.log1p(stemCount - 1) * 0.3);
  }

  // Prefix match for terms >= 3 chars (e.g. "deploy" -> "deployment", "auth" -> "authentication")
  if (term.length >= 3) {
    let prefixHits = 0;
    for (const tok of field.tokens) {
      if (tok.startsWith(term) || (termStem.length >= 3 && tok.startsWith(termStem))) {
        prefixHits++;
      }
    }
    if (prefixHits > 0) {
      return 0.72 * (1 + Math.log1p(prefixHits - 1) * 0.25);
    }
  }

  // Substring match for longer terms (e.g. "sql" in "postgresql")
  if (term.length >= 3 && field.raw.includes(term)) {
    return 0.58;
  }

  // Single-edit typo tolerance for words >= 5 chars
  if (term.length >= 5) {
    for (const tok of field.tokenCounts.keys()) {
      if (tok.length >= 4 && withinEditDistanceOne(term, tok)) {
        return 0.45;
      }
    }
  }

  return 0;
}

const FIELD_WEIGHTS = {
  slug: 6,
  name: 5,
  description: 3.5,
  body: 1.5,
} as const;

function scorePrepared(prepared: PreparedDoc, terms: string[], phrase: string): number {
  if (terms.length === 0) return 0;

  let rawScore = 0;
  let matchedTerms = 0;
  let strongMatches = 0;

  for (const term of terms) {
    const termStem = stem(term);
    const sSlug = matchField(prepared.slug, term, termStem);
    const sName = matchField(prepared.name, term, termStem);
    const sDesc = matchField(prepared.description, term, termStem);
    const sBody = matchField(prepared.body, term, termStem);

    const best = Math.max(sSlug, sName, sDesc, sBody);
    if (best > 0) {
      matchedTerms++;
      if (best >= 0.58) strongMatches++;
      rawScore +=
        sSlug * FIELD_WEIGHTS.slug +
        sName * FIELD_WEIGHTS.name +
        sDesc * FIELD_WEIGHTS.description +
        sBody * FIELD_WEIGHTS.body;
    }
  }

  if (matchedTerms === 0) return 0;

  // For multi-word queries, require at least one solid (non-typo) match unless majority matched.
  if (terms.length >= 2 && strongMatches === 0 && matchedTerms < terms.length) {
    return 0;
  }

  const coverage = matchedTerms / terms.length;
  let total = rawScore * coverage ** 1.5;

  // Reward full term coverage and consecutive phrase matches.
  if (matchedTerms === terms.length && terms.length >= 2) {
    total += 2.5;
  }
  if (phrase.length >= 4) {
    const slugNormalized = prepared.slug.tokens.join(' ');
    if (slugNormalized === phrase) {
      total += 8;
    } else if (
      prepared.name.raw.includes(phrase) ||
      prepared.description.raw.includes(phrase) ||
      slugNormalized.includes(phrase)
    ) {
      total += 3;
    } else if (prepared.body.raw.includes(phrase)) {
      total += 1.25;
    }
  }

  return total;
}

class MemSearchIndex implements SearchIndex {
  private readonly docs = new Map<string, PreparedDoc>();

  async upsert(doc: IndexedDocument): Promise<void> {
    this.docs.set(keyOf(doc.kind, doc.slug), prepareDoc(doc));
  }

  async remove(kind: DocumentKind, slug: string): Promise<void> {
    this.docs.delete(keyOf(kind, slug));
  }

  async slugs(kind: DocumentKind): Promise<string[]> {
    return [...this.docs.values()]
      .filter((entry) => entry.doc.kind === kind)
      .map((entry) => entry.doc.slug)
      .toSorted();
  }

  async slugsWithoutEmbedding(_limit: number): Promise<DocumentRef[]> {
    return [];
  }

  async markEmbedFailed(_kind: DocumentKind, _slug: string): Promise<void> {
    return;
  }

  async ftsCandidates(
    kind: DocumentKind,
    query: string,
    limit: number,
    folders: string[] | null,
  ): Promise<string[]> {
    const { terms, phrase } = tokenizeQuery(query);
    if (terms.length === 0) return [];
    const allowedFolders = folders ? new Set(folders) : null;
    return [...this.docs.values()]
      .filter(
        (entry) =>
          entry.doc.kind === kind && (!allowedFolders || allowedFolders.has(entry.doc.folder)),
      )
      .map((entry) => ({
        slug: entry.doc.slug,
        score: scorePrepared(entry, terms, phrase),
      }))
      .filter((x) => x.score > 0)
      .toSorted((a, b) => b.score - a.score || a.slug.localeCompare(b.slug))
      .slice(0, limit)
      .map((x) => x.slug);
  }

  async vectorCandidates(
    _kind: DocumentKind,
    _embedding: number[],
    _limit: number,
    _minSimilarity: number,
    _folders: string[] | null,
  ): Promise<string[]> {
    return [];
  }

  async summaries(kind: DocumentKind, slugs: string[]): Promise<DocumentSummary[]> {
    const result: DocumentSummary[] = [];
    for (const slug of slugs) {
      const entry = this.docs.get(keyOf(kind, slug));
      if (entry) {
        result.push({
          slug: entry.doc.slug,
          name: entry.doc.name,
          description: entry.doc.description,
          folder: entry.doc.folder,
        });
      }
    }
    return result;
  }
}

/** Disabled embedder for preview/in-memory mode: search cleanly falls back to full-text. */
export class DisabledEmbedder implements Embedder {
  readonly dimensions = 384 as const;

  async embedPassages(_texts: string[]): Promise<number[][]> {
    return [];
  }

  async embedQuery(_text: string): Promise<number[]> {
    return [];
  }

  async ready(): Promise<boolean> {
    return false;
  }
}

export function createInMemorySearch(): Pick<SearchDeps, 'index'> {
  return { index: new MemSearchIndex() };
}
