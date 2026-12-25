import { randomInt, randomUUID } from 'node:crypto'
import { HttpError } from './errors.js'
import { rewardById } from './rewards.js'
import type { Store } from './store.js'
import type { User, Voucher } from './types.js'

/**
 * The spendable balance, and what can be bought with it.
 *
 * XP is counted twice over. The *lifetime* total lives in the activity ledger,
 * never falls, and is what levels and the §6 engagement figures are built on.
 * The *balance* is what is left to spend, and it is derived here rather than
 * stored as a number anyone can set:
 *
 *     balance = earned + received − spent − sent
 *
 * Deriving it means the four ledgers are the only writable state, so a balance
 * can never drift away from the transactions that produced it. Codes are minted
 * here too: a voucher issued by the browser is a voucher a borrower can mint
 * themselves with the developer console, which is worth nothing at a desk.
 */

export interface Wallet {
  /** Lifetime XP from the activity ledger. Never decreases. */
  earned: number
  received: number
  spent: number
  sent: number
  /** What is left to spend. */
  balance: number
}

/**
 * Codes are read aloud and typed at a desk, so the alphabet drops the
 * characters people confuse: no O/0, no I/1, no S/5.
 */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRTUVWXYZ2346789'

function block(): string {
  // randomInt, not Math.random: a guessable voucher code is a forgeable one.
  return Array.from({ length: 4 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('')
}

function mintCode(taken: Set<string>): string {
  // 30^8 ≈ 6.5e11, so a collision is remote — but "remote" is not "never", and
  // two members holding one code is an argument at the circulation desk.
  for (let attempt = 0; attempt < 50; attempt++) {
    const code = `REACH-${block()}-${block()}`
    if (!taken.has(code)) return code
  }
  throw HttpError.upstream('Could not issue a voucher code. Please try again.')
}

/** Zeroed counters for a borrower who has never spent or transferred. */
function counters(store: Store, borrower: string) {
  return store.data.wallet[borrower] ?? { spent: 0, sent: 0, received: 0 }
}

export function walletFor(store: Store, user: User): Wallet {
  const ledger = store.data.activity[user.borrowerNumber] ?? []
  const earned = ledger.reduce((sum, entry) => sum + entry.xp, 0)
  const { spent, sent, received } = counters(store, user.borrowerNumber)
  return { earned, received, spent, sent, balance: earned + received - spent - sent }
}

/**
 * Move the wallet counters for one borrower.
 *
 * Call inside a `store.update` mutator: it writes into the state it is given
 * so the change lands in the same atomic write as whatever caused it.
 */
export function applyToWallet(
  state: { wallet: Record<string, { spent: number; sent: number; received: number }> },
  borrower: string,
  change: Partial<{ spent: number; sent: number; received: number }>,
) {
  const current = (state.wallet[borrower] ??= { spent: 0, sent: 0, received: 0 })
  current.spent += change.spent ?? 0
  current.sent += change.sent ?? 0
  current.received += change.received ?? 0
}

export function listVouchers(store: Store, user: User): Voucher[] {
  const now = Date.now()
  // Expiry is a fact about the date, not an event anyone has to record.
  return (store.data.vouchers[user.borrowerNumber] ?? []).map((voucher) =>
    voucher.status === 'active' && new Date(voucher.expiresAt).getTime() < now
      ? { ...voucher, status: 'expired' as const }
      : voucher,
  )
}

export interface RedeemResult {
  voucher: Voucher
  wallet: Wallet
}

/**
 * Buy a reward: check the balance, debit it, and mint the code — in one write,
 * so two taps in the same second cannot both succeed against one balance.
 */
export async function redeem(store: Store, user: User, rewardId: string): Promise<RedeemResult> {
  const reward = rewardById(rewardId)
  if (!reward) throw HttpError.notFound('No such reward.')

  const borrower = user.borrowerNumber
  const before = walletFor(store, user)
  if (before.balance < reward.cost) {
    throw HttpError.conflict(
      `That costs ${reward.cost} XP and you have ${before.balance}. Earn ${
        reward.cost - before.balance
      } more and try again.`,
    )
  }

  const taken = new Set(
    Object.values(store.data.vouchers).flatMap((list) => list.map((voucher) => voucher.code)),
  )
  const issuedAt = new Date()
  const expiresAt = new Date(issuedAt)
  expiresAt.setDate(expiresAt.getDate() + reward.validForDays)

  const voucher: Voucher = {
    id: randomUUID(),
    rewardId: reward.id,
    name: reward.name,
    cost: reward.cost,
    code: mintCode(taken),
    issuedAt: issuedAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
    status: 'active',
  }

  await store.update((state) => {
    applyToWallet(state, borrower, { spent: reward.cost })
    ;(state.vouchers[borrower] ??= []).unshift(voucher)
  })

  return { voucher, wallet: walletFor(store, user) }
}

/** Mark a voucher spent. Idempotent: presenting it twice is not two rewards. */
export async function useVoucher(store: Store, user: User, voucherId: string): Promise<Voucher> {
  const borrower = user.borrowerNumber
  const existing = (store.data.vouchers[borrower] ?? []).find((v) => v.id === voucherId)
  if (!existing) throw HttpError.notFound('No such voucher on your account.')
  if (existing.status === 'used') return existing
  if (existing.status === 'expired' || new Date(existing.expiresAt).getTime() < Date.now()) {
    throw HttpError.conflict('That voucher has expired.')
  }

  return store.update((state) => {
    const voucher = (state.vouchers[borrower] ?? []).find((v) => v.id === voucherId)!
    voucher.status = 'used'
    voucher.usedAt = new Date().toISOString()
    return voucher
  })
}
