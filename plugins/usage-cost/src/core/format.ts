// Money formatting shared by the worker (status bar) and tests.
export function usd(value: number): string {
  if (value >= 1000) return '$' + Math.round(value).toLocaleString('en-US')
  if (value >= 100) return '$' + value.toFixed(0)
  if (value >= 10) return '$' + value.toFixed(1)
  return '$' + value.toFixed(2)
}

export function krw(value: number, rate: number | null): string | null {
  if (rate === null) return null
  const won = value * rate
  if (won >= 10_000) return '₩' + (won / 10_000).toFixed(won >= 1_000_000 ? 0 : 1) + '만'
  return '₩' + Math.round(won).toLocaleString('ko-KR')
}

export function money(value: number, rate: number | null): string {
  const won = krw(value, rate)
  return won ? usd(value) + ' · ' + won : usd(value)
}

