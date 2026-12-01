import { assert, test } from 'orca/testing'
import { costOf, normalizeModel, priceOf } from './prices'

test('normalizes model names from different routes', () => {
  assert.equal(normalizeModel('claude-opus-5-5'), 'claude-opus-5.5')
  assert.equal(normalizeModel('openai/gpt-6.2-sol'), 'gpt-6.2-sol')
  assert.equal(normalizeModel('gpt-6.2-sol-2026-11-01'), 'gpt-6.2-sol')
  assert.equal(normalizeModel('claude-opus-5-5-20261101'), 'claude-opus-5.5')
  assert.equal(normalizeModel('GPT-6-Luna'), 'gpt-6-luna')
})

test('prices cached reads and cache writes at their rates', () => {
  const opus = priceOf('claude-opus-5-5')
  assert.ok(opus)
  // 1M input: 0.8M cached, 0.1M cache write, 0.1M fresh; 0.01M output.
  const usd = costOf({ input: 1_000_000, cached: 800_000, cacheWrite: 100_000, output: 10_000 }, opus)
  const expected = 0.1 * 4 + 0.8 * 4 * 0.05 + 0.1 * 4 * 1.25 + 0.01 * 20
  assert.ok(Math.abs(usd - expected) < 1e-9, String(usd))
  assert.equal(priceOf('some-unknown-model'), null)
})

