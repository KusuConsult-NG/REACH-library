# REACH — University of Jos Library

**R**esource · **E**ngagement · **A**cademic · **C**ommunity · **H**ub

An installable Progressive Web App that puts the University of Jos Library into students' and
researchers' daily workflow: search the catalogue, borrow and renew books, reach subscribed
e-resources and the institutional repository, book a study space — and earn XP for every genuine
interaction with a library resource.

The PWA covers the full MVP scope of the REACH product requirements document, and runs on seeded
local data out of the box so it can be installed, demonstrated and usability-tested before the Koha
and SSO integrations are live.

**Running now:** the app at <https://kusuconsult-ng.github.io/REACH-library/> and the API at
<https://reach-api-xinu.onrender.com>. [`docs/STATUS.md`](docs/STATUS.md) says what is verified,
what is waiting on a person, and where the limits are.

---

## Quick start

```bash
npm install
npm run dev          # http://localhost:5173
```

Sign in with any username and a password of four characters or more — the bundled demo backend
issues a session and derives a plausible borrower profile from the credential. A username starting
`pg` is treated as a postgraduate, `dr`/`prof`/`staff` as faculty; that changes the loan allowance
and loan period.

```bash
npm run build        # typecheck + production build into dist/
npm run preview      # serve the production build (service worker active)
npm test             # 145 unit / integration tests (and `cd server && npm test` for 51 more)
```

The service worker is only registered in a production build, so use `npm run preview` to exercise
installability and offline behaviour.

```bash
npm run build && npm run preview &
npm run a11y         # axe: 13 routes x 2 themes x 2 widths, WCAG 2.1 A/AA
```

To trace the seams where this app actually goes wrong — which borrower owns a piece of state, whether
a write reached disk, whether a response arrived before something newer — turn on tracing from the
console on any build, including a deployed one:

```js
localStorage.setItem('reach:debug', '1'); location.reload()
```

Then filter the console on `reach:identity`, `reach:persist`, `reach:transfer`, `reach:api`,
`reach:queue` or `reach:search`. See [`src/services/debug.ts`](src/services/debug.ts).

## What is implemented

| PRD section | Status in this build |
| --- | --- |
| 3.1 Authentication & profile | Sign-in, borrower profile, XP level, current loans, privacy controls |
| 3.2 Resource discovery & access | Catalogue search with facets, filters and sorting; live shelf counts; borrowing, holds, renewals, loan history; e-resource access with proxy pass-through; citation export |
| 3.3 XP reward system | All five PRD earning rules, 15 levels, activity log, weekly goals with bonus, daily caps, spending XP on library rewards, transfers between members |
| 3.4 Notifications | Due-date reminders, overdue notices, hold-ready, new resources by interest, XP milestones, announcements, return confirmations |
| 3.5 Social features | Following, trending by subject, de-identified activity feed, per-feature privacy controls |
| 3.6 Practical tools | Hours and contacts, study-space availability and booking, librarian consultation form, floor maps, FAQs |
| 4.1 Platform support | Installable PWA — one build serves Android, iOS and desktop, with a sidebar layout from 768px up |
| 4.3 Performance | 110 KB gzipped JS, 420 KiB precached shell, offline-readable core screens, queued offline actions |
| 4.4 Security | Token-based sessions, no credentials in the client, backend proxy holds the Koha API key |
| 5.1 Accessibility | WCAG 2.1 A/AA verified with axe across every route, both themes, two widths; keyboard-operable dialogs, labelled controls, visible focus, reduced-motion support |

### XP rules

| Activity | XP | Daily cap |
| --- | --- | --- |
| Browse a catalogue record (OPAC) | 5 | 6 |
| Open an electronic resource | 10 | 12 |
| Download a resource | 20 | 10 |
| Reserve a book | 30 | — |
| Borrow a physical book | 50 | — |
| Weekly goal met | 40 bonus | once per ISO week |

Daily caps are a deliberate addition to the PRD's table: without them the repeatable actions reward
tab-refreshing rather than engagement. Capped activities are still recorded in the activity log, at
zero XP, so the dashboard stays honest about what the user did. All values live in
[`src/config/xp.ts`](src/config/xp.ts).

### Spending and sharing XP

XP is counted twice over, on purpose:

