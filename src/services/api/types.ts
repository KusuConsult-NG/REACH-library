import type {
  Activity,
  ActivityKind,
  Voucher,
  ConsultationRequest,
  Hold,
  Loan,
  Resource,
  ResourceType,
  SpaceBooking,
  StudySpace,
  TrendingEntry,
  User,
} from '@/types'

export interface SearchParams {
  query?: string
  types?: ResourceType[]
  subjects?: string[]
  availableOnly?: boolean
  repositoryOnly?: boolean
  sort?: 'relevance' | 'year' | 'popular' | 'title'
  page?: number
  pageSize?: number
}

export interface SearchResult {
  items: Resource[]
  total: number
  page: number
  pageSize: number
  /**
   * Set when nothing matched the query confidently and these are near misses.
   *
   * Without it a search for something the library does not hold returns a
   * list of unrelated books with no explanation, which reads as a broken
   * search rather than an empty shelf.
   */
  relaxed?: boolean
  facets: {
    types: { value: ResourceType; count: number }[]
    subjects: { value: string; count: number }[]
  }
}

export interface Session {
  user: User
  /** Bearer token minted by the university IdP, held only in memory + storage. */
  token: string
  expiresAt: string
}

/**
 * The contract every backend must satisfy.
 *
 * `MockLibraryApi` implements it against seeded local data so the PWA is fully
 * usable without a server; `KohaLibraryApi` implements it against the Node/Express
 * proxy that fronts Koha's REST API and the university IdP. Screens and slices
 * only ever depend on this interface, so swapping the two changes no UI code.
 */
/** A member another member is about to send XP to. */
export interface TransferTarget {
  id: string
  name: string
  department: string
}

export interface TransferResult {
  transferId: string
  recipient: TransferTarget
  amount: number
  at: string
}

/** XP addressed to this member that has not been applied to their wallet yet. */
export interface IncomingTransfer {
  id: string
  fromName: string
  fromId: string
  amount: number
  note?: string
  at: string
}

/**
 * The spendable balance, as the backend computes it.
 *
 * Derived from four ledgers rather than stored, so it cannot drift from the
 * transactions that produced it. `earned` is lifetime XP and never falls:
 * spending costs no level.
 */
export interface Wallet {
  earned: number
  received: number
  spent: number
  sent: number
  balance: number
}

/** What the backend decided an activity was worth. */
export interface ActivityReceipt {
  activity: Activity
  /** Paid alongside, when this activity met the weekly goal. */
  bonus?: Activity
  totalXp: number
  level: number
  /** False when the daily cap was reached: recorded, but worth nothing. */
  earned: boolean
}

export interface RecordActivityInput {
  kind: ActivityKind
  resourceId?: string
  resourceTitle?: string
}

export interface LibraryApi {
  login(username: string, password: string): Promise<Session>
  logout(): Promise<void>

  search(params: SearchParams): Promise<SearchResult>
  getResource(id: string): Promise<Resource | undefined>
  getResources(ids: string[]): Promise<Resource[]>
  getTrending(department?: string): Promise<TrendingEntry[]>

  getLoans(): Promise<Loan[]>
  getHolds(): Promise<Hold[]>
  checkout(resourceId: string): Promise<Loan>
  renew(loanId: string): Promise<Loan>
  returnLoan(loanId: string): Promise<Loan>
  placeHold(resourceId: string): Promise<Hold>
  cancelHold(holdId: string): Promise<void>

  getSpaces(): Promise<StudySpace[]>
  bookSpace(spaceId: string, date: string, slot: string): Promise<SpaceBooking>
  cancelBooking(bookingId: string): Promise<void>
  getBookings(): Promise<SpaceBooking[]>

  requestConsultation(
    input: Omit<ConsultationRequest, 'id' | 'submittedAt' | 'status'>,
  ): Promise<ConsultationRequest>

  /**
   * Report something the member did, and let the backend decide what it is
   * worth. The client keeps its own optimistic copy for instant feedback and
   * for working offline; this is the one that counts.
   */
  recordActivity(input: RecordActivityInput): Promise<ActivityReceipt>
  getWallet(): Promise<Wallet>
  listVouchers(): Promise<Voucher[]>
  /** Buy a reward. The backend prices it, debits it and mints the code. */
  redeemReward(rewardId: string): Promise<{ voucher: Voucher; wallet: Wallet }>
  useVoucher(voucherId: string): Promise<Voucher>

  /** Confirm a recipient exists before any XP moves. */
  lookupMember(identifier: string): Promise<TransferTarget | undefined>
  sendXp(identifier: string, amount: number, note?: string): Promise<TransferResult>
  /** Collect anything sent to this member since they last looked. */
  listIncomingXp(): Promise<IncomingTransfer[]>
  acknowledgeXp(ids: string[]): Promise<void>
}

/**
 * Notified when the backend rejects an *established* session, so the app can
 * return the user to sign-in.
 *
 * Without this a token that expires mid-session leaves every screen erroring
 * with no way out — the app looks broken when it only needs a new sign-in.
 * A failed sign-in attempt does not fire it: there is no session to end.
 */
let sessionExpiredHandler: (() => void) | null = null

export function onSessionExpired(handler: () => void): void {
  sessionExpiredHandler = handler
}

export function reportSessionExpired(): void {
  sessionExpiredHandler?.()
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'invalid_credentials'
      | 'not_found'
      | 'unavailable'
      | 'limit_reached'
      | 'offline'
      | 'server_error',
  ) {
    super(message)
    this.name = 'ApiError'
  }
}
