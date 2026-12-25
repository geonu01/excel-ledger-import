import { monthOf } from './date.ts'
import { percentFloor, sumWon } from './money.ts'
import type { LedgerTransaction, Won, YearMonth } from './types.ts'

/** 이 비율부터 '주의'로 표시한다. */
export const BUDGET_WARNING_PERCENT = 80

export interface BudgetStatus {
  amount: Won
  spent: Won
  remaining: Won
  percent: number | null
  level: 'ok' | 'warning' | 'exceeded'
}

/** 한 달 예산. 수입과 이체, 지운 거래는 쓴 돈에 넣지 않는다. */
export function budgetStatus(
  ledger: readonly LedgerTransaction[],
  month: YearMonth,
  amount: Won,
): BudgetStatus {
  const spent = sumWon(
    ledger
      .filter(
        (tx) => tx.type === 'expense' && tx.deletedAt === null && monthOf(tx.occurredOn) === month,
      )
      .map((tx) => tx.amount),
  )
  const percent = percentFloor(spent, amount)
  const level =
    spent > amount
      ? 'exceeded'
      : BigInt(spent) * 100n >= BigInt(amount) * BigInt(BUDGET_WARNING_PERCENT) && spent > 0
        ? 'warning'
        : 'ok'
  return { amount, spent, remaining: sumWon([amount, -spent]), percent, level }
}
