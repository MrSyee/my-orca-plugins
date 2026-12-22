import { assert, test } from 'orca/testing'
import { cacheSavingsOf, costOf, listRatesOf, normalizeModel, priceOf } from './prices'

test('normalizes model names from different routes', () => {
  assert.equal(normalizeModel('claude-opus-5-5'), 'claude-opus-5.5')
  assert.equal(normalizeModel('claude-opus-5-6'), 'claude-opus-5.6')
  assert.equal(normalizeModel('openai/gpt-6.2-sol'), 'gpt-6.2-sol')
  assert.equal(normalizeModel('gpt-6.2-sol-2026-11-01'), 'gpt-6.2-sol')
  assert.equal(normalizeModel('claude-opus-5-5-20261101'), 'claude-opus-5.5')
  assert.equal(normalizeModel('GPT-6-Luna'), 'gpt-6-luna')
})

test('published base list rates do not override the cost estimate', () => {
  assert.deepEqual(listRatesOf('openai/gpt-6.1-terra'), { input: 1, cached: 0.05, output: 5 })
  assert.deepEqual(listRatesOf('gpt-6.2-sol'), { input: 2, cached: 0.1, output: 10 })
  assert.deepEqual(listRatesOf('gpt-5.6-sol'), { input: 5, cached: 0.5, output: 30 })
  assert.equal(priceOf('gpt-5.6-sol')?.in, 2)
  assert.equal(listRatesOf('mystery-model'), undefined)
})

test('prices Claude 5.6 with the published base and cache rates', () => {
  assert.deepEqual(priceOf('claude-opus-5.6'), { in: 4, out: 20, read: 0.05, write: 1.25 })
  assert.deepEqual(listRatesOf('claude-opus-5.6'), { input: 4, cached: 0.2, output: 20 })
  assert.deepEqual(priceOf('claude-sonnet-5.6'), { in: 2, out: 10, read: 0.05, write: 1.25 })
  assert.deepEqual(listRatesOf('claude-sonnet-5.6'), { input: 2, cached: 0.1, output: 10 })
})

test('Astra applies the long rate to the entire request only above 272k input', () => {
  const model = 'openai/gpt-6.3-astra'
  assert.deepEqual(listRatesOf(model), { input: 8, cached: 0.4, output: 40 })
  for (const input of [272_000, 272_001]) {
    const price = priceOf(model, {}, input)
    assert.ok(price)
    const tokens = { input, cached: 200_000, cacheWrite: 50_000, output: 10_000 }
    const expected = input === 272_000 ? 1.156 : 2.112016
    assert.ok(Math.abs(costOf(tokens, price) - expected) < 1e-9)
  }
})

test('prices cached reads and cache writes at their rates', () => {
  const opus = priceOf('claude-opus-5-5')
  assert.ok(opus)
  // 1M input: 0.8M cached, 0.1M cache write, 0.1M fresh; 0.01M output.
  const usd = costOf({ input: 1_000_000, cached: 800_000, cacheWrite: 100_000, output: 10_000 }, opus)
  const expected = 0.1 * 4 + 0.8 * 4 * 0.05 + 0.1 * 4 * 1.25 + 0.01 * 20
  assert.ok(Math.abs(usd - expected) < 1e-9, String(usd))
  const deepseek = priceOf('deepseek-v4.1-flash')
  assert.ok(deepseek)
  assert.equal(costOf({ input: 1_000_000, cached: 500_000, cacheWrite: 0, output: 100_000 }, deepseek), 0)
  assert.equal(listRatesOf('deepseek-v4.1-flash'), undefined)
  assert.equal(priceOf('some-unknown-model'), null)
})

test('nets cache write premiums against reads without counting output', () => {
  const price = { in: 4, out: 20, read: 0.05, write: 1.25 }
  const tokens = { input: 1_000_000, cached: 800_000, cacheWrite: 100_000, output: 1_000_000 }
  assert.ok(Math.abs(cacheSavingsOf(tokens, price) - 2.94) < 1e-9)
  assert.equal(cacheSavingsOf({ ...tokens, cached: 0, cacheWrite: 1_000_000 }, price), -1)
  assert.equal(cacheSavingsOf({ ...tokens, cached: 0, cacheWrite: 0 }, price), 0)
})