- **Total XP** is everything ever earned. It never falls, and it alone sets the level and the
  engagement figures the library reports under PRD §6.
- **Balance** is what is left to spend. It rises with the same earnings and falls when XP is
  redeemed or sent to someone else.

Keeping them apart is what lets XP be spent at all. Redeeming a reward issues a dated voucher code
to present at the circulation desk — an extra loan slot, printing at the Digital Commons, a week's
extension, priority room booking. Codes avoid `O`, `I`, `S`, `0`, `1` and `5` because they get read
aloud at a desk.

**The backend owns all of it.** The balance is derived from four ledgers rather than stored
(`balance = earned + received − spent − sent`), and the price, the affordability check, the debit
and the code are settled in one call that the client cannot talk its way around. The app used to
mint codes in the browser, which meant a borrower could mint one from the developer console — worth
nothing at a desk. It now reports what the member did to the backend, and takes the backend's figure
for what that is worth.

The client still keeps an optimistic local copy, because the screen has to respond instantly and
keep working with no connection. Activity earned offline is queued and reported on reconnection, and
a wallet sync is skipped while anything is still unreported — otherwise a stale read overwrites a
newer local figure and the member watches XP they just earned drop back to zero.

Members can also send XP to one another from **Spend your XP**. The recipient is resolved and shown
by name, department and borrower number *before* an amount is confirmed, since a mistyped
matriculation number would otherwise send credit to a stranger with no way back. Transfers move the
balance only — a level is never bought — with a 50 XP minimum and a 1,000 XP weekly ceiling enforced
by the backend rather than the browser ([`src/config/transfers.ts`](src/config/transfers.ts)).
Incoming XP is parked for the recipient and collected on their next sign-in. Collection is
at-least-once and application is idempotent — the credit is applied and written to storage *before*
the server is told to drop it — so a tab closed mid-collection redelivers rather than losing the XP.

### Finding things

Search was a substring match: every term in the query had to appear literally in one joined string,
and any term that did not excluded the record outright. That is unforgiving in exactly the way
students are not — "how do buildings resist earthquakes" returned nothing, "structures" missed
*Structural Analysis*, and one typo returned an empty page.

[`src/services/search/engine.ts`](src/services/search/engine.ts) ranks instead of filtering, matching
on any term and rewarding records that cover more of the query:

| | | weight |
| --- | --- | --- |
| exact | the word is there | 1 |
| prefix | `structur` in `structural` | 0.8 |
| stem | `structures` meets `structural` | 0.7 |
| concept | `earthquake` reaches `structural` | 0.45 |
| fuzzy | `chemsitry` reaches `chemistry` | 0.35 |

Field placement counts for more than frequency: a word in the title scores ten times one in the
publisher. Typos use the restricted Damerau distance, so a transposition — the commonest typing
mistake, and the one plain Levenshtein is worst at — costs one edit rather than two.

**It is not semantic, and does not pretend to be.**
[`concepts.ts`](src/services/search/concepts.ts) is a hand-built, auditable map of the vocabulary gap
between how students ask and how a catalogue is written, chosen against what this catalogue actually
holds. When embeddings arrive they become another signal in `rank`, and this stays as the offline
fallback — it costs nothing, works with no connection, and is the only part of search anyone can
explain to a student who asks why a result appeared.

When nothing matches confidently the nearest records are shown *and labelled as such*, because a
list of unrelated books with no explanation reads as a broken search rather than an empty shelf. A
query with no signal at all still returns nothing, which is the honest answer.

Only the app's own backend uses this. Once Koha is connected, Koha does the searching.

### Suggestions, without a model

"Worth a look" on the dashboard is content similarity over what the member has already borrowed,
saved and opened — [`recommend.ts`](src/features/catalogue/recommend.ts). Deliberately not an LLM.
Everything it needs is already on the device, so it is instant, free, works with no connection, and
— the part that matters in a library — **explains itself**. Every suggestion carries the reason it
was picked: *"Because you borrowed Structural Analysis for Civil Engineers"*. A model would cost
money per view to do this worse and more opaquely.

Two things it gets right that a naive subject match does not:

- **A rare subject counts for more than a common one.** "Engineering" shared with a third of the
  catalogue says little; a narrow heading shared with two records says a lot.
