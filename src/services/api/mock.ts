import { readJson, writeJson } from '@/services/storage'
import type {
  Activity,
  Voucher,
  ConsultationRequest,
  Hold,
  Loan,
  Resource,
  SpaceBooking,
  StudySpace,
  TrendingEntry,
  User,
  UserRole,
} from '@/types'
import {
  type ActivityReceipt,
  type RecordActivityInput,
  type Wallet,
  ApiError,
  reportSessionExpired,
  type IncomingTransfer,
  type LibraryApi,
  type SearchParams,
  type SearchResult,
  type Session,
  type TransferResult,
  type TransferTarget,
} from './types'
import { MAX_INBOX, MIN_TRANSFER, WEEKLY_TRANSFER_LIMIT } from '@/config/transfers'
import { DAILY_CAPS, WEEKLY_XP_GOAL, XP_VALUES } from '@/config/xp'
import { rewardById } from '@/config/rewards'
import { levelFromXp } from '@/features/xp/levels'
import { rank } from '@/services/search/engine'
import { RESOURCES, STUDY_SPACES } from './seed'

/** Loan allowances by borrower category, mirroring the circulation policy. */
const LOAN_RULES: Record<UserRole, { limit: number; days: number; renewals: number }> = {
  undergraduate: { limit: 4, days: 14, renewals: 2 },
  postgraduate: { limit: 8, days: 21, renewals: 3 },
  faculty: { limit: 12, days: 30, renewals: 4 },
  staff: { limit: 6, days: 21, renewals: 3 },
  visiting: { limit: 2, days: 7, renewals: 1 },
}

interface MockState {
  loans: Loan[]
  holds: Hold[]
  bookings: SpaceBooking[]
  consultations: ConsultationRequest[]
  /** Per-resource availability deltas applied on top of the seed data. */
  availability: Record<string, number>
  accessCounts: Record<string, number>
  /**
   * XP in flight between members, keyed by the recipient's borrower number.
   * The recipient's device claims it on next sign-in, which is how a transfer
   * reaches an account that is not the one that sent it.
   */
  inbox: Record<string, IncomingTransfer[]>
  /** Amount each member has sent, per ISO week, for the weekly ceiling. */
  sentByWeek: Record<string, number>
  /**
   * Which borrower owns each personal record (loan, hold, booking), keyed by
   * record id. Library machines are shared, so a second member signing in on
   * the same device must not inherit the first one's circulation record.
   */
  owners: Record<string, string>
  /**
   * The borrowers this device knows about: the seeded demo roster plus anyone
   * who has signed in here. `lookupMember` resolves against this and nothing
   * else, so a mistyped number fails rather than conjuring a plausible stranger.
   */
  members: Record<string, TransferTarget>
  /** The XP ledger, per borrower. Lifetime XP is the sum of it. */
  activity: Record<string, Activity[]>
  /** ISO weeks whose goal bonus has been paid, per borrower. */
  bonusWeeks: Record<string, string[]>
  /**
   * The only writable parts of a balance; everything else is derived from
   * these and the ledger. Mirrors `server/src/wallet.ts` — the two backends
   * have to agree or the app behaves differently depending on which is behind
   * it.
   */
  walletCounters: Record<string, { spent: number; sent: number; received: number }>
  vouchers: Record<string, Voucher[]>
}

/**
 * Demo members who exist before anyone signs in, so XP can be sent on a fresh
 * device. A real deployment resolves these against Koha's patron file.
 */
const SEED_MEMBERS = [
  'UJ/2021/CVE/0142',
  'UJ/2022/LAW/0088',
  'UJ/2021/MED/0210',
  'PG/2023/ENG/0042',
  'UJ/2022/CSC/0311',
  'STAFF/LIB/0031',
]

/**
 * Built fresh on every call. A shared constant would hand every instance the
 * same nested `availability` / `accessCounts` objects, and in-place writes to
 * them would leak across sessions (and across tests).
 */
function emptyState(): MockState {
  return {
    loans: [],
    holds: [],
    bookings: [],
    consultations: [],
    availability: {},
    accessCounts: {},
    inbox: {},
    sentByWeek: {},
    owners: {},
    members: {},
    activity: {},
    bonusWeeks: {},
    walletCounters: {},
    vouchers: {},
  }
}

const STATE_KEY = 'mock-backend'
const SESSION_KEY = 'mock-session'

