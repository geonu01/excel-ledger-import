import type { ISODate, YearMonth } from './types.ts'

export function isValidISODate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false
  const date = new Date(`${text}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === text
}

export function monthOf(date: ISODate): YearMonth {
  if (!isValidISODate(date)) throw new RangeError('올바른 날짜가 아닙니다.')
  return date.slice(0, 7)
}
