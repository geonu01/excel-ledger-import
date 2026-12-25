import type { ISODate, Won } from './types.ts'

/** 전각·반각, 앞뒤와 중간의 공백 개수, 영문 대소문자 차이를 같은 글자로 본다. */
export function normalizeDescription(text: string): string {
  return text
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[A-Z]/g, (c) => c.toLowerCase())
}

/**
 * 날짜·금액·정리한 내용이 같으면 같은 지문이 나온다.
 * 파일 이름이나 행 번호를 쓰지 않으므로 줄 순서가 바뀐 파일에서도 같은 거래를 찾는다.
 */
export async function computeImportFingerprint(
  occurredOn: ISODate,
  amount: Won,
  description: string,
): Promise<{ normalizedDescription: string; fingerprint: string }> {
  const normalizedDescription = normalizeDescription(description)
  const payload = JSON.stringify(['v1', occurredOn, amount, normalizedDescription])
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload))
  const fingerprint = Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
  return { normalizedDescription, fingerprint }
}
