import { createSlice, type PayloadAction } from '@reduxjs/toolkit'
import type { Voucher } from '@/types'

export interface RewardsState {
  vouchers: Voucher[]
  status: 'idle' | 'loading' | 'ready'
}

const initialState: RewardsState = { vouchers: [], status: 'idle' }

/**
 * Vouchers as the backend has them.
 *
 * This slice used to mint the codes itself. A code a browser generates is a
 * code a borrower can generate from the developer console, which is worth
 * nothing at a circulation desk — so issuing moved to the backend and this
 * became a cache of what it says. Nothing here creates or alters a voucher;
 * every change arrives from a call that the backend authorised.
 */
const rewardsSlice = createSlice({
  name: 'rewards',
  initialState,
  reducers: {
    loading(state) {
      state.status = 'loading'
    },
    setVouchers(state, action: PayloadAction<Voucher[]>) {
      state.vouchers = action.payload
      state.status = 'ready'
    },
    /** Fold in one voucher the backend has just issued or changed. */
    upsertVoucher(state, action: PayloadAction<Voucher>) {
      const index = state.vouchers.findIndex((voucher) => voucher.id === action.payload.id)
      if (index === -1) state.vouchers.unshift(action.payload)
      else state.vouchers[index] = action.payload
    },
  },
})

export const { loading, setVouchers, upsertVoucher } = rewardsSlice.actions
export default rewardsSlice.reducer
