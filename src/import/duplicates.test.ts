import { describe, expect, it } from 'vitest'
import { reviewRows, type ReviewRow } from './duplicates.ts'
import { normalizeDescription } from './fingerprint.ts'
import { registerRows } from './register.ts'
import parity from './server-parity.json'
import type { LedgerTransaction, MappedRow, TransactionInput } from './types.ts'

const row = (rowNumber: number, change: Partial<TransactionInput> = {}): MappedRow => ({
  status: 'ready',
  rowNumber,
  transaction: {
    type: 'expense',
    amount: 14800,
    occurredOn: '2026-12-25',
    accountId: 'cash',
    description: '점심',
    memo: '',
    ...change,
  },
})
const saved = (change: Partial<LedgerTransaction> = {}): LedgerTransaction => ({
  id: 'saved-1',
  type: 'expense',
  amount: 14800,
  occurredOn: '2026-12-25',
  accountId: 'cash',
  toAccountId: null,
  description: '점심',
  memo: '',
  createdAt: '2026-12-25T03:00:00.000Z',
  deletedAt: null,
  ...change,
})

describe('앱의 서버와 같은 판단', () => {
  const summary = (item: ReviewRow) =>
    item.status === 'invalid'
      ? { rowNumber: item.rowNumber, status: item.status }
      : {
          rowNumber: item.rowNumber,
          status: item.status,
          fingerprint: item.fingerprint,
          candidates: item.candidates.map(({ id }) => id),
          isDuplicate: item.isDuplicate,
        }

  // server-parity.json은 앱의 서버에 가짜 거래를 넣고 받은 실제 응답이다.
  it.each(parity.rounds.map((round, index) => [index + 1, round] as const))(
    '%i번째로 넣었을 때 줄마다 상태와 후보가 고정해 둔 응답과 같다',
    async (_, round) => {
      const ledger = round.ledger as LedgerTransaction[]
      const reviewed = await reviewRows(parity.mapped as MappedRow[], ledger)
      expect(reviewed.map(summary)).toEqual(round.expected)
      // 따로 체크하지 않은 줄은 서버가 새로 등록한 줄과도 같다.
      expect(registerRows(ledger, reviewed).saved).toEqual(round.saved)
    },
  )
})

describe('중복 판단', () => {
  it('빈칸 개수, 전각 문자, 영문 대소문자만 다르면 같은 내용으로 본다', async () => {
    expect(normalizeDescription('  ＢＯＯＫ   Store ')).toBe('book store')
    expect(normalizeDescription('동네마트')).not.toBe(normalizeDescription('동네 마트'))
    const [result] = await reviewRows([row(2, { description: 'book  store' })], [
      saved({ description: 'ＢＯＯＫ Store' }),
    ])
    expect(result).toMatchObject({ status: 'excluded', isDuplicate: true })
  })

  it('계좌나 종류가 다르면 후보로 알리되 등록 대상에 남긴다', async () => {
    const reviewed = await reviewRows(
      [row(2, { accountId: 'card' }), row(3, { type: 'income' })],
      [saved()],
    )
    for (const item of reviewed)
      expect(item).toMatchObject({ status: 'ready', isDuplicate: false, candidates: [{ id: 'saved-1' }] })
  })

  it('지운 거래와 같은 줄도 빼 둔다', async () => {
    const [result] = await reviewRows([row(2)], [saved({ deletedAt: '2026-12-26T00:00:00.000Z' })])
    expect(result).toMatchObject({ status: 'excluded', isDuplicate: true })
  })

  it('파일 안에서 같은 줄이 두 번 나오면 둘 다 남기고 앞줄 번호를 알린다', async () => {
    const [first, second] = await reviewRows([row(2), row(7)], [])
    expect(first).toMatchObject({ status: 'ready' })
    expect(first).not.toHaveProperty('sameAsRow')
    expect(second).toMatchObject({ status: 'ready', sameAsRow: 2 })
  })
})