function loadState(): MockState {
  const state = { ...emptyState(), ...readJson<Partial<MockState>>(STATE_KEY, {}) }
  for (const credential of SEED_MEMBERS) {
    const profile = profileFor(credential)
    state.members[profile.borrowerNumber] ??= {
      id: profile.borrowerNumber,
      name: profile.name,
      department: profile.department,
    }
  }
  return state
}

function saveState(state: MockState) {
  writeJson(STATE_KEY, state)
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Copy anything on its way out of the backend.
 *
 * A real backend serialises over the wire, so a caller can never hold a
 * reference into its state. This one is in the same process, and handing out
 * live objects caused exactly the bug you would expect: a voucher returned to
 * the store was frozen by Immer, and the backend could no longer mark it used
 * — `Cannot assign to read only property 'status'`. It also meant a screen
 * could have mutated the backend by accident.
 */
function out<T>(value: T): T {
  return structuredClone(value)
}

/** Simulated round-trip; kept small so the UI still feels native-quick. */
const latency = () => wait(120 + Math.random() * 180)

/**
 * Voucher codes, minted by the backend and nowhere else.
 *
 * Mirrors `server/src/wallet.ts`. Dropping O/0, I/1 and S/5 because the code
 * gets read aloud at a counter. `crypto.getRandomValues`, not `Math.random`:
 * a guessable code is a forgeable one, and this is the demo backend standing
 * in for a real one — it should not teach the wrong shape.
 */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRTUVWXYZ2346789'

function codeBlock(): string {
  const bytes = new Uint32Array(4)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (n) => CODE_ALPHABET[n % CODE_ALPHABET.length]).join('')
}

function mintCode(taken: Set<string>): string {
  for (let attempt = 0; attempt < 50; attempt++) {
    const code = `REACH-${codeBlock()}-${codeBlock()}`
    if (!taken.has(code)) return code
  }
  throw new ApiError('Could not issue a voucher code. Please try again.', 'server_error')
}

