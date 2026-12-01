// USD to KRW, fetched once a day from a public API and kept in plugin storage.
import https from 'node:https'
import tls from 'node:tls'

export type Rate = { krw: number; source: string; fetchedAt: number }

export const RATE_URL = 'https://open.er-api.com/v6/latest/USD'
const DAY_MS = 86_400_000

export function isFresh(rate: Rate | null, now: number): boolean {
  return rate !== null && now - rate.fetchedAt < DAY_MS
}

export function parseRate(value: unknown, now: number): Rate | null {
  const body = value && typeof value === 'object' ? (value as Record<string, unknown>) : null
  const rates = body?.rates && typeof body.rates === 'object' ? (body.rates as Record<string, unknown>) : null
  const krw = rates?.KRW
  if (typeof krw !== 'number' || !Number.isFinite(krw) || krw <= 0) return null
  const updated = typeof body?.time_last_update_utc === 'string' ? body.time_last_update_utc : null
  return { krw, source: 'open.er-api.com' + (updated ? ' · ' + updated : ''), fetchedAt: now }
}

export function storedRate(value: unknown): Rate | null {
  const rate = value && typeof value === 'object' ? (value as Partial<Rate>) : null
  if (!rate || typeof rate.krw !== 'number' || typeof rate.fetchedAt !== 'number' || typeof rate.source !== 'string') return null
  return { krw: rate.krw, source: rate.source, fetchedAt: rate.fetchedAt }
}

export type Fetcher = (url: string) => Promise<unknown>

/** Node hides the reason (DNS, TLS, proxy, refused) in error.cause. */
function reasonOf(error: unknown): string {
  const cause = error instanceof Error && error.cause instanceof Error ? ': ' + error.cause.message : ''
  return (error instanceof Error ? error.message : String(error)) + cause
}

/** Plain GET over node:https; ca, when given, replaces the trusted roots. */
function getJson(url: string, ca?: string[]): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { ca, timeout: 10_000 }, (response) => {
      if ((response.statusCode ?? 0) >= 400) {
        response.resume()
        reject(new Error('HTTP ' + response.statusCode))
        return
      }
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk: string) => (body += chunk))
      response.on('end', () => {
        try {
          resolve(JSON.parse(body))
        } catch (error) {
          reject(error)
        }
      })
    })
    request.on('timeout', () => request.destroy(new Error('timeout')))
    request.on('error', reject)
  })
}

/**
 * Orca's worker trusts only Node's bundled roots. Behind a TLS-inspecting proxy (Zscaler and the
 * like) the proxy's root lives in the OS store, so a certificate failure is retried with the OS
 * roots added.
 */
export const fetchJson: Fetcher = async (url) => {
  try {
    return await getJson(url)
  } catch (error) {
    const reason = reasonOf(error)
    if (!/certificate|self.signed|issuer/i.test(reason) || typeof tls.getCACertificates !== 'function') throw new Error(reason)
    try {
      return await getJson(url, [...tls.getCACertificates('bundled'), ...tls.getCACertificates('system')])
    } catch (retry) {
      throw new Error(reasonOf(retry) + ' (system roots tried)')
    }
  }
}

