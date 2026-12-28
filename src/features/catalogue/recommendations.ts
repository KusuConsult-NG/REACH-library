import type { AppDispatch, RootState } from '@/app/store'
import { api } from '@/services/api'
import { debug } from '@/services/debug'
import type { Resource } from '@/types'
import { cacheResources, setRecommendations } from './catalogueSlice'
import { recommend, type Signals } from './recommend'

/**
 * Work out what to suggest, from what the member has already done.
 *
 * Candidates come from the ordinary search endpoint, filtered to the subjects
 * they have shown interest in — no new backend route, so this behaves the
 * same against the demo backend and the proxy, and it will keep working when
 * Koha is doing the searching. The ranking and the explanation stay on the
 * device: it is instant, it survives losing the connection, and nothing about
 * what a member reads has to leave the app to produce it.
 */
export function loadRecommendations() {
  return async (dispatch: AppDispatch, getState: () => RootState) => {
    const state = getState()
    const signals = signalsFrom(state)
    const seeds = [...signals.borrowed, ...signals.saved, ...signals.viewed]
    if (!seeds.length) return

    const cache = state.catalogue.cache
    const subjects = [...new Set(seeds.flatMap((id) => cache[id]?.subjects ?? []))].slice(0, 6)
    if (!subjects.length) return

    let candidates: Resource[] = Object.values(cache)
    try {
      const found = await api.search({ subjects, pageSize: 24, sort: 'popular' })
      dispatch(cacheResources(found.items))
      // The cache alone would only ever suggest records already seen.
      candidates = [...new Map([...candidates, ...found.items].map((r) => [r.id, r])).values()]
    } catch {
      // Offline: rank what is already cached rather than showing nothing.
    }

    const picks = recommend(candidates, signals)
    debug('recommend', 'ranked', {
      seeds: seeds.length,
      subjects,
      candidates: candidates.length,
      picks: picks.map((pick) => `${pick.resource.title} — ${pick.reason}`),
    })
    dispatch(
      setRecommendations(
        picks.map((pick) => ({ resourceId: pick.resource.id, reason: pick.reason })),
      ),
    )
  }
}

/** What the member has engaged with, strongest and most recent first. */
export function signalsFrom(state: RootState): Signals {
  const borrowed = state.circulation.loans
    .slice()
    .sort((a, b) => b.checkedOutAt.localeCompare(a.checkedOutAt))
    .map((loan) => loan.resourceId)

  const viewed = state.xp.activities
    .filter((activity) => activity.resourceId)
    .map((activity) => activity.resourceId!)

  return {
    borrowed: [...new Set(borrowed)],
    saved: state.catalogue.saved,
    viewed: [...new Set(viewed)].filter((id) => !borrowed.includes(id)),
  }
}
