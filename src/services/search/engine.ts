import type { Resource } from '@/types'
import { CONCEPTS, STOPWORDS } from './concepts'

/**
 * Retrieval for the catalogue.
 *
 * What this replaces: a match was every query term appearing as a *substring*
 * of one joined string, and any term that did not appear excluded the record
 * entirely. That is unforgiving in exactly the way students are not. "How do
 * buildings resist earthquakes" returned nothing, because "how" appears in no
 * record. "Structures" missed "Structural". One typo returned an empty page.
 *
 * What it does instead, in descending confidence:
 *
 *   exact      the word is there                      full weight
 *   prefix     "structur" in "structural"             0.8
 *   stem       "structures" and "structural" agree    0.7
 *   concept    "earthquake" reaches "structural"      0.45  (see concepts.ts)
 *   fuzzy      "chemsitry" reaches "chemistry"        0.35
 *
 * Matching is OR, not AND, with a bonus for covering more of the query — so a
 * record answering the whole question beats one answering a word of it, but a
 * partial answer still appears rather than nothing at all.
 *
 * It is not semantic. A curated concept map is a hand-built list, and it is
 * honest about that: when embeddings arrive they slot in as another signal in
 * `score`, and everything here stays as the offline fallback.
 */

export interface Scored {
  resource: Resource
  score: number
  /** True when nothing matched confidently and this is a near miss. */
  loose: boolean
}

/** Field weights: where a word appears matters more than how often. */
const WEIGHTS = {
  title: 10,
  subjects: 6,
  authors: 5,
  abstract: 2,
  other: 1,
} as const

const MATCH = {
  exact: 1,
  prefix: 0.8,
  stem: 0.7,
  concept: 0.45,
  fuzzy: 0.35,
} as const

/** Anything at or below this came only from a concept or a typo guess. */
const CONFIDENT_SCORE = MATCH.concept * WEIGHTS.subjects

export function normalise(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function tokenise(text: string): string[] {
  return normalise(text).split(' ').filter(Boolean)
}

/**
 * A deliberately timid stemmer.
 *
 * Enough to make "structures"/"structural" and "mining"/"mine" meet, and not
 * so clever that it merges words a librarian would not. Real stemming belongs
 * with real search infrastructure.
 */
export function stem(token: string): string {
  if (token.length < 5) return token
  for (const suffix of ['ational', 'ities', 'ing', 'ies', 'ed', 'es', 'al', 's']) {
    if (token.length - suffix.length >= 4 && token.endsWith(suffix)) {
      return token.slice(0, -suffix.length)
    }
  }
  return token
}

/**
 * Edit distance counting an adjacent transposition as one mistake.
 *
 * Plain Levenshtein scores "chemsitry" two edits away from "chemistry",
 * because swapping a pair costs a substitution each way — so the single most
 * common typing error is the one it is worst at forgiving. This is the
 * restricted Damerau variant, which treats the swap as one. Stops early once
 * the distance passes `limit`.
 */
export function editDistance(a: string, b: string, limit = 2): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1

  let twoBack: number[] = []
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)

  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let value = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, twoBack[j - 2] + 1)
      }
      current[j] = value
      best = Math.min(best, value)
    }
    if (best > limit) return limit + 1
    twoBack = previous
    previous = current
  }
  return previous[b.length]
}

interface Field {
  tokens: string[]
  stems: Set<string>
  weight: number
}

function fieldsOf(resource: Resource): Field[] {
  const make = (text: string, weight: number): Field => {
    const tokens = tokenise(text)
    return { tokens, stems: new Set(tokens.map(stem)), weight }
  }
  return [
    make(resource.title, WEIGHTS.title),
    make(resource.subjects.join(' '), WEIGHTS.subjects),
    make(resource.authors.join(' '), WEIGHTS.authors),
    make(resource.abstract ?? '', WEIGHTS.abstract),
    make([resource.publisher, resource.isbn, resource.callNumber, resource.location].filter(Boolean).join(' '), WEIGHTS.other),
  ]
}

/** The best match one query token achieves against one field, 0 when none. */
function matchField(token: string, field: Field, expansions: string[]): number {
  if (!field.tokens.length) return 0
  if (field.tokens.includes(token)) return MATCH.exact

  if (token.length >= 4 && field.tokens.some((candidate) => candidate.startsWith(token))) {
    return MATCH.prefix
  }
  if (field.stems.has(stem(token))) return MATCH.stem

  for (const expansion of expansions) {
    if (field.tokens.includes(expansion) || field.stems.has(stem(expansion))) return MATCH.concept
  }

  // Typos last, and only for words long enough that a near miss means something.
  if (token.length >= 5) {
    for (const candidate of field.tokens) {
      if (Math.abs(candidate.length - token.length) <= 1 && editDistance(token, candidate, 1) <= 1) {
        return MATCH.fuzzy
      }
    }
  }
  return 0
}

export interface RankOptions {
  /** Return near misses when nothing matches confidently. Default true. */
  relax?: boolean
}

/**
 * Rank a catalogue against a query.
 *
 * An empty query ranks nothing and returns every record untouched, which is
 * what "browse everything" means.
 */
export function rank(resources: Resource[], query: string, options: RankOptions = {}): Scored[] {
  const all = tokenise(query)
  const tokens = all.filter((token) => !STOPWORDS.has(token))
  // A query of nothing but stopwords is still a question; use what was typed.
  const effective = tokens.length ? tokens : all

  if (!effective.length) {
    return resources.map((resource) => ({ resource, score: 0, loose: false }))
  }

  const expansions = new Map(
    effective.map((token) => [token, CONCEPTS[token] ?? CONCEPTS[stem(token)] ?? []]),
  )

  const scored = resources.map((resource) => {
    const fields = fieldsOf(resource)
    let total = 0
    let covered = 0

    for (const token of effective) {
      let best = 0
      for (const field of fields) {
        const strength = matchField(token, field, expansions.get(token) ?? [])
        if (strength > 0) best = Math.max(best, strength * field.weight)
      }
      if (best > 0) {
        total += best
        covered += 1
      }
    }

    if (!covered) return { resource, score: 0, loose: true }

    // Answering more of the question counts for more than matching one word
    // loudly: ×1 for a quarter of the query, up to ×2 for all of it.
    const coverage = covered / effective.length
    return { resource, score: total * (1 + coverage), loose: total <= CONFIDENT_SCORE }
  })

  const confident = scored.filter((entry) => entry.score > 0 && !entry.loose)
  if (confident.length) return confident

  // Nothing landed confidently. An empty page tells a student their library
  // has nothing on the subject, which is usually a lie — so offer the near
  // misses, flagged, rather than nothing.
  if (options.relax === false) return []
  return scored.filter((entry) => entry.score > 0).map((entry) => ({ ...entry, loose: true }))
}