- **Breadth is not merit.** A record filed under many subjects overlaps with almost any seed. The
  first version put the Directory of Open Access Journals top for a student who had borrowed a
  structural engineering textbook, because it carries three broad subjects. Dividing by a
  candidate's own breadth fixes that, and popularity is a bounded tiebreaker rather than a term
  that can overturn relevance.

Candidates come from the ordinary search endpoint filtered to the member's subjects, so there is no
new backend route and nothing about what someone reads has to leave the app.

### Two copies of the same numbers

The app and the proxy each hold the XP values, the daily caps, the level thresholds and the rewards
catalogue. They have to: the app renders the catalogue and estimates XP offline with no server to
ask, while the server settles what anything actually costs.

Two copies held together by a comment is a bug waiting for whoever edits one of them, and a silent
one — nothing crashes, the app simply quotes one price while the server charges another and a
member watches a redemption fail for a reason they can neither see nor act on.
[`src/config/parity.test.ts`](src/config/parity.test.ts) compares them directly, so that edit fails
in CI instead. The server's values live in a dependency-free
[`server/src/xp-values.ts`](server/src/xp-values.ts) purely so the app's tests can read them.

### Colour contrast

The README claimed WCAG 2.1 AA for most of this project's life without anything checking it, and when
[`scripts/a11y.mjs`](scripts/a11y.mjs) was finally run it found two real failures:

- The brand blue as **link text** was 4.27:1 on the page, under the 4.5 floor. `--brand-700` had only
  ever been verified the other way round — as a background carrying white text, where it is 4.87:1.
  Being legible *on* a colour and legible *as* a colour are different requirements, and the second is
  stricter. `--link` now names the brand blue that is safe as text: 6.35:1 on the page.
- `--brand-800` had **no dark-theme value at all**, since the first commit. Everything using it
  rendered dark navy on a dark surface — the active sidebar item sat at 2.05:1, effectively
  invisible.

The audit runs against the production preview, reports the colours and ratio axe measured for each
failure so a fix can be chosen numerically, and exits non-zero so it can gate a release.

### It is a web app, not a phone app in a browser

The layout turns into an application layout at **768px**, not 1024: a browser window at half a laptop
screen, or an iPad in portrait, was getting a five-across tab bar stretched over 900px. The sidebar
arrives first and the content column stays single until 1024px, because a window that has room for a
sidebar does not necessarily have room for a sidebar *and* two columns of cards.

Other things a phone app has no use for and a web app is expected to have:

- **The browser tab names the page.** Every route was "REACH — University of Jos Library"; history
  entries and bookmarks were indistinguishable. A record's tab carries the book's title.
- **`/` or Ctrl/Cmd-K** jumps to search from anywhere. The bare `/` is ignored while you are typing
  in a field; the hint in the search bar only appears where there is a pointer and a keyboard.
- **The manifest describes a desktop-capable app.** `orientation: portrait` is gone — it told an
  installing desktop the app only expects to be tall. Added: `display_override`, a
  `focus-existing` launch handler so a link focuses the open window instead of starting a second
  copy, and `screenshots` with a `form_factor: wide` entry, which is how the install UI learns this
  is not mobile-only. Jump-list shortcuts were pointing at absolute `/search`, which breaks on a
  sub-path deployment; they are relative now, like `start_url` and `scope`.

The screenshots are generated from the running build by
[`scripts/screenshots.mjs`](scripts/screenshots.mjs), so they cannot quietly stop resembling the app.

### Shelf counts and what you can take away

Every physical record shows what is actually on the shelf — "3 of 5 on the shelf", "Last copy on the
shelf", "All 8 copies are on loan" — on the search card and again, spelled out with the shelf mark, on
the record itself. The count is re-read from the backend after every checkout, return, hold and
cancellation, and pushed into both the record cache and any open result list: borrowing the last copy
has to change what the next person sees, or they tap Borrow and are refused by the server. When
nothing is on the shelf the page offers a hold instead of a borrow.

The library does not own the full text of most of what it catalogues — that sits with publishers
behind the institutional subscription — so the app is explicit about which is which:

- **Full text with a real URL** opens or downloads through the library proxy, and earns the access or
  download XP.
