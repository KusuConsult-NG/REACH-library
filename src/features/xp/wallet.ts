import type { AppDispatch, RootState } from '@/app/store'
import { api } from '@/services/api'
import { debug } from '@/services/debug'
import { setWallet } from './xpSlice'

/**
 * Take the balance from the backend.
 *
 * The client keeps an optimistic copy so the screen responds instantly and
 * still works with no connection, but that copy is an estimate: the backend
 * derives the real figure from the ledgers it owns. Anything that can change
 * the balance — earning, spending, sending, receiving, replaying a queue —
 * finishes by calling this.
 *
 * A failure is not an error worth showing. The estimate is still on screen and
 * the next sync corrects it; an alarming toast because a background refresh
 * missed would be worse than a number that is briefly a little stale.
 */
let inFlight = 0

/** Bracket a report to the backend, so a sync knows the backend is behind. */
export function beginReport() {
  inFlight += 1
}

export function endReport() {
  inFlight = Math.max(0, inFlight - 1)
}

export function reportsPending(): boolean {
  return inFlight > 0
}

export function syncWallet() {
  return async (dispatch: AppDispatch, getState: () => RootState) => {
    const queued = getState().ui.queue.some((op) => op.kind === 'activity')
    if (reportsPending() || queued) {
      // The backend has not heard about everything yet, so its figure is older
      // than the one on screen. Overwriting here is how a member watches the
      // XP they just earned drop back to zero for a second.
      debug('xp', 'wallet sync skipped: activity not yet reported', {
        inFlight,
        queued: getState().ui.queue.filter((op) => op.kind === 'activity').length,
      })
      return undefined
    }

    try {
      const wallet = await api.getWallet()
      debug('xp', 'wallet synced', wallet as unknown as Record<string, unknown>)
      dispatch(setWallet({ balance: wallet.balance, earned: wallet.earned }))
      return wallet
    } catch {
      return undefined
    }
  }
}
