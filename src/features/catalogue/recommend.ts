import type { Resource } from '@/types'

/**
 * "Because you borrowed…" — recommendations without a model.
 *
 * Deliberately not an LLM. Everything needed is already on the device: what
 * the member borrowed, saved and opened, and the subjects and authors of
 * every record. Content similarity over that is instant, free, works with no
 * connection, and — the part that matters most in a library — can be
 * explained. A student who asks why a book appeared gets "because you
 * borrowed Structural Analysis", not a shrug.
 *
 * A model would cost money per view to do this worse. Where a model genuinely
 * beats keyword matching is retrieval over text the catalogue does not
 * literally contain; that is search, not this.
 */

export interface Recommendation {
  resource: Resource
  /** Shown to the member, so the suggestion is never unexplained. */
  reason: string
  score: number
}

/** What the member has shown interest in, newest first. */
export interface Signals {
  /** Record ids borrowed, saved or opened — strongest signal first. */
  borrowed: string[]
  saved: string[]
  viewed: string[]
}

const WEIGHT = { borrowed: 3, saved: 2, viewed: 1 } as const
/** A shared author is a stronger signal than a shared subject heading. */
const AUTHOR_MATCH = 2.5
const SUBJECT_MATCH = 1

interface Seed {
  resource: Resource
  weight: number
  kind: keyof typeof WEIGHT
}

function seedsFrom(signals: Signals, byId: Map<string, Resource>): Seed[] {
  const seeds: Seed[] = []
  const seen = new Set<string>()
  for (const kind of ['borrowed', 'saved', 'viewed'] as const) {
    // Recency matters: the tenth-most-recent view says little.
    signals[kind].slice(0, 12).forEach((id, index) => {
      if (seen.has(id)) return
      const resource = byId.get(id)
      if (!resource) return
      seen.add(id)
      seeds.push({ resource, kind, weight: WEIGHT[kind] / (1 + index * 0.25) })
    })
  }
  return seeds
}

function overlap(a: string[], b: string[]): string[] {
  const set = new Set(b.map((value) => value.toLowerCase()))
  return a.filter((value) => set.has(value.toLowerCase()))
}

/**
 * How much a shared subject is worth, given how common it is.
 *
 * "Engineering" shared with a third of the catalogue says far less than a
 * narrow heading shared with two records. Without this the aggregators win
 * everything: the Directory of Open Access Journals carries three broad
 * subjects, so it overlaps with almost any seed and was being recommended to
 * a student who had borrowed a structural engineering textbook.
 */
function subjectWeights(catalogue: Resource[]): Map<string, number> {
  const frequency = new Map<string, number>()
  for (const resource of catalogue) {
    for (const subject of new Set(resource.subjects.map((s) => s.toLowerCase()))) {
      frequency.set(subject, (frequency.get(subject) ?? 0) + 1)
    }
  }
  const weights = new Map<string, number>()
  for (const [subject, count] of frequency) weights.set(subject, 1 / Math.sqrt(count))
  return weights
}

/**
 * Rank a catalogue against what someone has already engaged with.
 *
 * Anything they already have is excluded — recommending a book back to the
 * person holding it is the quickest way to make the whole section ignorable.
 */
export function recommend(
  catalogue: Resource[],
  signals: Signals,
  limit = 4,
): Recommendation[] {
  const byId = new Map(catalogue.map((resource) => [resource.id, resource]))
  const seeds = seedsFrom(signals, byId)
  if (!seeds.length) return []

  const weights = subjectWeights(catalogue)

  const already = new Set([...signals.borrowed, ...signals.saved])

  const scored = catalogue
    .filter((resource) => !already.has(resource.id))
    .map((candidate) => {
      let score = 0
      let best: { reason: string; strength: number } | null = null

      for (const seed of seeds) {
        if (seed.resource.id === candidate.id) continue

        const authors = overlap(candidate.authors, seed.resource.authors)
        const subjects = overlap(candidate.subjects, seed.resource.subjects)
        if (!authors.length && !subjects.length) continue

        // A record filed under many subjects matches many things; dividing by
        // its own breadth stops a general directory outranking a book on the
        // actual topic.
        const breadth = Math.sqrt(Math.max(1, candidate.subjects.length))
        const subjectScore =
          subjects.reduce((sum, subject) => sum + (weights.get(subject.toLowerCase()) ?? 1), 0) /
          breadth

        const strength =
          (authors.length * AUTHOR_MATCH + subjectScore * SUBJECT_MATCH) * seed.weight
        score += strength

        if (!best || strength > best.strength) {
          const verb = seed.kind === 'borrowed' ? 'borrowed' : seed.kind === 'saved' ? 'saved' : 'looked at'
          best = {
            strength,
            reason: authors.length
              ? `Also by ${authors[0]}, whose work you ${verb}`
              : `Because you ${verb} ${seed.resource.title}`,
          }
        }
      }

      if (!best) return null
      /*
       * How used a record is breaks ties and nothing more. This was additive
       * and worth up to a whole point, which was fine until subject scores
       * became fractions — then a heavily-used aggregator outranked the book
       * actually on the topic. A bounded multiplier cannot do that: at most
       * fifteen per cent, which separates equals without overturning them.
       */
      const popularity = 1 + (Math.min(candidate.accessCount, 2000) / 2000) * 0.15
      return { resource: candidate, reason: best.reason, score: score * popularity }
    })
    .filter((entry): entry is Recommendation => entry !== null)

  return scored.sort((a, b) => b.score - a.score).slice(0, limit)
}
