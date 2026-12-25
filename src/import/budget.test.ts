import { expect, it } from 'vitest'
import { budgetStatus } from './budget.ts'
import type { LedgerTransaction } from './types.ts'

const tx = (amount: number, change: Partial<LedgerTransaction> = {}): LedgerTransaction => ({
  id: crypto.randomUUID(),
  type: 'expense',
  amount,
  occurredOn: '2026-12-31',
  accountId: 'cash',
  toAccountId: null,
  description: '',
  memo: '',
  createdAt: '2026-12-31T00:00:00.000Z',
  deletedAt: null,
  ...change,
})

it('그 달의 지출만 더하고 수입, 이체, 지운 거래, 다른 달은 뺀다', () => {
  const ledger = [
    tx(1000),
    tx(500, { type: 'income' }),
    tx(500, { type: 'transfer' }),
    tx(500, { deletedAt: '2026-12-31T01:00:00.000Z' }),
    tx(500, { occurredOn: '2027-01-01' }),
  ]
  expect(budgetStatus(ledger, '2026-12', 4000)).toEqual({
    amount: 4000,
    spent: 1000,
    remaining: 3000,
    percent: 25,
    level: 'ok',
  })
})

it.each([
  [79_999, 'ok', 79],
  [80_000, 'warning', 80],
  [100_000, 'warning', 100],
  [100_001, 'exceeded', 100],
])('%i원을 쓰면 100,000원 예산에서 %s, %i%%', (spent, level, percent) => {
  expect(budgetStatus([tx(spent)], '2026-12', 100_000)).toMatchObject({ level, percent })
})
