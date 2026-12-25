import type { ReviewRow } from './duplicates.ts'
import type { LedgerTransaction } from './types.ts'

export interface RegisterResult {
  ledger: LedgerTransaction[]
  /** 새로 등록한 줄 번호. ready인 줄과 언제나 같다. */
  saved: number[]
}

/**
 * ready인 줄을 모두 등록한다. 화면의 단추에 적힌 건수와 어긋나지 않도록 여기서는 아무 줄도 거르지 않는다.
 * 이미 있는 거래는 reviewRows가 excluded로 빼 두고, 사람이 따로 결제했다고 체크한 줄만 ready로 돌아온다.
 */
export function registerRows(
  ledger: readonly LedgerTransaction[],
  rows: readonly ReviewRow[],
  now: () => Date = () => new Date(),
): RegisterResult {
  const createdAt = now().toISOString()
  const ready = rows.flatMap((row) =>
    row.status === 'ready' ? [{ rowNumber: row.rowNumber, transaction: row.transaction }] : [],
  )
  return {
    ledger: [
      ...ledger,
      ...ready.map(({ transaction }) => ({
        id: crypto.randomUUID(),
        type: transaction.type,
        amount: transaction.amount,
        occurredOn: transaction.occurredOn,
        accountId: transaction.accountId,
        toAccountId: transaction.toAccountId ?? null,
        description: transaction.description ?? '',
        memo: transaction.memo ?? '',
        createdAt,
        deletedAt: null,
      })),
    ],
    saved: ready.map(({ rowNumber }) => rowNumber),
  }
}
