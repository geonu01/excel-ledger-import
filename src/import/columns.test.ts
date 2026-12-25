import { describe, expect, it } from 'vitest'
import {
  columnLetter,
  distinctValues,
  findFirstAmount,
  guessAccountNames,
  guessColumns,
  guessDirectionValues,
  guessExpenseSign,
  unclearDirections,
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
    // 카드값이 빠져나가는 날보다 실제로 쓴 날을 고른다.
    ['결제일,이용일,가맹점,이용금액', { date: 1, description: 2, amount: 3 }],
    ['결제일,내용,금액', { date: 0, description: 1, amount: 2 }],
    // 입금·출금으로 시작해도 금액이 아닌 열이 있다.
    ['날짜,내용,금액,입금은행,출금계좌', { date: 0, description: 1, amount: 2 }],
    ['날짜,입금자,입금 금액,출금액(원)', { date: 0, income: 2, expense: 3 }],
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

  it('뜻을 모르는 구분이 돈의 방향과 관련 있으면 열을 버리지 않고 묻는다', () => {
    const loan = guessColumns(sheet('날짜,구분,금액,내용\n2026-12-01,대출금,1000,가\n'), 1)
    expect(loan).toMatchObject({ amountMode: 'direction', columns: { direction: 1 } })
    const cancel = (amount: string) =>
      guessColumns(
        sheet(`이용일,구분,이용금액,가맹점\n2026-12-01,일시불,1000,가\n2026-12-02,취소,${amount},가\n`),
        1,
      ).amountMode
    // 취소가 양수로 적혀 있으면 부호로는 지출과 구별할 수 없다.
    expect(cancel('1000')).toBe('direction')
    expect(cancel('-1000')).toBe('signed')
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
  ['연도가 있음', ['2026-12-05', '2026/12/06'], false, false],
  ['날짜가 아님', ['미정', ''], false, false],
  ['한 해 안, 오래된 거래부터', ['9/30', '10/2', '11/15', '12/28'], true, false],
  ['한 해 안, 최신 거래부터', ['12/28', '11/15', '10/2', '9/30'], true, false],
  ['월말에 순서가 조금 섞임', ['11/29', '12/1', '11/30', '12/3'], true, false],
  ['12월에서 1월로', ['12/28', '1/3'], true, true],
  ['11월에서 1월로', ['11/30', '1/2'], true, true],
  ['12월에서 2월로', ['12/28', '2/3'], true, true],
  ['오래된 거래부터, 몇 달 건너뜀', ['10/5', '11/5', '12/5', '7/3'], true, true],
  ['최신 거래부터, 1월에서 12월로', ['2/3', '1/5', '12/28', '11/30'], true, true],
  ['최신 거래부터, 몇 달 건너뜀', ['3/2', '2/1', '7/30', '6/1'], true, true],
])('연도가 없는 날짜: %s', (_, values, found, crossesYear) => {
  expect(yearlessDates(oneColumn('날짜', ...values), 1, 0)).toMatchObject({ found, crossesYear })
})

it('해를 넘긴 것으로 보이는 두 줄을 보기로 알려 준다', () => {
  expect(yearlessDates(oneColumn('날짜', '12/27', '12/28', '2/3'), 1, 0).example).toBe(
    '3행 12/28 다음에 4행 2/3',
  )
})

it('정하지 않은 구분은 거래가 있는 줄의 것만 묻는다', () => {
  const table = sheet(
    '날짜,구분,금액\n12/1,출금,1000\n12/2,대출금,2000\n12/3,이월,0\n,합계,3000\n',
  )
  const mapping = {
    headerRow: 1,
    columns: { date: 0, direction: 1, amount: 2 },
    amountMode: 'direction' as const,
    directionValues: guessDirectionValues(['출금', '대출금', '이월', '합계']),
    accountNames: {},
  }
  expect(unclearDirections(table, mapping)).toEqual(['대출금'])
  mapping.directionValues['대출금'] = 'income'
  expect(unclearDirections(table, mapping)).toEqual([])
})

it('구분 값과 계좌 이름은 뜻이 분명한 것만 잇는다', () => {
  expect(distinctValues(oneColumn('구분', '출금', '입금', '출금'), 1, 0)).toEqual(['출금', '입금'])
  const unclear = ['결제취소', '모름', '대출금', '결제대금입금', '납입금', '매입금', '수입대금결제', '입금출금']
  const guessed = guessDirectionValues(['자동출금', '급여 입금', '카드결제', '이자수입', ...unclear])
  expect(guessed).toMatchObject({
    자동출금: 'expense',
    '급여 입금': 'income',
    카드결제: 'expense',
    이자수입: 'income',
  })
  expect(unclear.filter((value) => guessed[value])).toEqual([])
  expect(guessAccountNames(['현금', '모름'], [{ id: 'cash', name: '현금' }])).toEqual({ 현금: 'cash' })
})
