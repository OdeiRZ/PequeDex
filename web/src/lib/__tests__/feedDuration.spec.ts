import { describe, expect, it } from 'vitest'
import { MAX_FEED_MINUTES, feedMinutesForElapsed } from '@/lib/feedDuration'

describe('feedMinutesForElapsed', () => {
  it('rounds up to the nearest option up to 45 minutes', () => {
    expect(feedMinutesForElapsed(0)).toBe(5)
    expect(feedMinutesForElapsed(5)).toBe(5)
    expect(feedMinutesForElapsed(11)).toBe(15)
    expect(feedMinutesForElapsed(31)).toBe(45)
    expect(feedMinutesForElapsed(45)).toBe(45)
  })

  it('uses the real elapsed time beyond 45 minutes instead of cutting it to 45', () => {
    expect(feedMinutesForElapsed(45.4)).toBe(45)
    expect(feedMinutesForElapsed(46)).toBe(46)
    expect(feedMinutesForElapsed(62.4)).toBe(62)
    expect(feedMinutesForElapsed(62.6)).toBe(63)
  })

  it('caps a forgotten feed at the maximum', () => {
    expect(feedMinutesForElapsed(60 * 24)).toBe(MAX_FEED_MINUTES)
  })

  it('treats negative elapsed time as zero', () => {
    expect(feedMinutesForElapsed(-3)).toBe(5)
  })
})
