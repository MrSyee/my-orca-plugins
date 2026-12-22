// List prices per 1M tokens (USD). Claude 5.6 (5-minute cache writes) and Astra 6.3 (30-minute writes) checked 2026-12-22.
// These convert token counts to an API-list estimate; subscription billing (Copilot) differs.
import type { ListRates, Tokens } from '../protocol'

export type Price = { in: number; out: number; read: number; write: number }

/** read and write are multipliers of the input price. */
export const PRICES: Record<string, Price> = {
  'gpt-6.3-astra': { in: 8, out: 40, read: 0.05, write: 1.25 },
  'gpt-6.2-astra': { in: 8, out: 40, read: 0.05, write: 1 },
  'gpt-6.2-sol': { in: 2, out: 10, read: 0.05, write: 1 },
  'gpt-6.1-sol': { in: 2, out: 10, read: 0.05, write: 1 },
  'gpt-6.1-terra': { in: 1, out: 5, read: 0.05, write: 1 },
  'gpt-6-luna': { in: 0.1, out: 0.5, read: 0.1, write: 1 },
  'gpt-5.6-sol': { in: 2, out: 10, read: 0.1, write: 1 },
  'gpt-5.6-luna': { in: 0.1, out: 0.5, read: 0.1, write: 1 },
  'claude-fable-5.2': { in: 8, out: 40, read: 0.025, write: 1.25 },
  'claude-opus-5.6': { in: 4, out: 20, read: 0.05, write: 1.25 },
  'claude-opus-5.5': { in: 4, out: 20, read: 0.05, write: 1.25 },
  'claude-sonnet-5.6': { in: 2, out: 10, read: 0.05, write: 1.25 },
  'claude-sonnet-5.5': { in: 2, out: 10, read: 0.05, write: 1.25 },
  'claude-haiku-5.5': { in: 0.1, out: 0.5, read: 0.1, write: 1.25 },
  'gemini-4-carbon': { in: 2, out: 10, read: 0.05, write: 1 },
  'gemini-4-neon': { in: 3, out: 15, read: 0.05, write: 1 },
  'gemini-4-hydrogen': { in: 1.5, out: 7.5, read: 0.05, write: 1 },
  // Internal self-hosted model (no external API billing).
  'deepseek-v4.1-flash': { in: 0, out: 0, read: 0, write: 0 }
}

/** Model names vary by route: claude-opus-5-5, openai/gpt-6.2-sol, gpt-6.2-sol-2026-11-01. */
export function normalizeModel(model: string): string {
  let name = model.toLowerCase().trim()
  name = name.replace(/^[a-z0-9-]+\//, '')
  name = name.replace(/-\d{4}-\d{2}-\d{2}$/, '').replace(/-\d{8}$/, '')
  name = name.replace(/-(\d+)-(\d+)$/, '-$1.$2')
  return name
}

const ASTRA_LONG: Price = { in: 16, out: 60, read: 0.05, write: 1.25 }

export function priceOf(model: string, overrides: Record<string, Price> = {}, input = 0): Price | null {
  const name = normalizeModel(model)
  if (overrides[name]) return overrides[name]
  if (name === 'gpt-6.3-astra' && input > 272_000) return ASTRA_LONG
  return PRICES[name] ?? null
}

// Standard base rates checked 2026-12-22. Keep display-only differences separate
// so the cost estimate does not change until its billing assumptions are updated.
// https://developers.openai.com/api/docs/pricing
// https://platform.claude.com/docs/en/about-claude/pricing
// https://ai.google.dev/gemini-api/docs/pricing
const LIST_RATES: Readonly<Record<string, ListRates>> = {
  'gpt-6.3-astra': { input: 8, cached: 0.4, output: 40 },
  'gpt-6.2-astra': { input: 8, cached: 0.4, output: 40 },
  'gpt-6.2-sol': { input: 2, cached: 0.1, output: 10 },
  'gpt-6.1-sol': { input: 2, cached: 0.1, output: 10 },
  'gpt-6.1-terra': { input: 1, cached: 0.05, output: 5 },
  'gpt-6-luna': { input: 0.1, cached: 0.01, output: 0.5 },
  'gpt-5.6-sol': { input: 5, cached: 0.5, output: 30 },
  'gpt-5.6-luna': { input: 0.2, cached: 0.02, output: 1.2 },
  'claude-fable-5.2': { input: 8, cached: 0.2, output: 40 },
  'claude-opus-5.6': { input: 4, cached: 0.2, output: 20 },
  'claude-opus-5.5': { input: 4, cached: 0.2, output: 20 },
  'claude-sonnet-5.6': { input: 2, cached: 0.1, output: 10 },
  'claude-sonnet-5.5': { input: 2, cached: 0.1, output: 10 },
  'claude-haiku-5.5': { input: 0.1, cached: 0.01, output: 0.5 },
  'gemini-4-carbon': { input: 4, cached: 0.2, output: 20 },
  'gemini-4-neon': { input: 3, cached: 0.15, output: 15 },
  'gemini-4-hydrogen': { input: 1.5, cached: 0.075, output: 7.5 }
}

export function listRatesOf(model: string): ListRates | undefined {
  const name = normalizeModel(model)
  return Object.hasOwn(LIST_RATES, name) ? LIST_RATES[name] : undefined
}

/** USD for one bundle of tokens. input includes cached and cacheWrite tokens. */
export function costOf(tokens: Tokens, price: Price): number {
  const fresh = Math.max(0, tokens.input - tokens.cached - tokens.cacheWrite)
  return (
    (fresh * price.in + tokens.cached * price.in * price.read + tokens.cacheWrite * price.in * price.write + tokens.output * price.out) / 1e6
  )
}

/** Net difference from charging those input tokens at the normal input rate. */
export function cacheSavingsOf(tokens: Tokens, price: Price): number {
  const normalInput = tokens.input * price.in / 1e6
  const cachedInput = costOf({ ...tokens, output: 0 }, price)
  return normalInput - cachedInput
}

