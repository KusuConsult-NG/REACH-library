import { describe, expect, it } from 'vitest'
import { recommend, type Signals } from './recommend'
import type { Resource } from '@/types'

function record(over: Partial<Resource> & { id: string }): Resource {
  return {
    title: `Title ${over.id}`,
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

const catalogue: Resource[] = [
  record({ id: 'civil-1', title: 'Structural Analysis', subjects: ['Engineering'], authors: ['Ibrahim Sule'] }),
  record({ id: 'civil-2', title: 'Reinforced Concrete', subjects: ['Engineering'] }),
  record({ id: 'civil-3', title: 'More by Sule', subjects: ['Mathematics'], authors: ['Ibrahim Sule'] }),
  record({ id: 'law-1', title: 'Constitutional Law', subjects: ['Law'] }),
  record({ id: 'law-2', title: 'Penal Reform', subjects: ['Law'], accessCount: 900 }),
  record({ id: 'med-1', title: 'Human Anatomy', subjects: ['Medicine'] }),
]

const nothing: Signals = { borrowed: [], saved: [], viewed: [] }

describe('recommendations', () => {
  it('suggests nothing to someone who has done nothing', () => {
    expect(recommend(catalogue, nothing)).toEqual([])
  })

  it('suggests a record sharing a subject with one you borrowed', () => {
    const results = recommend(catalogue, { ...nothing, borrowed: ['civil-1'] })
    expect(results.map((r) => r.resource.id)).toContain('civil-2')
  })

  it('never suggests something you already have', () => {
    const results = recommend(catalogue, { ...nothing, borrowed: ['civil-1'], saved: ['law-1'] })
    const ids = results.map((r) => r.resource.id)
    expect(ids).not.toContain('civil-1')
    expect(ids).not.toContain('law-1')
  })

  it('prefers a shared author over a shared subject', () => {
    // civil-3 shares only the author; civil-2 shares only the subject.
    const [first] = recommend(catalogue, { ...nothing, borrowed: ['civil-1'] })
    expect(first.resource.id).toBe('civil-3')
  })

  it('explains itself, naming what the suggestion came from', () => {
    const [first] = recommend(catalogue, { ...nothing, borrowed: ['civil-1'] })
    expect(first.reason).toMatch(/Ibrahim Sule/)

    const [subjectMatch] = recommend(catalogue, { ...nothing, borrowed: ['law-1'] })
    expect(subjectMatch.reason).toBe('Because you borrowed Constitutional Law')
  })

  it('weighs a borrow above a save above a glance', () => {
    const borrowed = recommend(catalogue, { ...nothing, borrowed: ['law-1'] })[0]
    const saved = recommend(catalogue, { ...nothing, saved: ['law-1'] })[0]
    const viewed = recommend(catalogue, { ...nothing, viewed: ['law-1'] })[0]
    expect(borrowed.score).toBeGreaterThan(saved.score)
    expect(saved.score).toBeGreaterThan(viewed.score)
  })

  it('counts a recent signal for more than an older one', () => {
    const recent = recommend(catalogue, { ...nothing, viewed: ['law-1', 'med-1'] })
    const older = recommend(catalogue, { ...nothing, viewed: ['med-1', 'law-1'] })
    const lawFirst = recent.find((r) => r.resource.id === 'law-2')!
    const lawSecond = older.find((r) => r.resource.id === 'law-2')!
    expect(lawFirst.score).toBeGreaterThan(lawSecond.score)
  })

  it('does not let a popular record outrank a relevant one', () => {
    // law-2 has 900 accesses but nothing to do with engineering.
    const results = recommend(catalogue, { ...nothing, borrowed: ['civil-1'] })
    const engineering = results.findIndex((r) => r.resource.id === 'civil-2')
    const popular = results.findIndex((r) => r.resource.id === 'law-2')
    expect(engineering).toBeGreaterThanOrEqual(0)
    if (popular >= 0) expect(engineering).toBeLessThan(popular)
  })

  it('ignores signals for records the catalogue does not have', () => {
    expect(recommend(catalogue, { ...nothing, borrowed: ['gone'] })).toEqual([])
  })

  it('does not let a record filed under everything outrank one on the topic', () => {
    // An aggregator carrying three broad subjects overlaps with almost any
    // seed. Before subject weighting it was the top suggestion for someone
    // who had borrowed a structural engineering textbook.
    const withAggregator = [
      ...catalogue,
      record({
        id: 'aggregator',
        title: 'Directory of Everything',
        subjects: ['Engineering', 'Law', 'Medicine'],
        accessCount: 5000,
      }),
    ]
    const results = recommend(withAggregator, { ...nothing, borrowed: ['civil-1'] })
    const onTopic = results.findIndex((r) => r.resource.id === 'civil-2')
    const aggregator = results.findIndex((r) => r.resource.id === 'aggregator')
    expect(onTopic).toBeGreaterThanOrEqual(0)
    if (aggregator >= 0) expect(onTopic).toBeLessThan(aggregator)
  })

  it('counts a rare subject for more than a common one', () => {
    const common = Array.from({ length: 8 }, (_, i) =>
      record({ id: `common-${i}`, subjects: ['Engineering'] }),
    )
    const shelf = [
      record({ id: 'seed', subjects: ['Engineering', 'Papyrology'] }),
      record({ id: 'rare-match', subjects: ['Papyrology'] }),
      ...common,
    ]
    const [first] = recommend(shelf, { ...nothing, borrowed: ['seed'] })
    expect(first.resource.id).toBe('rare-match')
  })

  it('returns at most the number asked for', () => {
    const results = recommend(catalogue, { ...nothing, borrowed: ['civil-1'], viewed: ['law-1'] }, 2)
    expect(results).toHaveLength(2)
  })
})
