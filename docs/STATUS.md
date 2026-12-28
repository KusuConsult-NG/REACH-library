# Where this stands

A snapshot for picking the project back up. The README explains how things work; this says what is
running, what has actually been verified, and what is waiting on a person.

## Running right now

| What | Where | State |
| --- | --- | --- |
| The PWA | https://kusuconsult-ng.github.io/REACH-library/ | Live, current, self-contained |
| The API | https://reach-api-xinu.onrender.com | Live, Frankfurt, free plan |

The published app runs on its own seeded backend, **not** the API: it is instant, works offline, and
cannot be broken by the API sleeping. That is deliberate. Point a build at the API with
`VITE_API_BASE_URL=https://reach-api-xinu.onrender.com/api npm run build` when you want the real
stack.

## Waiting on a person

1. **The default branch is still `claude/reach-library-mobile-prd-wvlt9m`.** GitHub Pages only
   deploys from the default branch, so work pushed to the renamed branch does not publish on its
   own — it has to be mirrored to the old name as well. Switching the default (Settings → General →
   Default branch → `claude/reach-library-prd-wvlt9m`) ends that, and the old branch can then be
   deleted. Two clicks; nothing else depends on it.
2. **Koha, the university IdP and EZproxy.** Every route shape in `BACKEND.md` comes from
   documentation, not from your servers. None of it has been tried against a real instance. This is
   the largest untested assumption in the project.
3. **Decisions that cost money.** The API is on Render's free plan, which means it sleeps after
   idle — the first request afterwards takes about a minute — and has no disk, so XP, bookings and
   vouchers reset on every deploy. Both are fixed by a paid instance with a disk, and neither should
   be decided by anyone but you.

## Verified, and how

Not "the tests pass" — these were each driven in a real browser or against the live service.

- **The wallet.** Earned 315 XP over five borrows, redeemed a 300 XP reward, balance fell to 15, and
  the voucher survived a reload because it is read back from the backend.
- **The live API.** Signed in, searched, borrowed and read the wallet against
  `reach-api-xinu.onrender.com` from a browser, with no failed requests. This is the only exercise
  the live-backend adapter gets: it is tree-shaken out of the published build, so the ordinary test
  run never touches it.
- **Offline.** Went offline, earned XP on two screens, came back: two activities queued, the queue
  flushed, the balance reconciled.
- **Transfers.** Sent 50 XP between two members on the live site: the sender's balance fell by 50,
  the recipient's rose by 50, and a replayed acknowledgement credited nothing twice. This is the
  test that found the demo backend moving transfers between inboxes without touching either wallet.
- **Accessibility.** `npm run a11y` — axe, WCAG 2.1 A/AA, 13 routes × 2 themes × 2 widths, clean.
- **Layout.** Sidebar at 1440, 1024, 900 and 820; bottom bar at 760 and 412.

238 automated tests: 187 in the app, 51 in the proxy. CI runs both on every push.

## Known limits

- **Sign-in is not real.** With no IdP the API accepts any username and a four-character password,
  which is why it takes `ALLOW_DEV_IDENTITIES=true` and says `idp: open-demo` on `/api/health`.
  Nothing real sits behind it, but anyone with the URL can use it.
- **The proxy rewrites its whole JSON store on every write.** Fine for a few hundred records,
  not for a campus. The read and write are in one module (`server/src/store.ts`) so the swap to a
  database is contained.
- **Push notifications are in-app only.** Delivery to a backgrounded device needs FCM credentials.
- **Desk-side voucher validation.** Staff can be shown a code, but there is no staff-facing endpoint
  to verify or redeem one; a member marks their own voucher used. That needs staff authentication,
  which needs the IdP.
