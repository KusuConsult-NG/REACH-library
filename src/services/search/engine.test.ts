import { describe, expect, it } from 'vitest'
import { editDistance, normalise, rank, stem, tokenise } from './engine'
import { RESOURCES } from '@/services/api/seed'
import type { Resource } from '@/types'

/** The titles a ranking puts first, for readable assertions. */
function titles(query: string, take = 3): string[] {
  return rank(RESOURCES, query)
    .sort((a, b) => b.score - a.score)
    .slice(0, take)
    .map((entry) => entry.resource.title)
}

function top(query: string): string | undefined {
  return titles(query, 1)[0]
}

describe('normalising and tokenising', () => {
  it('folds case, accents and punctuation', () => {
    expect(normalise('Médécine, Tropicale!')).toBe('medecine tropicale')
    expect(tokenise('AJOL: African Journals OnLine')).toEqual(['ajol', 'african', 'journals', 'online'])
  })

  it('treats an empty query as no tokens', () => {
    expect(tokenise('   ')).toEqual([])
  })
})

describe('stemming', () => {
  it('brings plurals and adjectives together', () => {
    expect(stem('structures')).toBe(stem('structural'))
    expect(stem('journals')).toBe('journal')
  })

  it('leaves short words alone rather than mangling them', () => {
    expect(stem('law')).toBe('law')
    expect(stem('maize')).toBe('maize')
  })
})

describe('edit distance', () => {
  it('counts a transposition as one mistake, which Levenshtein does not', () => {
    expect(editDistance('chemsitry', 'chemistry', 1)).toBe(1)
  })

  it('counts a substitution, insertion and deletion as one each', () => {
    expect(editDistance('chemostry', 'chemistry', 1)).toBe(1)
    expect(editDistance('chemistr', 'chemistry', 1)).toBe(1)
    expect(editDistance('chemiistry', 'chemistry', 1)).toBe(1)
  })

  it('gives up early rather than scoring unrelated words', () => {
    expect(editDistance('poetry', 'chemistry', 1)).toBeGreaterThan(1)
  })
})

/**
 * Each of these returned an empty page before, because matching was every
 * term appearing as a substring and any term that did not appear excluded the
 * record outright.
 */
describe('questions a student would actually type', () => {
  it('finds structural work from "how do buildings resist earthquakes"', () => {
    expect(top('how do buildings resist earthquakes')).toBe('Structural Analysis for Civil Engineers')
  })

  it('survives a plural the catalogue does not use', () => {
    expect(top('structures')).toBe('Structural Analysis for Civil Engineers')
  })

  it('survives a typo', () => {
    expect(top('chemsitry')).toBe('Introduction to Organic Chemistry')
  })

  it('reaches agronomy from "farming"', () => {
    expect(titles('farming maize')).toContain('Soil Fertility Management for Smallholder Maize Systems')
  })

  it('reaches criminology from "prison reform"', () => {
    expect(top('prison reform')).toBe('Criminology and Penal Reform in West Africa')
  })

  it('reaches anatomy from "the human body"', () => {
    expect(top('the human body')).toBe('Human Anatomy and Physiology')
  })

  it('reaches accounting from "money"', () => {
    expect(titles('money')).toContain('Financial Accounting: A Nigerian Perspective')
  })

  it('reaches curriculum studies from "teaching"', () => {
    expect(titles('teaching')).toContain('Curriculum Studies and Instructional Design in Nigeria')
  })
})

describe('ranking', () => {
  it('still puts an exact title first', () => {
    expect(top('Human Anatomy and Physiology')).toBe('Human Anatomy and Physiology')
  })

  it('prefers a record answering the whole query over one answering a word', () => {
    const results = rank(RESOURCES, 'tin mining plateau').sort((a, b) => b.score - a.score)
    expect(results[0].resource.title).toBe('Tin Mining and Land Degradation on the Jos Plateau')
  })

  it('ranks a word in the title above the same word in an abstract', () => {
    const scored = rank(RESOURCES, 'chemistry')
    const inTitle = scored.find((e) => e.resource.title.includes('Organic Chemistry'))!
    const others = scored.filter((e) => e !== inTitle && e.score > 0)
    for (const other of others) expect(inTitle.score).toBeGreaterThan(other.score)
  })

  it('returns everything for an empty query, so browsing works', () => {
    expect(rank(RESOURCES, '')).toHaveLength(RESOURCES.length)
    expect(rank(RESOURCES, '   ')).toHaveLength(RESOURCES.length)
  })

  it('matches on any term rather than demanding all of them', () => {
    // "zzzz" is in nothing; the rest of the query must still work.
    expect(titles('anatomy zzzznotaterm')).toContain('Human Anatomy and Physiology')
  })
})

/**
 * Built by hand rather than taken from the seed.
 *
 * A near miss needs a match that lands *only* in a weak field, and whether
 * the real catalogue happens to contain such a word is an accident of its
 * vocabulary — an earlier version of this test looped over an empty array and
 * asserted nothing at all while appearing to pass.
 */
function record(over: Partial<Resource> = {}): Resource {
  return {
    id: 'x-1',
    title: 'Untitled',
    authors: [],
    type: 'book',
    subjects: [],
    year: 2020,
    language: 'English',
    coverColor: '#0077b6',
    accessCount: 0,
    ...over,
  }
}

describe('when nothing matches confidently', () => {
  // Reachable only by a typo against its abstract, which is the weakest field.
  const catalogue = [record({ title: 'Plant Biology', abstract: 'A study of photosynthesis.' })]

  it('offers near misses rather than an empty page, and flags them', () => {
    const results = rank(catalogue, 'photosynthesi')
    expect(results.length).toBeGreaterThan(0)
    expect(results.every((entry) => entry.loose)).toBe(true)
  })

  it('returns nothing at all when asked not to relax', () => {
    expect(rank(catalogue, 'photosynthesi', { relax: false })).toEqual([])
  })

  it('does not flag a confident match as a near miss', () => {
    const results = rank(catalogue, 'plant biology')
    expect(results.length).toBeGreaterThan(0)
    expect(results.every((entry) => !entry.loose)).toBe(true)
  })

  it('finds nothing when the query has no signal at all', () => {
    expect(rank(RESOURCES, 'quantum cryptography')).toEqual([])
  })
})
