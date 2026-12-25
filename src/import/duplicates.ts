import { computeImportFingerprint } from './fingerprint.ts'
import type { LedgerTransaction, MappedRow, TransactionInput } from './types.ts'

export type ReviewRow =
  | {
      /** ready만 등록된다. excluded는 중복이라 빼 둔 줄이거나 사용자가 직접 뺀 줄이다. */
      status: 'ready' | 'excluded'
      rowNumber: number
      transaction: TransactionInput
      fingerprint: string
      /** 날짜·금액·내용이 같은 기존 거래 */
      candidates: LedgerTransaction[]
      /** 종류와 계좌까지 같은 기존 거래가 있어 처음부터 빼 둔 줄인지 */
      isDuplicate: boolean
      /** 같은 파일의 앞쪽에 있는 같은 줄. 실제로 두 번 결제했을 수 있어 알리기만 한다. */
      sameAsRow?: number
    }
  | {
      status: 'invalid'
      rowNumber: number
      /** 오류가 난 칸과 이유 */
      fields: Record<string, string>
    }

function matchesAccount(tx: TransactionInput, candidate: LedgerTransaction): boolean {
  if (candidate.type !== tx.type || candidate.accountId !== tx.accountId) return false
  return tx.type !== 'transfer' || candidate.toAccountId === (tx.toAccountId ?? null)
}

/** 최근 거래가 먼저 오도록 정렬한다. */
function newestFirst(a: LedgerTransaction, b: LedgerTransaction): number {
  const compare = (x: string, y: string) => (x < y ? 1 : x > y ? -1 : 0)
  return (
    compare(a.occurredOn, b.occurredOn) || compare(a.createdAt, b.createdAt) || compare(a.id, b.id)
  )
}

/**
 * 날짜·금액·내용이 같은 기존 거래가 있으면 후보로 보여 주고, 종류와 계좌까지 같으면 등록 대상에서 빼 둔다.
 * 지운 거래도 후보에 넣는다. 사용자가 일부러 지운 거래가 다시 등록되는 것을 막기 위해서다.
 */
export async function reviewRows(
  mappedRows: readonly MappedRow[],
  ledger: readonly LedgerTransaction[],
): Promise<ReviewRow[]> {
  const dates = new Set(
    mappedRows.flatMap((row) => (row.status === 'ready' ? [row.transaction.occurredOn] : [])),
  )
  const candidatesByFingerprint = new Map<string, LedgerTransaction[]>()
  for (const tx of ledger.filter((item) => dates.has(item.occurredOn)).sort(newestFirst)) {
    const { fingerprint } = await computeImportFingerprint(tx.occurredOn, tx.amount, tx.description)
    const list = candidatesByFingerprint.get(fingerprint)
    if (list) list.push(tx)
    else candidatesByFingerprint.set(fingerprint, [tx])
  }

  const firstRowByKey = new Map<string, number>()
  const reviewed: ReviewRow[] = []

  for (const row of mappedRows) {
    if (row.status === 'invalid') {
      reviewed.push(row)
      continue
    }

    const { rowNumber, transaction: tx } = row
    const { fingerprint } = await computeImportFingerprint(
      tx.occurredOn,
      tx.amount,
      tx.description ?? '',
    )
    const key = JSON.stringify([fingerprint, tx.type, tx.accountId, tx.toAccountId ?? null])
    const sameAsRow = firstRowByKey.get(key)
    if (sameAsRow === undefined) firstRowByKey.set(key, rowNumber)

    const candidates = candidatesByFingerprint.get(fingerprint) ?? []
    const isDuplicate = candidates.some((candidate) => matchesAccount(tx, candidate))
    reviewed.push({
      rowNumber,
      status: isDuplicate ? 'excluded' : 'ready',
      transaction: tx,
      fingerprint,
      candidates,
      isDuplicate,
      ...(sameAsRow === undefined ? {} : { sameAsRow }),
    })
  }

  return reviewed
}