- **Repository-hosted records** (`/repository/...`) say plainly that the repository is not connected
  to this build, rather than opening a dead tab. The buttons are disabled, not decorative.
- **The catalogue record itself** is always available: copy the reference, export a `.ris` for Zotero,
  Mendeley or EndNote, or save the whole record as text. These are generated on the device, so they
  work offline — and they earn no XP, because paying for a file the app made itself would reward
  tapping rather than reading.

### Upgrading a device that already has saved state

Redux `preloadedState` *replaces* a slice rather than merging with the reducer's initial state, so
every field added after a user last wrote their state would arrive as `undefined` — and one
`undefined.filter(...)` in a screen takes the whole app down, not just that screen. Rather than a
hand-written migration per field (which is one forgotten line away from a white page every time),
`loadPersisted` merges the saved copy over the reducers' own defaults: saved values always win,
defaults only fill gaps, and a slice saved as junk falls back to its initial state. Boot is wrapped
too, because a throw there happens before React exists and no boundary can catch it.

Screens are individually wrapped in an [error boundary](src/components/ErrorBoundary.tsx), so a
failure shows a message with the shell and navigation intact — and offers to clear saved data, which
is the one repair a user can carry out themselves.

### Whose data is whose

Three scopes, and most bugs in this app have been a confusion between them:

| Scope | Examples | Where it lives |
| --- | --- | --- |
| The device | Theme | Survives everything, including a change of borrower |
| The borrower | XP, vouchers, transfers, loans, holds, bookings, notifications, offline queue | Cleared when a *different* borrower signs in — never on your own sign-out |
| The library | Catalogue, availability, room bookings as seen by others, hold queues | Backend; shared by everyone |

A shared library machine is the normal case, so signing in as someone else drops the previous
borrower's record — including their queued offline actions, which would otherwise replay under the
new session. Signing out and back in as yourself keeps everything: with XP held on the device,
clearing it there would destroy it.

## Architecture

```
src/            The PWA
  app/          Redux store, persistence middleware, typed hooks
  components/   App shell, icons, shared primitives, XP and resource cards
  config/       XP values, caps, level thresholds
  features/     One folder per domain: auth, catalogue, circulation, xp,
                notifications, social, offline sync, ui
  screens/      One component per route
  services/     API abstraction (mock + Koha adapters), storage helpers
  styles/       Design tokens, base styles, component styles

server/         The API proxy in front of Koha and the university IdP
  src/routes/   auth, catalogue, circulation, spaces, consultations, activity
  src/koha/     Koha REST client and record mapping
  src/fixtures/ Dev catalogue, so the stack runs before credentials exist
```

**The API boundary is the important seam.** Every screen and slice depends only on the `LibraryApi`
interface in [`src/services/api/types.ts`](src/services/api/types.ts). Two implementations satisfy
it:

- `MockLibraryApi` — seeded catalogue, circulation rules, holds, bookings, persisted to
  `localStorage`. Used whenever `VITE_API_BASE_URL` is unset.
- `KohaLibraryApi` — calls the REACH Express proxy in [`server/`](server), which fronts Koha's REST
  API and the university IdP. See [`docs/BACKEND.md`](docs/BACKEND.md) for the route contract.

Switching between them changes no UI code.

### The deployed API

A live instance of the proxy runs at **https://reach-api-xinu.onrender.com** (Frankfurt, the closest
Render region to Jos). `GET /api/health` reports what it actually is:

```json
{ "status": "ok", "koha": "fixture", "idp": "open-demo", "demo": true }
```

Three things that deployment is honest about, and which decide when it is safe to point real users
at it:

- **`idp: open-demo` means sign-in is not real.** With no university identity provider the API
  accepts any username with a four-character password, so this instance is open to whoever has the
  URL. It takes `ALLOW_DEV_IDENTITIES=true` to run that way — the process otherwise refuses to start
  in production, so no deployment becomes open by forgetting something.
- **Storage is ephemeral.** The free instance has no disk, so bookings, XP and transfers reset on
  every deploy and restart. A persistent disk or a database is a prerequisite for anything real.
- **The free plan sleeps.** After a period without traffic the instance spins down and the next
  request pays a cold start of roughly a minute.

The PWA still ships against its own seeded backend, not this API, which is why the public build is
instant and works offline. Point a build at the live API with:

