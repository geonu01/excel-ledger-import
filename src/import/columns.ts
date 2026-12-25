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
  // '입금은행'이나 '출금계좌'처럼 금액이 아닌 열이 있어 끝까지 맞춰 본다.
  ['income', /^((입금|수입|맡기신)(금액|금|액|돈)?(\(.*\))?$|income|deposit)/],
  ['expense', /^((출금|지출|찾으신)(금액|금|액|돈)?(\(.*\))?$|결제금액|expense|withdraw)/],
  ['amount', /^(금액|거래금액|결제액|이용금액|승인금액|사용금액|amount)/],
  [
    'description',
    /^(내용|내역|적요|가맹점|이용가맹점|이용처|이용하신곳|사용처|상호|거래처|거래내용|거래내역|기재내용|description|merchant)/,
  ],
  ['memo', /^(메모|비고|노트|memo|note)/],
  ['account', /^(계좌|결제수단|카드|은행|자산|account|card)/],
]

/** 카드값이 빠져나가는 날. 실제로 쓴 날이 다른 열에 있으면 그 열을 쓴다. */
const BILLING_DATE = /^결제(예정)?일/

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

/** 뜻을 바꾸지 않는 말이 앞뒤에 붙은 것까지만 안다. '대출금'이나 '결제대금입금'은 짐작하지 않는다. */
const KNOWN_DIRECTION =
  /^(?:자동|타행|당행|현금|카드|체크카드|계좌|인터넷|모바일|온라인|간편|일반|급여|이자|atm|cd)*(출금|지출|결제|입금|수입)(?:금액|액|거래|건)?$/i
/** 돈의 방향과 관련 있는 말. 뜻이 분명하지 않으면 사용자에게 묻는다. */
const DIRECTION_HINT = /입금|출금|수입|지출|이체|결제/
const CANCELLED = /취소|환불|반품/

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
function readAmount(cell: ParsedImportCell | undefined): number {
  if (!cell) return 0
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

  if (columns.date !== undefined && BILLING_DATE.test(headerText(header?.cells[columns.date]))) {
    const isUsedDate = (text: string) => HEADER_WORDS[0]![1].test(text) && !BILLING_DATE.test(text)
    const used = header?.cells.findIndex((cell) => isUsedDate(headerText(cell))) ?? -1
    if (used >= 0) columns.date = used
  }

  // 카드 명세의 '구분'에는 일시불·할부가 들어 있기도 하다. 입출금과 관계없으면 쓰지 않는다.
  const { direction, amount } = columns
  if (direction !== undefined) {
    const usesDirection = sheet.rows.some((row) => {
      const text = row.cells[direction]?.text ?? ''
      if (row.rowNumber <= headerRow) return false
      if (DIRECTION_HINT.test(text)) return true
      // 양수로 적은 취소는 부호로 지출과 구별할 수 없어 구분 열이 필요하다.
      return CANCELLED.test(text) && amount !== undefined && readAmount(row.cells[amount]) > 0
    })
    if (!usesDirection) delete columns.direction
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
    if (row.rowNumber <= headerRow) continue
    const amount = readAmount(row.cells[column])
    if (amount !== 0) return { row, value: amount }
  }
  return undefined
}

/**
 * 날짜 열에 12/25처럼 연도가 없는 날짜가 있는지, 있다면 해를 넘긴 것으로 보이는지.
 * 최신 거래가 위에 오는 파일도 있어, 줄이 놓인 방향을 먼저 보고 그 방향과 크게 어긋나는 곳을 찾는다.
 */
export function yearlessDates(
  sheet: ParsedImportSheet,
  headerRow: number,
  column: number | undefined,
): { found: boolean; crossesYear: boolean; example?: string } {
  const dates = sheet.rows.flatMap((row) => {
    const cell = column === undefined || row.rowNumber <= headerRow ? undefined : row.cells[column]
    if (!cell || typeof cell.rawValue === 'number' || parseDateText(cell.text).ok) return []
    // 2월 29일도 읽도록 윤년을 넣어 본다. 여기서는 월과 일만 쓴다.
    const parsed = parseDateText(cell.text, 2024)
    return parsed.ok ? [{ date: parsed.date, label: `${row.rowNumber}행 ${cell.text.trim()}` }] : []
  })
  const steps = dates.slice(1).map((next, index) => {
    const previous = dates[index]!
    return {
      months: Number(next.date.slice(5, 7)) - Number(previous.date.slice(5, 7)),
      forward: next.date === previous.date ? 0 : next.date > previous.date ? 1 : -1,
      example: `${previous.label} 다음에 ${next.label}`,
    }
  })
  const order = Math.sign(steps.reduce((sum, step) => sum + step.forward, 0))
  // 여섯 달 넘게 벌어지면 해를 넘긴 쪽이 더 가깝다. 놓인 방향과 반대면 두 달만 어긋나도 묻는다.
  const jump = steps.find(
    ({ months, forward }) =>
      Math.abs(months) >= 6 || (Math.abs(months) >= 2 && forward !== order),
  )
  return {
    found: dates.length > 0,
    crossesYear: jump !== undefined,
    ...(jump ? { example: jump.example } : {}),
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
    const word = KNOWN_DIRECTION.exec(value.replace(/\s+/g, ''))?.[1]
    if (word && !result[value]) result[value] = DEFAULT_DIRECTION_VALUES[word]!
  }
  return result
}

/** 지출인지 수입인지 아직 정하지 않은 구분. 날짜나 금액이 없는 합계 줄 같은 것은 묻지 않는다. */
export function unclearDirections(
  sheet: ParsedImportSheet,
  { headerRow, columns, directionValues }: ImportMapping,
): string[] {
  const { date, amount, direction } = columns
  if (date === undefined || amount === undefined || direction === undefined) return []
  const used = new Set(
    sheet.rows.flatMap((row) =>
      row.rowNumber > headerRow && row.cells[date]?.text.trim() && readAmount(row.cells[amount]) !== 0
        ? [row.cells[direction]?.text.trim()]
        : [],
    ),
  )
  return distinctValues(sheet, headerRow, direction).filter(
    (value) => used.has(value) && !directionValues[value],
  )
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
