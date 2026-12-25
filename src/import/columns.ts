import { parseDateText, parseSignedWonCell } from './dateAmount.ts'
import type {
  Id,
  ImportField,
  ImportMapping,
  ParsedImportCell,
  ParsedImportRow,
  ParsedImportSheet,
  TransactionType,
} from './types.ts'

/** 제목 줄의 글자로 어느 열인지 추측할 때 쓰는 말. 위에서부터 먼저 맞는 것을 쓴다. */
const HEADER_WORDS: ReadonlyArray<readonly [ImportField, RegExp]> = [
  ['date', /^(날짜|일자|거래일|결제일|일시|이용일|승인일|사용일|매출일|date)/],
  ['direction', /^(구분|종류|타입|입출금|유형|type|direction)/],
  ['income', /^(입금|수입|맡기신|income|deposit)/],
  ['expense', /^(출금|지출|찾으신|결제금액|expense|withdraw)/],
  ['amount', /^(금액|거래금액|결제액|이용금액|승인금액|사용금액|amount)/],
  [
    'description',
    /^(내용|내역|적요|가맹점|이용가맹점|이용처|이용하신곳|사용처|상호|거래처|거래내용|거래내역|기재내용|description|merchant)/,
  ],
  ['memo', /^(메모|비고|노트|memo|note)/],
  ['account', /^(계좌|결제수단|카드|은행|자산|account|card)/],
]

/** 카드 명세처럼 쓴 돈만 적는 제목. 이때 음수는 취소나 환불이다. */
const SPENDING_AMOUNT = /^(결제액|이용금액|승인금액|사용금액)/

const DEFAULT_DIRECTION_VALUES: Readonly<Record<string, TransactionType>> = {
  지출: 'expense',
  출금: 'expense',
  결제: 'expense',
  수입: 'income',
  입금: 'income',
  이체: 'transfer',
}

/** 0 → A, 25 → Z, 26 → AA */
export function columnLetter(index: number): string {
  let rest = index + 1
  let label = ''
  while (rest > 0) {
    const remainder = (rest - 1) % 26
    label = String.fromCharCode(65 + remainder) + label
    rest = Math.floor((rest - 1) / 26)
  }
  return label
}

const headerText = (cell: ParsedImportCell | undefined) =>
  (cell?.text ?? '').replace(/\s+/g, '').toLowerCase()

/** 읽을 수 없는 금액은 0으로 본다. */
function readAmount(cell: ParsedImportCell): number {
  const amount = parseSignedWonCell(typeof cell.rawValue === 'number' ? cell.rawValue : cell.text)
  return amount.ok ? amount.value : 0
}

/** 제목 줄 아래에서 값이 든 칸만 위에서부터 돌려준다. */
function filledCells(
  sheet: ParsedImportSheet,
  headerRow: number,
  column: number | undefined,
): ParsedImportCell[] {
  if (column === undefined) return []
  return sheet.rows.flatMap((row) => {
    const cell = row.rowNumber > headerRow ? row.cells[column] : undefined
    return cell?.text.trim() ? [cell] : []
  })
}

export function guessColumns(
  sheet: ParsedImportSheet,
  headerRow: number,
): Pick<ImportMapping, 'columns' | 'amountMode' | 'expenseSign'> {
  const header = sheet.rows.find((row) => row.rowNumber === headerRow)
  const columns: ImportMapping['columns'] = {}
  header?.cells.forEach((cell, index) => {
    const text = headerText(cell)
    const match = HEADER_WORDS.find(([field, words]) => columns[field] === undefined && words.test(text))
    if (match) columns[match[0]] = index
  })

  // 카드 명세의 '구분'에는 일시불·할부가 들어 있기도 하다. 입출금과 관계없으면 쓰지 않는다.
  if (columns.direction !== undefined) {
    const values = distinctValues(sheet, headerRow, columns.direction)
    const known = guessDirectionValues(values)
    if (!values.some((value) => known[value])) delete columns.direction
  }

  const amountMode =
    columns.income !== undefined || columns.expense !== undefined
      ? 'separate_columns'
      : columns.direction !== undefined && columns.amount !== undefined
        ? 'direction'
        : 'signed'
  return { columns, amountMode, expenseSign: guessExpenseSign(sheet, headerRow, columns.amount) }
}

