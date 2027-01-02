import { describe, expect, it } from 'vitest'
import { feedDefaults } from '@/lib/feedDefaults'
import type { Feed, TimelineEntry } from '@/stores/babies'

function feed(data: Partial<Feed>): TimelineEntry {
  return {
    type: 'feed',
    at: '2027-01-01T10:00:00Z',
    data: {
      id: 1,
      baby_id: 1,
      user_id: 1,
      type: 'pecho',
      side: null,
      milk_type: null,
      amount_ml: null,
      started_at: '2027-01-01T10:00:00Z',
      ended_at: null,
      notes: null,
      ...data,
    },
  }
}

const breast = (side: Feed['side'], milk: Feed['milk_type'] = 'leche') =>
  feed({ type: 'pecho', side, milk_type: milk })
const bottle = (ml: number) => feed({ type: 'biberon', amount_ml: ml })

describe('feedDefaults', () => {
  it('starts from the usual values with nothing logged', () => {
    expect(feedDefaults([])).toEqual({
      type: 'pecho',
      side: 'izquierdo',
      lastSide: null,
      milkType: 'leche',
      amountMl: 10,
    })
  })

  it('suggests the other breast, looking past bottles', () => {
    expect(feedDefaults([bottle(90), breast('izquierdo'), breast('derecho')])).toMatchObject({
      side: 'derecho',
      lastSide: 'izquierdo',
    })
    expect(feedDefaults([breast('derecho')])).toMatchObject({ side: 'izquierdo' })
    expect(feedDefaults([breast('ambos')])).toMatchObject({ side: 'izquierdo', lastSide: 'ambos' })
  })

  it('repeats the last bottle amount and the last milk type', () => {
    const timeline = [breast('izquierdo', 'calostro'), bottle(120), bottle(60)]
    expect(feedDefaults(timeline)).toMatchObject({ amountMl: 120, milkType: 'calostro' })
  })

  it('only changes the suggested type after three feeds in a row of it', () => {
    expect(feedDefaults([bottle(90), bottle(90), breast('izquierdo')]).type).toBe('pecho')
    expect(feedDefaults([bottle(90), bottle(90)]).type).toBe('pecho')
    expect(feedDefaults([bottle(90), bottle(90), bottle(90), breast('izquierdo')]).type).toBe(
      'biberon',
    )
  })
})