function id(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`
}

function addDays(date: Date, days: number) {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next
}

/** Derive a plausible profile from the credential the user signed in with. */
function profileFor(username: string): User {
  const normalised = username.trim().toLowerCase()
  const role: UserRole = normalised.startsWith('pg')
    ? 'postgraduate'
    : normalised.startsWith('dr') || normalised.startsWith('prof') || normalised.startsWith('staff')
      ? 'faculty'
      : 'undergraduate'

  const departments = [
    { department: 'Public Health', faculty: 'Medical Sciences' },
    { department: 'Civil Engineering', faculty: 'Engineering' },
    { department: 'Private & Property Law', faculty: 'Law' },
    { department: 'Curriculum Studies', faculty: 'Education' },
    { department: 'Geography & Planning', faculty: 'Environmental Sciences' },
    { department: 'Accounting', faculty: 'Management Sciences' },
  ]

  /**
   * Matriculation numbers carry a faculty code — UJ/2021/CVE/0142 is a civil
   * engineer. Honouring it keeps a demo account coherent with the number typed
   * to create it; anything unrecognised still falls back to the hash.
   */
  const DEPARTMENT_CODES: Record<string, { department: string; faculty: string }> = {
    cve: { department: 'Civil Engineering', faculty: 'Engineering' },
    eng: { department: 'Electrical Engineering', faculty: 'Engineering' },
    csc: { department: 'Computer Science', faculty: 'Natural Sciences' },
    med: { department: 'Community Medicine', faculty: 'Medical Sciences' },
    mbbs: { department: 'Community Medicine', faculty: 'Medical Sciences' },
    nur: { department: 'Nursing Science', faculty: 'Medical Sciences' },
    pha: { department: 'Pharmacology', faculty: 'Pharmaceutical Sciences' },
    law: { department: 'Private & Property Law', faculty: 'Law' },
    edu: { department: 'Curriculum Studies', faculty: 'Education' },
    agr: { department: 'Agronomy', faculty: 'Agriculture' },
    geo: { department: 'Geography & Planning', faculty: 'Environmental Sciences' },
    acc: { department: 'Accounting', faculty: 'Management Sciences' },
    mgt: { department: 'Business Management', faculty: 'Management Sciences' },
    sci: { department: 'Chemistry', faculty: 'Natural Sciences' },
    art: { department: 'English & Literary Studies', faculty: 'Arts' },
    lib: { department: 'Library & Information Science', faculty: 'Education' },
  }

  let hash = 0
  for (const ch of normalised) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0

  const codeMatch = normalised
    .split(/[^a-z]+/)
    .find((part) => part.length >= 3 && part in DEPARTMENT_CODES)
  const home = codeMatch ? DEPARTMENT_CODES[codeMatch] : departments[hash % departments.length]

  // A matriculation number carries no name, so the demo backend assigns a
  // stable one from the credential's hash. A real deployment takes the name
  // from the IdP's profile claim instead.
  //
  // Given and family names are drawn independently: a single list of eight full
  // names collides often enough that two demo accounts end up sharing one, and
  // "Sent to Fatima Sani" is no use when both of you are Fatima Sani.
  const GIVEN_NAMES = [
    'Amina',
    'Terhemba',
    'Chidera',
    'Gyang',
    'Fatima',
    'Nanle',
    'Oluwaseun',
    'Rahila',
    'Ibrahim',
    'Ngozi',
    'Dauda',
    'Yakubu',
  ]
  const FAMILY_NAMES = [
    'Bello',
    'Iorlaha',
    'Okafor',
    'Pam',
    'Sani',
    'Dashe',
    'Adebayo',
    'Musa',
    'Danjuma',
    'Emmanuel',
    'Chollom',
    'Longpoe',
  ]
  // Honorifics and faculty codes are not names: "STAFF/LIB/0031" should not
  // produce a member called "Staff Lib".
  const NOT_A_NAME = new Set(['dr', 'prof', 'mr', 'mrs', 'ms', 'staff', 'pg', 'ug', ...Object.keys(DEPARTMENT_CODES)])
  const words = normalised
    .replace(/[^a-z]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((part) => part.length >= 3 && !NOT_A_NAME.has(part))
  // Two or more usable words look like a real name; a lone department code
  // ("CVE" out of UJ/2021/CVE/0142) does not.
  const name =
    words.length >= 2
      ? words.map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ')
      : `${GIVEN_NAMES[hash % GIVEN_NAMES.length]} ${
          FAMILY_NAMES[Math.floor(hash / GIVEN_NAMES.length) % FAMILY_NAMES.length]
        }`

  return {
    id: `u-${hash.toString(16)}`,
    username: username.trim(),
    name,
    email: `${normalised.replace(/\s+/g, '')}@unijos.edu.ng`,
    role,
    department: home.department,
    faculty: home.faculty,
    avatarInitials:
      name
        .split(' ')
        .map((p) => p[0])
        .slice(0, 2)
        .join('')
        .toUpperCase() || 'RL',
    borrowerNumber: String(20000 + (hash % 9000)),
    joinedAt: new Date(Date.now() - 1000 * 60 * 60 * 24 * 240).toISOString(),
  }
}

/** ISO-8601 week key, matching `weekKey` in the web app's date utilities. */
function weekKeyFor(date: Date): string {
  const value = new Date(date.getTime())
  value.setHours(0, 0, 0, 0)
  value.setDate(value.getDate() + 3 - ((value.getDay() + 6) % 7))
  const isoYear = value.getFullYear()
  const firstThursday = new Date(isoYear, 0, 4)
  firstThursday.setDate(firstThursday.getDate() + 3 - ((firstThursday.getDay() + 6) % 7))
  const week = 1 + Math.round((value.getTime() - firstThursday.getTime()) / (7 * 24 * 60 * 60 * 1000))
  return `${isoYear}-W${String(week).padStart(2, '0')}`
}

function resourceById(id: string): Resource | undefined {
  return RESOURCES.find((r) => r.id === id)
}

function withAvailability(state: MockState, resource: Resource): Resource {
  const delta = state.availability[resource.id] ?? 0
  if (resource.copiesAvailable == null) {
    return { ...resource, accessCount: resource.accessCount + (state.accessCounts[resource.id] ?? 0) }
  }
  return {
    ...resource,
    copiesAvailable: Math.max(0, Math.min(resource.copiesTotal ?? 0, resource.copiesAvailable + delta)),
    accessCount: resource.accessCount + (state.accessCounts[resource.id] ?? 0),
  }
}

export class MockLibraryApi implements LibraryApi {
  private state: MockState = loadState()

  private session(): Session {
    const session = readJson<Session | null>(SESSION_KEY, null)
    if (!session) {
      reportSessionExpired()
      throw new ApiError('Your session has expired. Please sign in again.', 'invalid_credentials')
    }
    return session
  }

  private commit() {
    saveState(this.state)
  }

  /** The signed-in borrower's number — the key every personal record hangs off. */
  private me(): string {
    return this.session().user.borrowerNumber
  }

  /**
   * Narrow a set of records to the signed-in borrower.
   *
   * Records written before ownership was tracked have no owner; they are
   * treated as the current borrower's, so an existing device does not appear to
   * lose its loans on upgrade.
   */
  private mine<T extends { id: string }>(records: T[]): T[] {
    const me = this.me()
    return records.filter((record) => (this.state.owners[record.id] ?? me) === me)
  }

  /** Reject a record that exists but belongs to someone else, as a miss. */
  private assertMine(recordId: string) {
    const owner = this.state.owners[recordId]
    if (owner && owner !== this.me()) {
      throw new ApiError('That record is not on your borrower account.', 'not_found')
    }
  }

  /**
   * Drop in-memory state and re-read from storage. The app holds one instance
   * for the life of the page, so this is what makes "clear data on this device"
   * and per-test isolation take effect without a reload.
   */
  reload() {
    this.state = loadState()
  }

  async login(username: string, password: string): Promise<Session> {
    await latency()
    if (!username.trim() || !password.trim()) {
      throw new ApiError('Enter your university username and password.', 'invalid_credentials')
    }
    if (password.trim().length < 4) {
      throw new ApiError('That username and password combination was not recognised.', 'invalid_credentials')
    }
    const user = profileFor(username)
    const session: Session = {
      user,
      token: `demo.${btoa(username.trim()).replace(/=+$/, '')}.${Date.now().toString(36)}`,
      expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 12).toISOString(),
    }
    // Signing in registers you in the directory, so a classmate on this device
    // can find you afterwards.
    this.state.members[user.borrowerNumber] = {
      id: user.borrowerNumber,
      name: user.name,
      department: user.department,
    }
    this.commit()
    writeJson(SESSION_KEY, session)
    return session
  }

  async logout(): Promise<void> {
    writeJson(SESSION_KEY, null)
  }

  async search(params: SearchParams): Promise<SearchResult> {
    await latency()
    const {
      query = '',
      types = [],
      subjects = [],
      availableOnly = false,
      repositoryOnly = false,
      sort = 'relevance',
      page = 1,
      pageSize = 10,
    } = params

    // Ranking lives in `services/search`, which is where the matching rules
    // are explained and tested. Availability is applied first so a search can
    // filter on what is actually on the shelf right now.
    const scored = rank(
      RESOURCES.map((raw) => withAvailability(this.state, raw)),
      query,
    )
    // Every survivor being a near miss means the query found nothing solid.
    const relaxed = scored.length > 0 && scored.every((entry) => entry.loose)

    const filtered = scored.filter(({ resource }) => {
      if (types.length && !types.includes(resource.type)) return false
      if (subjects.length && !resource.subjects.some((s) => subjects.includes(s))) return false
      if (repositoryOnly && !resource.repository) return false
      if (availableOnly) {
        const digital = resource.copiesAvailable == null
        if (!digital && (resource.copiesAvailable ?? 0) <= 0) return false
      }
      return true
    })

    const sorted = [...filtered].sort((a, b) => {
      switch (sort) {
        case 'year':
          return b.resource.year - a.resource.year
        case 'popular':
          return b.resource.accessCount - a.resource.accessCount
        case 'title':
          return a.resource.title.localeCompare(b.resource.title)
        default:
          return b.score - a.score || b.resource.accessCount - a.resource.accessCount
      }
    })

    const typeCounts = new Map<Resource['type'], number>()
    const subjectCounts = new Map<string, number>()
    for (const { resource } of filtered) {
      typeCounts.set(resource.type, (typeCounts.get(resource.type) ?? 0) + 1)
      for (const subject of resource.subjects) {
        subjectCounts.set(subject, (subjectCounts.get(subject) ?? 0) + 1)
      }
    }

    const start = (page - 1) * pageSize
    return {
      items: sorted.slice(start, start + pageSize).map((entry) => entry.resource),
      total: sorted.length,
      page,
      pageSize,
      relaxed,
      facets: {
        types: [...typeCounts.entries()]
          .map(([value, count]) => ({ value, count }))
          .sort((a, b) => b.count - a.count),
        subjects: [...subjectCounts.entries()]
          .map(([value, count]) => ({ value, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 8),
      },
    }
  }

  async getResource(resourceId: string): Promise<Resource | undefined> {
    await latency()
    const raw = resourceById(resourceId)
    if (!raw) return undefined
    this.state.accessCounts[resourceId] = (this.state.accessCounts[resourceId] ?? 0) + 1
    this.commit()
    return withAvailability(this.state, raw)
  }

  async getResources(ids: string[]): Promise<Resource[]> {
    await wait(40)
    return ids
      .map((rid) => resourceById(rid))
      .filter((r): r is Resource => Boolean(r))
      .map((r) => withAvailability(this.state, r))
  }

  async getTrending(department?: string): Promise<TrendingEntry[]> {
    await wait(60)
    const pool = RESOURCES.map((r) => withAvailability(this.state, r))
      .filter((r) => (department ? r.subjects.some((s) => s.includes(department.split(' ')[0])) : true))
    const source = pool.length >= 5 ? pool : RESOURCES.map((r) => withAvailability(this.state, r))
    return [...source]
      .sort((a, b) => b.accessCount - a.accessCount)
      .slice(0, 6)
      .map((r, index) => ({
        resourceId: r.id,
        title: r.title,
        department: r.subjects[0],
        accessCount: r.accessCount,
        delta: [2, -1, 3, 0, 1, -2][index] ?? 0,
      }))
  }

  async getLoans(): Promise<Loan[]> {
    await wait(60)
    const now = Date.now()
    let mutated = false
    this.state.loans = this.state.loans.map((loan) => {
      if (loan.status === 'active' && new Date(loan.dueAt).getTime() < now) {
        mutated = true
        return { ...loan, status: 'overdue' as const }
      }
      return loan
    })
    if (mutated) this.commit()
    return out(this.mine(this.state.loans))
  }

  async getHolds(): Promise<Hold[]> {
    await wait(60)
    return out(this.mine(this.state.holds))
  }

  async checkout(resourceId: string): Promise<Loan> {
    await latency()
    const { user } = this.session()
    const resource = resourceById(resourceId)
    if (!resource) throw new ApiError('That record could not be found in the catalogue.', 'not_found')

    const current = withAvailability(this.state, resource)
    if (current.copiesAvailable == null) {
      throw new ApiError('This is an electronic resource — open it instead of borrowing.', 'unavailable')
    }
    if (current.copiesAvailable <= 0) {
      throw new ApiError('All copies are out on loan. Place a hold to join the queue.', 'unavailable')
    }

    const rules = LOAN_RULES[user.role]
    const myLoans = this.mine(this.state.loans)
    const activeCount = myLoans.filter((l) => l.status !== 'returned').length
    if (activeCount >= rules.limit) {
      throw new ApiError(
        `You already have ${rules.limit} items on loan, the maximum for your borrower category.`,
        'limit_reached',
      )
    }
    if (myLoans.some((l) => l.resourceId === resourceId && l.status !== 'returned')) {
      throw new ApiError('You already have this item on loan.', 'limit_reached')
    }

    const now = new Date()
    const loan: Loan = {
      id: id('loan'),
      resourceId,
      checkedOutAt: now.toISOString(),
      dueAt: addDays(now, rules.days).toISOString(),
      renewals: 0,
      maxRenewals: rules.renewals,
      status: 'active',
    }
    this.state.loans = [loan, ...this.state.loans]
    this.state.owners[loan.id] = user.borrowerNumber
    this.state.availability[resourceId] = (this.state.availability[resourceId] ?? 0) - 1
    // Borrowing satisfies only your own reservation; other people keep their place.
    this.state.holds = this.state.holds.filter(
      (h) => !(h.resourceId === resourceId && (this.state.owners[h.id] ?? user.borrowerNumber) === user.borrowerNumber),
    )
    this.commit()
    return out(loan)
  }

  async renew(loanId: string): Promise<Loan> {
    await latency()
    this.assertMine(loanId)
    const loan = this.state.loans.find((l) => l.id === loanId)
    if (!loan) throw new ApiError('That loan is no longer on your record.', 'not_found')
    if (loan.status === 'returned') throw new ApiError('This item has already been returned.', 'unavailable')
    if (loan.renewals >= loan.maxRenewals) {
      throw new ApiError('This item has reached its renewal limit — please return it to the desk.', 'limit_reached')
    }
    const rules = LOAN_RULES[this.session().user.role]
    const renewed: Loan = {
      ...loan,
      renewals: loan.renewals + 1,
      dueAt: addDays(new Date(), rules.days).toISOString(),
      status: 'active',
    }
    this.state.loans = this.state.loans.map((l) => (l.id === loanId ? renewed : l))
    this.commit()
    return out(renewed)
  }

  async returnLoan(loanId: string): Promise<Loan> {
    await latency()
    this.assertMine(loanId)
    const loan = this.state.loans.find((l) => l.id === loanId)
    if (!loan) throw new ApiError('That loan is no longer on your record.', 'not_found')
    const returned: Loan = { ...loan, status: 'returned', returnedAt: new Date().toISOString() }
    this.state.loans = this.state.loans.map((l) => (l.id === loanId ? returned : l))
    this.state.availability[loan.resourceId] = (this.state.availability[loan.resourceId] ?? 0) + 1
    this.promoteNextHold(loan.resourceId)
    this.commit()
    return out(returned)
  }

  /**
   * A returned copy satisfies the front of the reservation queue.
   *
   * Koha does this itself; the demo backend mirrors it so the hold-ready
   * notification is reachable without a live ILMS behind the app.
   */
  private promoteNextHold(resourceId: string) {
    const queue = this.state.holds
      .filter((h) => h.resourceId === resourceId && h.status === 'pending')
      .sort((a, b) => a.queuePosition - b.queuePosition || a.placedAt.localeCompare(b.placedAt))

    const next = queue[0]
    if (!next) return

    this.state.holds = this.state.holds.map((hold) =>
      hold.id === next.id
        ? {
            ...hold,
            status: 'ready' as const,
            queuePosition: 0,
            // Collection window: uncollected items go back on the shelf.
            expiresAt: addDays(new Date(), 7).toISOString(),
          }
        : hold.resourceId === resourceId && hold.status === 'pending'
          ? { ...hold, queuePosition: Math.max(1, hold.queuePosition - 1) }
          : hold,
    )
  }

  async placeHold(resourceId: string): Promise<Hold> {
    await latency()
    const me = this.me()
    const resource = resourceById(resourceId)
    if (!resource) throw new ApiError('That record could not be found in the catalogue.', 'not_found')
    if (this.mine(this.state.holds).some((h) => h.resourceId === resourceId && h.status !== 'cancelled')) {
      throw new ApiError('You already have a hold on this item.', 'limit_reached')
    }
    const hold: Hold = {
      id: id('hold'),
      resourceId,
      placedAt: new Date().toISOString(),
      queuePosition: 1 + Math.floor(Math.random() * 3),
      status: 'pending',
      expiresAt: addDays(new Date(), 21).toISOString(),
    }
    this.state.holds = [hold, ...this.state.holds]
    this.state.owners[hold.id] = me
    this.commit()
    return out(hold)
  }

  async cancelHold(holdId: string): Promise<void> {
    await latency()
    this.assertMine(holdId)
    this.state.holds = this.state.holds.filter((h) => h.id !== holdId)
    this.commit()
  }

  async getSpaces(): Promise<StudySpace[]> {
    await wait(60)
    const today = new Date().toISOString().slice(0, 10)
    return STUDY_SPACES.map((space) => ({
      ...space,
      bookedSlots: [
        ...space.bookedSlots,
        ...this.state.bookings.filter((b) => b.spaceId === space.id && b.date === today).map((b) => b.slot),
      ],
    }))
  }

  async bookSpace(spaceId: string, date: string, slot: string): Promise<SpaceBooking> {
    await latency()
    const me = this.me()
    const space = STUDY_SPACES.find((s) => s.id === spaceId)
    if (!space) throw new ApiError('That space is not bookable.', 'not_found')
    const clash = this.state.bookings.some(
      (b) => b.spaceId === spaceId && b.date === date && b.slot === slot,
    )
    const today = new Date().toISOString().slice(0, 10)
    if (clash || (date === today && space.bookedSlots.includes(slot))) {
      throw new ApiError('That slot has just been taken. Choose another time.', 'unavailable')
    }
    const booking: SpaceBooking = {
      id: id('bk'),
      spaceId,
      spaceName: space.name,
      date,
      slot,
      createdAt: new Date().toISOString(),
    }
    this.state.bookings = [booking, ...this.state.bookings]
    this.state.owners[booking.id] = me
    this.commit()
    return out(booking)
  }

  async cancelBooking(bookingId: string): Promise<void> {
    await latency()
    this.assertMine(bookingId)
    this.state.bookings = this.state.bookings.filter((b) => b.id !== bookingId)
    this.commit()
  }

  async getBookings(): Promise<SpaceBooking[]> {
    await wait(40)
    return out(this.mine(this.state.bookings))
  }

  /**
   * Resolve a credential against the directory.
   *
   * Deriving a member from the credential itself would make every string a
   * valid recipient: a mistyped digit would resolve to a different,
   * plausible-looking person and the XP would be gone. Only borrowers this
   * device actually knows about resolve.
   */
  async lookupMember(identifier: string): Promise<TransferTarget | undefined> {
    await wait(80)
    const trimmed = identifier.trim()
    if (trimmed.length < 3) return undefined

    const me = this.session().user
    const borrowerNumber = profileFor(trimmed).borrowerNumber
    if (borrowerNumber === me.borrowerNumber) {
      throw new ApiError('That is your own account.', 'limit_reached')
    }
    return this.state.members[borrowerNumber]
  }

  async sendXp(identifier: string, amount: number, note?: string): Promise<TransferResult> {
    await latency()
    const me = this.session().user

    if (!Number.isFinite(amount) || amount < MIN_TRANSFER) {
      throw new ApiError(`The smallest transfer is ${MIN_TRANSFER} XP.`, 'limit_reached')
    }
    const whole = Math.floor(amount)

    const recipient = await this.lookupMember(identifier)
    if (!recipient) throw new ApiError('No member matches that number.', 'not_found')

    // Can they afford it? Without this the balance never moves and XP can be
    // sent without limit — the backend owns the wallet, so the backend has to
    // be the one that says no. Mirrors `server/src/transfers.ts`.
    const funds = this.wallet(me.borrowerNumber)
    if (funds.balance < whole) {
      throw new ApiError(
        `You have ${funds.balance} XP to spend, which is less than ${whole}.`,
        'limit_reached',
      )
    }

    // The weekly ceiling is enforced here, not in the browser, because a limit
    // a client enforces is not a limit.
    const key = `${me.borrowerNumber}:${weekKeyFor(new Date())}`
    const alreadySent = this.state.sentByWeek[key] ?? 0
    if (alreadySent + whole > WEEKLY_TRANSFER_LIMIT) {
      throw new ApiError(
        `That would pass your weekly limit of ${WEEKLY_TRANSFER_LIMIT} XP. You have ${
          WEEKLY_TRANSFER_LIMIT - alreadySent
        } XP left to send this week.`,
        'limit_reached',
      )
    }

    const at = new Date().toISOString()
    const transferId = id('xfer')
    const inbox = (this.state.inbox[recipient.id] ??= [])
    if (inbox.length >= MAX_INBOX) {
      throw new ApiError(
        'That member has too much uncollected XP waiting. Ask them to open REACH, then try again.',
        'limit_reached',
      )
    }

    this.state.sentByWeek[key] = alreadySent + whole
    this.moveWallet(me.borrowerNumber, { sent: whole })
    inbox.push({ id: transferId, fromName: me.name, fromId: me.borrowerNumber, amount: whole, note, at })
    this.commit()

    return { transferId, recipient, amount: whole, at }
  }

  /**
   * What is waiting for this member. Reading does not consume: delivery is
   * at-least-once, and the client acknowledges only once the credit is applied
   * and persisted. Clearing on read would lose the XP outright if the tab died
   * in between — the recipient's device is the one place it could not be
   * recovered from.
   */
  async listIncomingXp(): Promise<IncomingTransfer[]> {
    await wait(60)
    return out(this.state.inbox[this.me()] ?? [])
  }

  async acknowledgeXp(ids: string[]): Promise<void> {
    await wait(40)
    const me = this.me()
    const done = new Set(ids)
    const waiting = this.state.inbox[me] ?? []

    // Credit exactly what is removed, which is what makes this idempotent: a
    // repeated acknowledgement finds nothing left and so adds nothing. This
    // was missing, so received XP showed in the history and never reached the
    // balance.
    const claimed = waiting.filter((transfer) => done.has(transfer.id))
    this.state.inbox[me] = waiting.filter((transfer) => !done.has(transfer.id))
    const credited = claimed.reduce((sum, transfer) => sum + transfer.amount, 0)
    if (credited > 0) this.moveWallet(me, { received: credited })
    this.commit()
  }


  // ----------------------------------------------------------- wallet ----

  /**
   * Record what the member did and decide what it is worth.
   *
   * Mirrors `server/src/xp.ts`: the same values, the same daily caps, the same
   * once-a-week bonus. Two backends sit behind one interface, and if they
   * disagree the app behaves differently depending on which is configured.
   */
  async recordActivity(input: RecordActivityInput): Promise<ActivityReceipt> {
    await wait(60)
    const me = this.me()
    const now = new Date()
    const nowIso = now.toISOString()
    const ledger = (this.state.activity[me] ??= [])

    const cap = DAILY_CAPS[input.kind]
    const today = nowIso.slice(0, 10)
    const usedToday = cap
      ? ledger.filter((entry) => entry.kind === input.kind && entry.at.slice(0, 10) === today).length
      : 0
    const earned = cap == null || usedToday < cap

    const activity: Activity = {
      id: id('act'),
      kind: input.kind,
      xp: earned ? XP_VALUES[input.kind] : 0,
      resourceId: input.resourceId,
      resourceTitle: input.resourceTitle,
      at: nowIso,
    }
    ledger.unshift(activity)

    let bonus: Activity | undefined
    const week = weekKeyFor(now)
    const paid = (this.state.bonusWeeks[me] ??= [])
    if (earned && !paid.includes(week)) {
      const weekTotal = ledger
        .filter((entry) => weekKeyFor(new Date(entry.at)) === week)
        .reduce((sum, entry) => sum + entry.xp, 0)
      if (weekTotal >= WEEKLY_XP_GOAL) {
        paid.push(week)
        bonus = { id: id('act'), kind: 'weekly_goal_bonus', xp: XP_VALUES.weekly_goal_bonus, at: nowIso }
        ledger.unshift(bonus)
      }
    }

    if (ledger.length > 500) ledger.length = 500
    this.commit()

    const totalXp = ledger.reduce((sum, entry) => sum + entry.xp, 0)
    return out({ activity, bonus, totalXp, level: levelFromXp(totalXp).level, earned })
  }

  private counters(borrower: string) {
    return this.state.walletCounters[borrower] ?? { spent: 0, sent: 0, received: 0 }
  }

  private moveWallet(borrower: string, change: Partial<{ spent: number; sent: number; received: number }>) {
    const current = (this.state.walletCounters[borrower] ??= { spent: 0, sent: 0, received: 0 })
    current.spent += change.spent ?? 0
    current.sent += change.sent ?? 0
    current.received += change.received ?? 0
  }

  private wallet(borrower: string): Wallet {
    const earned = (this.state.activity[borrower] ?? []).reduce((sum, entry) => sum + entry.xp, 0)
    const { spent, sent, received } = this.counters(borrower)
    return { earned, received, spent, sent, balance: earned + received - spent - sent }
  }

  async getWallet(): Promise<Wallet> {
    await wait(40)
    return this.wallet(this.me())
  }

  async listVouchers(): Promise<Voucher[]> {
    await wait(40)
    const now = Date.now()
    return out(
      (this.state.vouchers[this.me()] ?? []).map((voucher) =>
        voucher.status === 'active' && new Date(voucher.expiresAt).getTime() < now
          ? { ...voucher, status: 'expired' as const }
          : voucher,
      ),
    )
  }

  async redeemReward(rewardId: string): Promise<{ voucher: Voucher; wallet: Wallet }> {
    await latency()
    const me = this.me()
    const reward = rewardById(rewardId)
    if (!reward) throw new ApiError('No such reward.', 'not_found')

    const before = this.wallet(me)
    if (before.balance < reward.cost) {
      throw new ApiError(
        `That costs ${reward.cost} XP and you have ${before.balance}.`,
        'limit_reached',
      )
    }

    const taken = new Set(
      Object.values(this.state.vouchers).flatMap((list) => list.map((v) => v.code)),
    )
    const issuedAt = new Date()
    const expiresAt = addDays(issuedAt, reward.validForDays)
    const voucher: Voucher = {
      id: id('v'),
      rewardId: reward.id,
      name: reward.name,
      cost: reward.cost,
      code: mintCode(taken),
      issuedAt: issuedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      status: 'active',
    }

    this.moveWallet(me, { spent: reward.cost })
    ;(this.state.vouchers[me] ??= []).unshift(voucher)
    this.commit()
    return out({ voucher, wallet: this.wallet(me) })
  }

  async useVoucher(voucherId: string): Promise<Voucher> {
    await latency()
    const me = this.me()
    const voucher = (this.state.vouchers[me] ?? []).find((v) => v.id === voucherId)
    if (!voucher) throw new ApiError('No such voucher on your account.', 'not_found')
    // Idempotent: presenting a code twice is not two rewards.
    if (voucher.status === 'used') return voucher
    if (new Date(voucher.expiresAt).getTime() < Date.now()) {
      throw new ApiError('That voucher has expired.', 'unavailable')
    }
    voucher.status = 'used'
    voucher.usedAt = new Date().toISOString()
    this.commit()
    return out(voucher)
  }

  async requestConsultation(
    input: Omit<ConsultationRequest, 'id' | 'submittedAt' | 'status'>,
  ): Promise<ConsultationRequest> {
    await latency()
    this.session()
    const request: ConsultationRequest = {
      ...input,
      id: id('con'),
      submittedAt: new Date().toISOString(),
      status: 'submitted',
    }
    this.state.consultations = [request, ...this.state.consultations]
    this.commit()
    return request
  }
}