```bash
VITE_API_BASE_URL=https://reach-api-xinu.onrender.com/api npm run build
```

### Running the full stack

The proxy starts in fixture mode with no configuration, so both halves run together today:

```bash
cd server && npm install && npm start        # http://localhost:8080
# in another shell, from the repository root:
VITE_API_BASE_URL=http://localhost:8080/api npm run dev
```

Set `CORS_ORIGINS=http://localhost:5173` for the proxy so the browser is allowed to call it. See
[`server/README.md`](server/README.md) for going live against real Koha and SSO credentials.

### State and persistence

Redux Toolkit holds all app state. A middleware persists the user-owned slices (profile,
preferences, XP, loans, notifications) plus the theme and the offline queue, debounced and flushed
on `pagehide`, so a backgrounded app never loses a queued action.

### Offline behaviour

- The app shell, catalogue reads and images are cached by Workbox.
- Loans, saved records, recently viewed items and the XP log stay readable with no connection.
- Renewals and reservations made offline are applied locally and queued; the queue is replayed in
  order on reconnection. Operations the server permanently rejects are dropped so the queue cannot
  wedge.
- Borrowing a physical copy always requires a connection — the item has to be issued.

### Privacy

Borrowing history is sensitive. Activity sharing is **off by default**, the activity feed names a
cohort ("a postgraduate in Law") and never a person, and every social surface has its own switch in
Settings.

## Configuration

Copy `.env.example` to `.env.local`:

| Variable | Effect |
| --- | --- |
| `VITE_API_BASE_URL` | Point at the REACH proxy; unset means run on seeded local data |
| `VITE_PROXY_BASE` | EZproxy-style prefix for off-campus e-resource access |
| `REACH_BASE` | Build-time base path, e.g. `/REACH-library/` for a project GitHub Pages site |

## Deployment

`npm run build` produces a static `dist/` — any static host will serve it. The included workflow
(`.github/workflows/deploy.yml`) publishes to GitHub Pages on push to `main`. For a production
deployment, host it alongside the API proxy on university infrastructure so e-resource
authentication and the Koha calls share an origin.

A PWA must be served over HTTPS for the service worker to register.

## Branding

### Colours

The palette follows the University of Jos branding used by the earlier REACH app
([KusuConsult-NG/Reach-old](https://github.com/KusuConsult-NG/Reach-old)): **sky blue as the
primary, deep navy as the accent, no gold**. Colours are tokens in
[`src/styles/tokens.css`](src/styles/tokens.css).

Two values from that app are used differently here, because they do not pass a contrast check:

| Source value | Problem | What this app does |
| --- | --- | --- |
| `#0EA5E9` sky, with white text | 2.77:1 — fails AA | Sky is the chrome and tint colour; `#0369A1` (5.93:1) carries white text |
| `#10B981` emerald, as text | 2.54:1 on white — fails AA | Emerald stays a fill; `#047857` is used for text |

The chrome surfaces (`--topbar-*`, `--hero-*`, `--auth-*`) carry their own foreground token rather
than inheriting `--text`, because the app bar and XP hero flip from sky blue with navy text in
light mode to navy with white text in dark mode. Both directions are checked at AA, so if you
re-tint them, re-check the pairs.

### The university emblem

The official assets, taken from the earlier app, live in two files:

| File | Where it appears |
| --- | --- |
| `public/logo-unijos.png` | The crest, cropped from the official wordmark and scaled. App bar, and anywhere a square mark is needed |
| `public/logo-unijos-wordmark.png` | The full "University of Jos" wordmark. Sign-in screen |

Replace either file and every surface picks it up — `UniversityLogo` and `UniversityWordmark` in
[`src/components/UniversityLogo.tsx`](src/components/UniversityLogo.tsx) read from those paths and
nothing else changes. The crest is also composited onto navy to produce the installed-app icons in
`public/icons/` and the favicon; re-run the generator or replace those PNGs directly if the source
artwork changes.

## Not in this build

Phase 2 and 3 items from the PRD — badges, challenges and leaderboards beyond the XP core,
AI-powered recommendations, researcher portfolios, citation management, forums, the grants database
and the researcher analytics dashboard. The XP and social models were shaped with them in mind.
