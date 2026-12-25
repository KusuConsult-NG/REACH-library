/**
 * The numbers that have to match the web app exactly.
 *
 * These live in their own module, with no imports of any kind, so the app's
 * test suite can import this file directly and fail if the two copies ever
 * drift — see `src/config/parity.test.ts` in the web app. A comment saying
 * "change one, change both" is a hope; a test is a guarantee.
 *
 * Drift here is not a crash, which is what makes it worth catching: the app
 * would quietly quote one price and the server charge another, and the member
 * would see a redemption fail for no reason they could act on.
 */

export const XP_VALUES = {
  opac_browse: 5,
  eresource_access: 10,
  resource_download: 20,
  reservation: 30,
  physical_borrow: 50,
  weekly_goal_bonus: 40,
  streak_bonus: 15,
} as const

export const DAILY_CAPS = {
  opac_browse: 6,
  eresource_access: 12,
  resource_download: 10,
} as const

export const LEVEL_THRESHOLDS = [
  0, 100, 250, 500, 850, 1300, 1900, 2650, 3550, 4600, 5900, 7400, 9100, 11000, 13200,
] as const

export const WEEKLY_XP_GOAL = 150
