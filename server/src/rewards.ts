/**
 * What XP can be spent on.
 *
 * This is the authoritative copy. The web app has its own in
 * `src/config/rewards.ts` so it can render the catalogue offline, but a price
 * a client quotes is a suggestion — what a reward costs is settled here, when
 * the balance is debited. Change one, change both.
 */

export type RewardKind = 'loan_slot' | 'print_credit' | 'loan_extension' | 'room_priority'

export interface Reward {
  id: string
  name: string
  /** What desk staff need to do when the voucher is presented. */
  fulfilment: string
  cost: number
  kind: RewardKind
  /** Days the voucher stays valid after it is issued. */
  validForDays: number
}

export const REWARDS: Reward[] = [
  {
    id: 'loan-slot',
    name: 'Extra loan slot',
    fulfilment: 'Desk staff raise the borrower’s loan limit by one for 30 days.',
    cost: 500,
    kind: 'loan_slot',
    validForDays: 30,
  },
  {
    id: 'print-20',
    name: '20 sheets of printing',
    fulfilment: 'Add 20 sheets to the borrower’s print quota.',
    cost: 300,
    kind: 'print_credit',
    validForDays: 60,
  },
  {
    id: 'loan-extension',
    name: 'Seven extra days',
    fulfilment: 'Extend the due date on the named loan by seven days.',
    cost: 200,
    kind: 'loan_extension',
    validForDays: 14,
  },
  {
    id: 'room-priority',
    name: 'Priority room booking',
    fulfilment: 'Allow a booking outside the standard window.',
    cost: 400,
    kind: 'room_priority',
    validForDays: 30,
  },
]

export function rewardById(id: string): Reward | undefined {
  return REWARDS.find((reward) => reward.id === id)
}
