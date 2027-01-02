import { describe, expect, it } from 'vitest'
import { deviceName } from '@/lib/deviceName'

describe('deviceName', () => {
  const chrome = 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0'
  const cases: [string, string, number, string | undefined][] = [
    [
      'Android',
      `Mozilla/5.0 (Linux; Android 10; K) ${chrome} Mobile Safari/537.36`,
      5,
      'Chrome · Android',
    ],
    [
      'Edge',
      `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome} Safari/537.36 Edg/143.0`,
      0,
      'Edge · Windows',
    ],
    [
      'iPhone',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile/15E148 Safari/604.1',
      5,
      'Safari · iPhone',
    ],
    [
      'un iPad, que se presenta como un Mac',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.0 Safari/605.1.15',
      5,
      'Safari · iPad',
    ],
    [
      'un Mac',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:146.0) Gecko/20100101 Firefox/146.0',
      0,
      'Firefox · macOS',
    ],
    ['algo desconocido', 'curl/8.0', 0, undefined],
  ]

  it.each(cases)('%s', (_, userAgent, touchPoints, expected) => {
    expect(deviceName(userAgent, touchPoints)).toBe(expected)
  })
})
