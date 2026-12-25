import { describe, expect, it } from 'vitest'
import { DAILY_CAPS, LEVEL_THRESHOLDS, WEEKLY_XP_GOAL, XP_VALUES } from './xp'
import { REWARDS } from './rewards'
import {
  DAILY_CAPS as SERVER_CAPS,
  LEVEL_THRESHOLDS as SERVER_THRESHOLDS,
  WEEKLY_XP_GOAL as SERVER_GOAL,
  XP_VALUES as SERVER_XP,
} from '../../server/src/xp-values'
import { REWARDS as SERVER_REWARDS } from '../../server/src/rewards'

/**
 * The app and the proxy each hold a copy of these.
 *
 * They have to: the app renders the catalogue and estimates XP offline, with
 * no server to ask, while the server settles what anything actually costs.
 * Two copies of a number held together by a comment is a bug waiting for
 * whoever edits one of them — and a silent one. Nothing would crash. The app
 * would quote 300 XP, the server would charge 500, and the member would watch
 * a redemption fail for a reason they could neither see nor act on.
 *
 * These compare the two directly, so that edit fails here instead.
 */

describe('XP values match between the app and the proxy', () => {
  it('awards the same XP for every activity', () => {
    expect(XP_VALUES).toEqual(SERVER_XP)
  })

  it('applies the same daily caps', () => {
    expect(DAILY_CAPS).toEqual(SERVER_CAPS)
  })

  it('uses the same level thresholds', () => {
    expect(LEVEL_THRESHOLDS).toEqual([...SERVER_THRESHOLDS])
  })

  it('sets the same weekly goal', () => {
    expect(WEEKLY_XP_GOAL).toBe(SERVER_GOAL)
  })
})

describe('the rewards catalogue matches between the app and the proxy', () => {
  it('offers the same rewards', () => {
    expect(REWARDS.map((reward) => reward.id).sort()).toEqual(
      SERVER_REWARDS.map((reward) => reward.id).sort(),
    )
  })

  it('prices and dates them identically', () => {
    for (const reward of REWARDS) {
      const theirs = SERVER_REWARDS.find((candidate) => candidate.id === reward.id)
      expect(theirs, `the proxy has no reward "${reward.id}"`).toBeDefined()
      // The price is the one that matters: the server charges it.
      expect(theirs!.cost, `cost of "${reward.id}"`).toBe(reward.cost)
      expect(theirs!.validForDays, `validity of "${reward.id}"`).toBe(reward.validForDays)
      expect(theirs!.name, `name of "${reward.id}"`).toBe(reward.name)
      expect(theirs!.kind, `kind of "${reward.id}"`).toBe(reward.kind)
    }
  })

  it('tells desk staff the same thing to do', () => {
    for (const reward of REWARDS) {
      const theirs = SERVER_REWARDS.find((candidate) => candidate.id === reward.id)
      expect(theirs!.fulfilment, `fulfilment of "${reward.id}"`).toBe(reward.fulfilment)
    }
  })
})
