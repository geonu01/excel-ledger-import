import type { Won } from './types.ts'

export function isWon(value: unknown): value is Won {
  return typeof value === 'number' && Number.isSafeInteger(value)
}

function integer(value: Won): bigint {
  if (!isWon(value)) throw new RangeError('금액은 안전한 정수여야 합니다.')
  return BigInt(value)
}

export function sumWon(values: readonly Won[]): Won {
  const result = Number(values.reduce((sum, value) => sum + integer(value), 0n))
  if (!isWon(result)) throw new RangeError('합계가 안전한 정수 범위를 넘었습니다.')
  return result
}

export function formatWon(value: Won): string {
  integer(value)
  return value.toLocaleString('en-US')
}

/** 정수 나눗셈으로 내림한 퍼센트. 부동소수 반올림을 쓰지 않는다. */
export function percentFloor(part: Won, whole: Won): number | null {
  const denominator = integer(whole)
  if (denominator <= 0n || part < 0) return null
  return Number((integer(part) * 100n) / denominator)
}
