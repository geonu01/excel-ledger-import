import { describe, expect, it } from 'vitest'
import { reviewRows, type ReviewRow } from './duplicates.ts'
import { registerRows } from './register.ts'
import type { LedgerTransaction, MappedRow } from './types.ts'

const coffee = (rowNumber: number): MappedRow => ({
  status: 'ready',
  rowNumber,
  transaction: {
    type: 'expense',
    amount: 5200,
    occurredOn: '2026-12-21',
    accountId: 'cash',
    description: '커피',
    memo: '',
  },
})
const invalid: MappedRow = { status: 'invalid', rowNumber: 8, fields: { amount: '금액이 비어 있어요.' } }

/** 화면에서 체크 상자를 누른 것과 같다. */
const check = (rows: readonly ReviewRow[], ...checked: number[]) =>
  rows.map((row): ReviewRow =>
    row.status !== 'invalid' && checked.includes(row.rowNumber) ? { ...row, status: 'ready' } : row,
  )
const live = (ledger: readonly LedgerTransaction[]) => ledger.filter((tx) => tx.deletedAt === null)

describe('등록', () => {
  it('같은 파일을 그대로 다시 넣으면 아무것도 등록하지 않는다', async () => {
    const rows = [coffee(2), coffee(3), invalid]
    const first = registerRows([], await reviewRows(rows, []))
    expect(first.saved).toEqual([2, 3])
    // 줄 순서를 바꿔 저장한 파일이어도 같다.
    const again = registerRows(first.ledger, await reviewRows([...rows].reverse(), first.ledger))
    expect(again.saved).toEqual([])
    expect(again.ledger).toHaveLength(2)
  })

  it('전에 파일로 넣은 거래와 같아도 사람이 체크한 줄은 등록한다', async () => {
    const first = registerRows([], await reviewRows([coffee(9)], []))
    const again = await reviewRows([coffee(9)], first.ledger)
    expect(again[0]!.status).toBe('excluded')
    expect(registerRows(first.ledger, check(again, 9)).ledger).toHaveLength(2)
  })

  it('지운 거래와 같아도 사람이 체크한 줄은 등록한다', async () => {
    const { ledger } = registerRows([], await reviewRows([coffee(9)], []))
    const deleted = ledger.map((tx) => ({ ...tx, deletedAt: '2026-12-22T00:00:00.000Z' }))
    const again = await reviewRows([coffee(9)], deleted)
    expect(again[0]!.status).toBe('excluded')
    expect(live(registerRows(deleted, check(again, 9)).ledger)).toHaveLength(1)
  })

  it('같은 줄이 여러 번 든 파일을 다시 넣고 모두 체크하면 체크한 만큼 등록한다', async () => {
    const rows = [coffee(2), coffee(3), coffee(4)]
    const { ledger } = registerRows([], await reviewRows(rows.slice(0, 2), []))
    const again = await reviewRows(rows, ledger)
    expect(again.every((row) => row.status === 'excluded')).toBe(true)
    expect(registerRows(ledger, check(again, 2, 3, 4)).ledger).toHaveLength(5)
  })

  it('어떤 줄을 체크하든 등록되는 줄은 ready인 줄과 같다', async () => {
    const rows = [coffee(2), coffee(3), invalid, coffee(9)]
    let ledger: LedgerTransaction[] = []
    for (const checked of [[], [2], [2, 3, 8], [9], [2, 3, 9], []]) {
      const reviewed = check(await reviewRows(rows, ledger), ...checked)
      const ready = reviewed.filter((row) => row.status === 'ready').map((row) => row.rowNumber)
      const result = registerRows(ledger, reviewed)
      expect(result.saved).toEqual(ready)
      expect(result.ledger.length - ledger.length).toBe(ready.length)
      ledger = result.ledger
    }
    expect(new Set(ledger.map((tx) => tx.id)).size).toBe(ledger.length)
  })
})
