import { describe, expect, it } from 'vitest'
import {
  columnLetter,
  distinctValues,
  findFirstAmount,
  guessAccountNames,
  guessColumns,
  guessDirectionValues,
  guessExpenseSign,
  yearlessDates,
} from './columns.ts'
import { parseImportFile } from './fileParser.ts'
import type { ParsedImportSheet } from './types.ts'

function sheet(csv: string): ParsedImportSheet {
  const result = parseImportFile(new TextEncoder().encode(csv), { fileName: 'a.csv' })
  if (!result.ok) throw new Error(result.error.message)
  return result.data.sheet
}
const oneColumn = (title: string, ...values: string[]) => sheet([title, ...values].join('\n'))

describe('열 추측', () => {
  it.each([
    ['거래일,적요,출금액,입금액,비고', { date: 0, description: 1, expense: 2, income: 3, memo: 4 }],
    ['거래 일자,찾으신금액,맡기신금액,기재내용', { date: 0, expense: 1, income: 2, description: 3 }],
    ['이용일자,이용하신 곳,이용 금액(원)', { date: 0, description: 1, amount: 2 }],
  ])('%s', (header, columns) => {
    expect(guessColumns(sheet(header), 1).columns).toEqual(columns)
  })

  it('입출금 말이 든 구분 열만 쓰고, 일시불·할부 같은 구분은 쓰지 않는다', () => {
    const bank = guessColumns(sheet('구분,금액,내용,날짜\n출금,1000,가,2026-12-01\n'), 1)
    expect(bank).toMatchObject({ amountMode: 'direction', columns: { direction: 0, amount: 1 } })
    const card = guessColumns(sheet('구분,이용금액,가맹점,이용일\n일시불,1000,가,2026-12-01\n'), 1)
    expect(card).toMatchObject({ amountMode: 'signed', expenseSign: 'positive' })
    expect(card.columns).not.toHaveProperty('direction')
  })

  it('제목 줄이 아래에 있으면 그 줄을 기준으로 추측한다', () => {
    const table = sheet('조회 기간,2026년 12월\n\n날짜,금액,내용\n')
    expect(guessColumns(table, 1).columns).toEqual({})
    expect(guessColumns(table, 3).columns).toEqual({ date: 0, amount: 1, description: 2 })
  })

  it('열 이름은 엑셀과 같은 글자를 쓴다', () => {
    expect([0, 25, 26, 701].map(columnLetter)).toEqual(['A', 'Z', 'AA', 'ZZ'])
  })
})

describe('지출 부호 추측. 확실하지 않으면 undefined를 돌려 사용자에게 묻는다', () => {
  it.each([
    ['카드 명세의 양수', '이용금액', ['32000', '4500'], 'positive'],
    ['취소가 섞인 카드 명세', '승인금액', ['32000', '4500', '-4500'], 'positive'],
    ['모두 음수인 금액', '금액', ['-32000', '-4500'], 'negative'],
    ['모두 양수인 금액', '금액', ['32000', '4500'], undefined],
    ['양수와 음수가 섞인 금액', '거래금액', ['-32000', '3200000'], undefined],
    ['음수로만 적은 카드 명세', '이용금액', ['-32000'], undefined],
    ['읽을 수 있는 금액이 없는 열', '이용금액', ['미정'], undefined],
  ])('%s', (_, title, values, expected) => {
    expect(guessExpenseSign(oneColumn(title, ...values), 1, 0)).toBe(expected)
  })

  it('물을 때 보기로 쓸 줄은 금액을 읽을 수 있는 첫 줄이다', () => {
    expect(findFirstAmount(oneColumn('금액', '미정', '0', '-4500'), 1, 0)).toMatchObject({
      row: { rowNumber: 4 },
      value: -4500,
    })
    expect(findFirstAmount(oneColumn('금액', '미정'), 1, 0)).toBeUndefined()
  })
})

it.each([
  [['2026-12-05', '2026/12/06'], { found: false, crossesYear: false }],
  [['12/05', '12/28'], { found: true, crossesYear: false }],
  [['12/28', '1/3'], { found: true, crossesYear: true }],
  [['1/3', '12/28'], { found: true, crossesYear: true }],
  [['미정', ''], { found: false, crossesYear: false }],
])('연도가 없는 날짜 찾기 %j', (values, expected) => {
  expect(yearlessDates(oneColumn('날짜', ...values), 1, 0)).toEqual(expected)
})

it('구분 값과 계좌 이름은 뜻이 분명한 것만 잇는다', () => {
  expect(distinctValues(oneColumn('구분', '출금', '입금', '출금'), 1, 0)).toEqual(['출금', '입금'])
  const guessed = guessDirectionValues(['자동출금', '급여입금', '결제취소', '모름'])
  expect(guessed).toMatchObject({ 자동출금: 'expense', 급여입금: 'income' })
  expect(guessed).not.toHaveProperty('결제취소')
  expect(guessed).not.toHaveProperty('모름')
  expect(guessAccountNames(['현금', '모름'], [{ id: 'cash', name: '현금' }])).toEqual({ 현금: 'cash' })
})