/**
 * 금액 한 열만 있는 표에서 어느 부호가 지출인지 추측한다.
 * 잘못 짚으면 지출이 모두 수입으로 들어가므로, 확실하지 않으면 undefined를 돌려 사용자에게 묻게 한다.
 */
export function guessExpenseSign(
  sheet: ParsedImportSheet,
  headerRow: number,
  column: number | undefined,
): ImportMapping['expenseSign'] {
  let plus = 0
  let minus = 0
  for (const cell of filledCells(sheet, headerRow, column)) {
    const amount = readAmount(cell)
    if (amount > 0) plus += 1
    if (amount < 0) minus += 1
  }
  const header = sheet.rows.find((row) => row.rowNumber === headerRow)
  const spendingOnly = column !== undefined && SPENDING_AMOUNT.test(headerText(header?.cells[column]))
  if (spendingOnly) return plus > minus ? 'positive' : undefined
  return minus > 0 && plus === 0 ? 'negative' : undefined
}

/** 지출인지 수입인지 물을 때 보기로 쓸, 금액을 읽을 수 있는 첫 줄. */
export function findFirstAmount(
  sheet: ParsedImportSheet,
  headerRow: number,
  column: number | undefined,
): { row: ParsedImportRow; value: number } | undefined {
  if (column === undefined) return undefined
  for (const row of sheet.rows) {
    const cell = row.rowNumber > headerRow ? row.cells[column] : undefined
    if (!cell) continue
    const amount = readAmount(cell)
    if (amount !== 0) return { row, value: amount }
  }
  return undefined
}

/** 날짜 열에 12/25처럼 연도가 없는 날짜가 있는지, 있다면 12월에서 1월로 넘어가는지. */
export function yearlessDates(
  sheet: ParsedImportSheet,
  headerRow: number,
  column: number | undefined,
): { found: boolean; crossesYear: boolean } {
  const months = filledCells(sheet, headerRow, column).flatMap((cell) => {
    if (typeof cell.rawValue === 'number') return []
    if (parseDateText(cell.text).ok) return []
    // 2월 29일도 읽도록 윤년을 넣어 본다. 여기서는 월만 쓴다.
    const date = parseDateText(cell.text, 2024)
    return date.ok ? [Number(date.date.slice(5, 7))] : []
  })
  return {
    found: months.length > 0,
    crossesYear: months.some((month, index) => {
      const previous = months[index - 1]
      return previous !== undefined && Math.abs(month - previous) === 11
    }),
  }
}

export function distinctValues(
  sheet: ParsedImportSheet,
  headerRow: number,
  column: number | undefined,
  limit = 50,
): string[] {
  const values = filledCells(sheet, headerRow, column).map((cell) => cell.text.trim())
  return [...new Set(values)].slice(0, limit)
}

export function guessDirectionValues(values: readonly string[]): Record<string, TransactionType> {
  const result: Record<string, TransactionType> = { ...DEFAULT_DIRECTION_VALUES }
  for (const value of values) {
    // '결제취소'나 '출금취소'는 돈의 방향이 반대라 말만 보고 정하지 않는다.
    if (result[value] || /취소|환불|반품/.test(value)) continue
    if (/출금|지출|결제/.test(value)) result[value] = 'expense'
    else if (/입금|수입/.test(value)) result[value] = 'income'
    else if (value.includes('이체')) result[value] = 'transfer'
  }
  return result
}

export function guessAccountNames(
  values: readonly string[],
  accounts: ReadonlyArray<{ id: Id; name: string }>,
): Record<string, Id> {
  return Object.fromEntries(
    values.flatMap((value) => {
      const account = accounts.find((item) => item.name.trim() === value)
      return account ? [[value, account.id]] : []
    }),
  )
}
