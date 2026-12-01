import { assert, test } from 'orca/testing'
import { isFresh, parseRate, storedRate } from './rate'
import { krw, money, usd } from './format'

test('reads the KRW rate and treats it as fresh for a day', () => {
  const rate = parseRate({ result: 'success', time_last_update_utc: 'Mon, 01 Dec 2026 00:02:31 +0000', rates: { KRW: 1350.5 } }, 1000)
  assert.equal(rate?.krw, 1350.5)
  assert.equal(isFresh(rate, 1000 + 3_600_000), true)
  assert.equal(isFresh(rate, 1000 + 86_400_001), false)
  assert.equal(parseRate({ rates: {} }, 1000), null)
  assert.deepEqual(storedRate(rate), rate)
  assert.equal(storedRate({ krw: 'x' }), null)
})

test('formats money compactly', () => {
  assert.equal(usd(3.456), '$3.46')
  assert.equal(usd(41.2), '$41.2')
  assert.equal(usd(412.3), '$412')
  assert.equal(krw(412, 1350), '₩55.6만')
  assert.equal(krw(4, 1350), '₩5,400')
  assert.equal(money(4, null), '$4.00')
})

