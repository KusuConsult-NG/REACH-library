import { beforeEach, describe, expect, it } from 'vitest'
import { makeStore } from '@/app/store'
import { REWARDS, rewardById } from '@/config/rewards'
import { login } from '@/features/auth/authSlice'
import { recordEngagement } from '@/features/xp/engagement'
import { syncWallet } from '@/features/xp/wallet'
import { loadVouchers, redeemReward, useVoucher } from './actions'
import { resetLocalBackend } from '@/services/api'
import { clearAll } from '@/services/storage'

const CHEAPEST = REWARDS.reduce((low, reward) => (reward.cost < low.cost ? reward : low))

async function signedIn(username = 'uj/2021/cve/0142') {
  const store = makeStore()
  await store.dispatch(login({ username, password: 'password' }))
  return store
}

/** Earn through the normal path, which reports to the backend as it goes. */
async function earn(store: Awaited<ReturnType<typeof signedIn>>, times: number) {
  for (let i = 0; i < times; i++) {
    await store.dispatch(recordEngagement({ kind: 'physical_borrow', silent: true }))
  }
  await store.dispatch(syncWallet())
}

describe('redeeming a reward', () => {
  beforeEach(() => {
    clearAll()
    resetLocalBackend()
  })

  it('refuses when the backend says the balance is short, whatever the client thinks', async () => {
    const store = await signedIn()
    const ok = await store.dispatch(redeemReward(CHEAPEST))

    expect(ok).toBe(false)
    expect(store.getState().rewards.vouchers).toHaveLength(0)
  })

  it('issues a voucher the client did not mint', async () => {
    const store = await signedIn()
    await earn(store, Math.ceil(CHEAPEST.cost / 50))

    const ok = await store.dispatch(redeemReward(CHEAPEST))
    expect(ok).toBe(true)

    const [voucher] = store.getState().rewards.vouchers
    expect(voucher.rewardId).toBe(CHEAPEST.id)
    expect(voucher.status).toBe('active')
    // No O/0, I/1 or S/5: the code is read aloud at a desk.
    expect(voucher.code).toMatch(/^REACH-[ABCDEFGHJKLMNPQRTUVWXYZ2346789]{4}-[ABCDEFGHJKLMNPQRTUVWXYZ2346789]{4}$/)
  })

  it('takes the price from the backend, not from the button that was pressed', async () => {
    const store = await signedIn()
    await earn(store, Math.ceil(CHEAPEST.cost / 50))
    const before = store.getState().xp.balance

    // A tampered client offering itself a free reward still pays the real cost.
    await store.dispatch(redeemReward({ ...CHEAPEST, cost: 0 }))

    const after = store.getState().xp.balance
    expect(after).toBe(before - CHEAPEST.cost)
    expect(store.getState().rewards.vouchers[0].cost).toBe(CHEAPEST.cost)
  })

  it('leaves lifetime XP alone, so spending costs no level', async () => {
    const store = await signedIn()
    await earn(store, Math.ceil(CHEAPEST.cost / 50))
    const earned = store.getState().xp.totalXp

    await store.dispatch(redeemReward(CHEAPEST))
    await store.dispatch(syncWallet())

    expect(store.getState().xp.totalXp).toBe(earned)
    expect(store.getState().xp.balance).toBeLessThan(earned)
  })

  it('cannot be spent twice by pressing twice', async () => {
    const store = await signedIn()
    // Enough for exactly one.
    await earn(store, Math.ceil(CHEAPEST.cost / 50))
    const affordable = Math.floor(store.getState().xp.balance / CHEAPEST.cost)

    const results = await Promise.all([
      store.dispatch(redeemReward(CHEAPEST)),
      store.dispatch(redeemReward(CHEAPEST)),
      store.dispatch(redeemReward(CHEAPEST)),
    ])

    const issued = results.filter(Boolean).length
    expect(issued).toBeLessThanOrEqual(affordable)
    expect(store.getState().xp.balance).toBeGreaterThanOrEqual(0)
  })
})

describe('vouchers', () => {
  beforeEach(() => {
    clearAll()
    resetLocalBackend()
  })

  it('come back from the backend on load, not from local state', async () => {
    const store = await signedIn()
    await earn(store, Math.ceil(CHEAPEST.cost / 50))
    await store.dispatch(redeemReward(CHEAPEST))
    const code = store.getState().rewards.vouchers[0].code

    // A fresh device for the same borrower sees the same voucher.
    const other = await signedIn()
    await other.dispatch(loadVouchers())
    expect(other.getState().rewards.vouchers.map((v) => v.code)).toContain(code)
  })

  it('marking one used is idempotent', async () => {
    const store = await signedIn()
    await earn(store, Math.ceil(CHEAPEST.cost / 50))
    await store.dispatch(redeemReward(CHEAPEST))
    const { id } = store.getState().rewards.vouchers[0]

    await store.dispatch(useVoucher(id))
    const usedAt = store.getState().rewards.vouchers[0].usedAt
    expect(store.getState().rewards.vouchers[0].status).toBe('used')

    await store.dispatch(useVoucher(id))
    expect(store.getState().rewards.vouchers[0].usedAt).toBe(usedAt)
    expect(store.getState().rewards.vouchers).toHaveLength(1)
  })

  it('belong to one borrower only', async () => {
    const mine = await signedIn('uj/2021/cve/0142')
    await earn(mine, Math.ceil(CHEAPEST.cost / 50))
    await mine.dispatch(redeemReward(CHEAPEST))

    const theirs = await signedIn('uj/2022/law/0088')
    await theirs.dispatch(loadVouchers())
    expect(theirs.getState().rewards.vouchers).toEqual([])
  })
})

describe('the rewards catalogue', () => {
  it('prices every reward above zero and finds them by id', () => {
    expect(REWARDS.length).toBeGreaterThan(0)
    expect(REWARDS.every((reward) => reward.cost > 0)).toBe(true)
    expect(rewardById(CHEAPEST.id)?.name).toBe(CHEAPEST.name)
    expect(rewardById('nope')).toBeUndefined()
  })
})
