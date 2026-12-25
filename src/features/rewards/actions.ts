import type { AppDispatch, RootState } from '@/app/store'
import type { Reward } from '@/config/rewards'
import { push } from '@/features/notifications/notificationsSlice'
import { toast } from '@/features/ui/uiSlice'
import { setWallet } from '@/features/xp/xpSlice'
import { api, ApiError } from '@/services/api'
import { formatDate } from '@/utils/date'
import { loading, setVouchers, upsertVoucher } from './rewardsSlice'

/** Read the member's vouchers from the backend, which issues and owns them. */
export function loadVouchers() {
  return async (dispatch: AppDispatch) => {
    dispatch(loading())
    try {
      dispatch(setVouchers(await api.listVouchers()))
    } catch {
      // Keep whatever is cached: a voucher already on screen is still valid,
      // and its code is what the desk needs — including with no connection.
    }
  }
}

/**
 * Buy a reward.
 *
 * The price, the balance check, the debit and the code all belong to the
 * backend, in one call: a client that decided any of them could decide to pay
 * nothing. The local balance is replaced with the figure that comes back
 * rather than adjusted, so the two cannot drift.
 */
export function redeemReward(reward: Reward) {
  return async (dispatch: AppDispatch, getState: () => RootState) => {
    if (!getState().ui.online) {
      dispatch(toast('Redeeming needs a connection — the voucher is issued by the library.', 'error'))
      return false
    }

    try {
      const { voucher, wallet } = await api.redeemReward(reward.id)
      dispatch(setWallet({ balance: wallet.balance, earned: wallet.earned }))
      dispatch(upsertVoucher(voucher))
      dispatch(toast(`${voucher.name} redeemed — voucher ${voucher.code}`, 'success'))
      dispatch(
        push({
          kind: 'announcement',
          title: `Voucher issued: ${voucher.name}`,
          body: `Show code ${voucher.code} at the circulation desk before ${formatDate(voucher.expiresAt)}.`,
          link: '/rewards',
        }),
      )
      return true
    } catch (error) {
      dispatch(
        toast(
          error instanceof ApiError ? error.message : 'The reward could not be redeemed.',
          'error',
        ),
      )
      return false
    }
  }
}

/** Mark a voucher spent. Safe to repeat: the backend treats it as one use. */
export function useVoucher(voucherId: string) {
  return async (dispatch: AppDispatch) => {
    try {
      dispatch(upsertVoucher(await api.useVoucher(voucherId)))
    } catch (error) {
      dispatch(
        toast(error instanceof ApiError ? error.message : 'That could not be marked as used.', 'error'),
      )
    }
  }
}

/**
 * Hand a voucher to someone else.
 *
 * Uses the platform share sheet where there is one and falls back to the
 * clipboard. Nothing moves between accounts: the code is the bearer token, so
 * sharing it is the transfer.
 */
export function shareVoucher(voucherId: string) {
  return async (dispatch: AppDispatch, getState: () => RootState) => {
    const voucher = getState().rewards.vouchers.find((v) => v.id === voucherId)
    if (!voucher) return

    const text = `REACH voucher — ${voucher.name}\nCode: ${voucher.code}\nValid until ${formatDate(
      voucher.expiresAt,
    )}. Present it at the University of Jos Library circulation desk.`

    try {
      if (navigator.share) {
        await navigator.share({ title: `REACH voucher: ${voucher.name}`, text })
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
        dispatch(toast('Voucher copied — paste it to whoever you are giving it to.', 'success'))
      } else {
        dispatch(toast(`Voucher code: ${voucher.code}`, 'info'))
      }
    } catch {
      // A cancelled share sheet is not a failure worth reporting.
    }
  }
}
