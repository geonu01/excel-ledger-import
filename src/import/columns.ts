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

/** 원화가 아닌 돈이 적힌 제목. 그대로 읽으면 30달러가 30원이 되므로 금액 열로 짐작하지 않는다. */
const FOREIGN_TITLE =
  /[$€¥£]|외화|현지|달러|엔화|유로|위안|파운드|(?<![a-z])(?:usd|jpy|eur|cny|gbp)(?![a-z])/i
/** 외화 열과 나란히 원화를 적은 제목. '원화 수수료'나 '원화 잔액'은 아니다. */
const WON_TITLE = /^(원화|krw)(환산)?(거래|결제|이용|승인|사용)?(금액|액)?(\(.*\))?$/

/** 제목 하나에 나가는 돈과 들어오는 돈이 함께 적힌 것. 금액 한쪽만 적은 열이 아니다. */
const BOTH_SIDES =
  /입출|출입|(입금|수입).*(출금|지출)|(출금|지출).*(입금|수입)|income.*expense|expense.*income|deposit.*withdraw|withdraw.*deposit/
/** '수입/지출 구분'처럼 돈의 방향을 적는다는 뜻만 있는 제목 */
// 같은 글자를 두 가지로 나눠 읽을 수 있으면('금액'과 '금'+'액') 긴 제목에서 멈추므로 겹치는 말은 넣지 않는다.
const DIRECTION_TITLE =
  /^(거래|입출|출입|입금|출금|수입|지출|금|액|및|또는|구분|유형|종류|타입|여부|income|expense|deposit|withdrawal|type|[()])+$/
const isDirectionTitle = (title: string) => BOTH_SIDES.test(title) && DIRECTION_TITLE.test(title)
const KIND_TITLE = /^(구분|종류|타입|유형|type|direction)/
/** 거래를 나누어 적는 열로 보이는 제목. 값까지 맞을 때만 그 열을 쓸지 묻는다. */
const SORTING_TITLE = /구분|종류|타입|유형|분류|상태|여부|type|direction|status|category/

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
  income: 'income',
  deposit: 'income',
  expense: 'expense',
  withdrawal: 'expense',
}

/** 뜻을 바꾸지 않는 말이 앞뒤에 붙은 것까지만 안다. '대출금'이나 '결제대금입금'은 짐작하지 않는다. */
const KNOWN_DIRECTION =
  /^(?:자동|타행|당행|현금|신용카드|카드|체크|가상|계좌|인터넷|모바일|온라인|오픈|스마트|펌|폰|텔레|뱅킹|지로|창구|무통장|공과금|간편|일반|기타|정기|해외|급여|이자|연금|배당금?|atm|cd|cms)*(출금|지출|결제|입금|수입|income|expense|deposit|withdrawal)(?:금액|액|거래|건)?$/
/** 돈의 방향과 관련 있는 말. 뜻이 분명하지 않으면 사용자에게 묻는다. */
const DIRECTION_HINT =
  /입금|출금|수입|지출|이체|결제|송금|인출|지급|환급|급여|월급|^\s*[입출]\s*$|income|expense|deposit|withdraw|credit|debit/i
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

/** 전각 문자를 반각으로 바꾸고 글자, 숫자, 괄호만 남긴다. 한글 자판의 가운뎃점(ㆍ)은 글자로 분류돼 따로 뺀다. */
const plain = (text: string) =>
  text
    .replaceAll('\u318D', '')
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}()]/gu, '')
    .toLowerCase()
const headerText = (cell: ParsedImportCell | undefined) => plain(cell?.text ?? '')

/** 뜻이 하나로 정해진 구분 말만 돌려준다. */
function knownDirection(value: string): TransactionType | undefined {
  const text = plain(value)
  if (text === '이체') return 'transfer'
  const word = KNOWN_DIRECTION.exec(text)?.[1]
  return word ? DEFAULT_DIRECTION_VALUES[word] : undefined
}

/** 읽을 수 없는 금액은 0으로 본다. */
export function readAmount(cell: ParsedImportCell | undefined): number {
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

function hasBothKinds(cells: readonly ParsedImportCell[]): boolean {
  const kinds = new Set(cells.map((cell) => knownDirection(cell.text)))
  return kinds.has('income') && kinds.has('expense')
}

export function guessColumns(
  sheet: ParsedImportSheet,
  headerRow: number,
): Pick<ImportMapping, 'columns' | 'amountMode' | 'expenseSign'> {
  const header = sheet.rows.find((row) => row.rowNumber === headerRow)
  const columns: ImportMapping['columns'] = {}
  const directions: number[] = []
  let hasForeign = false
  header?.cells.forEach((cell, index) => {
    const text = headerText(cell)
    const bothSides = BOTH_SIDES.test(text)
    if (isDirectionTitle(text) || KIND_TITLE.test(text.replace(/^거래/, ''))) {
      directions.push(index)
      return
    }
    const match = HEADER_WORDS.find(
      ([field, words]) =>
        columns[field] === undefined &&
        words.test(text) &&
        !(bothSides && (field === 'income' || field === 'expense')),
    )
    if (!match) return
    const isMoney = match[0] === 'amount' || match[0] === 'income' || match[0] === 'expense'
    // 기호가 빠진 text가 아니라 적힌 그대로 본다. 전각 ＄도 같은 글자로 본다.
    if (isMoney && FOREIGN_TITLE.test(cell.text.normalize('NFKC'))) hasForeign = true
    else columns[match[0]] = index
  })
  if (hasForeign && columns.amount === undefined) {
    const won = header?.cells.findIndex((cell) => WON_TITLE.test(headerText(cell))) ?? -1
    if (won >= 0) columns.amount = won
  }

  if (columns.date !== undefined && BILLING_DATE.test(headerText(header?.cells[columns.date]))) {
    const isUsedDate = (text: string) => HEADER_WORDS[0]![1].test(text) && !BILLING_DATE.test(text)
    const used = header?.cells.findIndex((cell) => isUsedDate(headerText(cell))) ?? -1
    if (used >= 0) columns.date = used
  }

  const { amount } = columns
  const usable = directions.filter((index) => {
    const title = headerText(header?.cells[index])
    const cells = filledCells(sheet, headerRow, index)
    if (BOTH_SIDES.test(title)) {
      // 제목이 '입출금'이어도 부호를 붙인 금액이 적혀 있으면 구분이 아니다. 1과 2처럼 번호로 적은 구분은 뜻을 묻는다.
      const numbers = cells.filter((cell) => readAmount(cell) !== 0).length
      const isCode = amount !== undefined && new Set(cells.map((cell) => cell.text)).size <= 5
      return cells.length > 0 && (numbers * 2 < cells.length || isCode)
    }
    // '거래구분'에는 거래한 방법이 적히기도 한다. 지출과 수입이 다 있고 금액의 부호로 나뉘지 않을 때만 쓴다.
    if (title.startsWith('거래')) {
      const amounts = filledCells(sheet, headerRow, amount).map(readAmount)
      const signs = new Set(amounts.map(Math.sign))
      return hasBothKinds(cells) && !(signs.has(1) && signs.has(-1))
    }
    // 카드 명세의 '구분'에는 일시불·할부가 들어 있기도 하다. 입출금과 관계없으면 쓰지 않는다.
    return sheet.rows.some((row) => {
      const text = row.cells[index]?.text ?? ''
      if (row.rowNumber <= headerRow) return false
      if (DIRECTION_HINT.test(text)) return true
      // 양수로 적은 취소는 부호로 지출과 구별할 수 없어 구분 열이 필요하다.
      return CANCELLED.test(text) && amount !== undefined && readAmount(row.cells[amount]) > 0
    })
  })
  // 구분 열이 여럿이면 지출과 수입이 다 적힌 열이 먼저다.
  const direction =
    usable.find((index) => hasBothKinds(filledCells(sheet, headerRow, index))) ?? usable[0]
  const bySign = splitBySign(sheet, headerRow, amount, direction)
  if (direction !== undefined && !bySign.isSplit) columns.direction = direction

  const amountMode =
    columns.income !== undefined || columns.expense !== undefined
      ? 'separate_columns'
      : columns.direction !== undefined && columns.amount !== undefined
        ? 'direction'
        : 'signed'
  const known = bySign.isSplit ? bySign.expenseSign : undefined
  const expenseSign = known ?? guessExpenseSign(sheet, headerRow, columns.amount)
  return { columns, amountMode, expenseSign }
}

/**
 * 금액의 부호만으로 지출과 수입이 나뉘어 구분 열이 필요 없는지 본다.
 * 뜻이 분명한 말과 부호가 모든 줄에서 맞으면 어느 부호가 지출인지도 알 수 있어, 나머지 말의 뜻을 묻지 않아도 된다.
 */
function splitBySign(
  sheet: ParsedImportSheet,
  headerRow: number,
  amountColumn: number | undefined,
  directionColumn: number | undefined,
): { isSplit: boolean; expenseSign?: ImportMapping['expenseSign'] } {
  if (amountColumn === undefined || directionColumn === undefined) return { isSplit: false }
  const expenseSigns = new Set<'negative' | 'positive'>()
  const kinds = new Set<TransactionType>()
  const words = { plus: new Set<string>(), minus: new Set<string>() }
  for (const row of sheet.rows) {
    const amount = readAmount(row.cells[amountColumn])
    if (row.rowNumber <= headerRow || amount === 0) continue
    const word = row.cells[directionColumn]?.text.trim() ?? ''
    words[amount < 0 ? 'minus' : 'plus'].add(word)
    const kind = knownDirection(word)
    if (!kind) continue
    kinds.add(kind)
    expenseSigns.add(amount < 0 === (kind === 'expense') ? 'negative' : 'positive')
  }
  if (kinds.has('transfer') || expenseSigns.size > 1) return { isSplit: false }
  // '계좌이체'가 한쪽 부호에만 있으면 내 계좌끼리 옮긴 돈일 수 있어 뜻을 묻는다. 양쪽에 있으면 한 가지로 답할 수 없다.
  const isUnclearTransfer = (word: string) => word.includes('이체') && !knownDirection(word)
  for (const word of [...words.plus, ...words.minus])
    if (isUnclearTransfer(word) && !(words.plus.has(word) && words.minus.has(word)))
      return { isSplit: false }
  // 부호마다 한 가지 말만 적혀 있으면 구분 열은 부호와 같은 내용이다.
  const sameAsSign =
    words.plus.size === 1 && words.minus.size === 1 && [...words.plus][0] !== [...words.minus][0]
  return { isSplit: kinds.size === 2 || sameAsSign, expenseSign: [...expenseSigns][0] }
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
    const known = knownDirection(value)
    if (known && !result[value]) result[value] = known
  }
  return result
}

/**
 * 지출인지 수입인지 아직 정하지 않은 구분. 빈칸은 빈 글자로 돌려준다.
 * 날짜나 금액이 없는 합계 줄 같은 것은 묻지 않는다.
 */
export function unclearDirections(
  sheet: ParsedImportSheet,
  { headerRow, columns, directionValues }: ImportMapping,
): string[] {
  const { date, amount, direction } = columns
  if (date === undefined || amount === undefined || direction === undefined) return []
  const used = wordsOnTradeRows(sheet, headerRow, date, [amount], direction)
  return [...distinctValues(sheet, headerRow, direction), ''].filter(
    (value) => used.has(value) && !directionValues[value],
  )
}

/** 어느 계좌에 넣을지 아직 정하지 않은 이름. 빈칸은 빈 글자로 돌려준다. */
export function unclearAccounts(
  sheet: ParsedImportSheet,
  { headerRow, columns, amountMode, accountNames }: ImportMapping,
): string[] {
  const { date, amount, income, expense, account } = columns
  if (account === undefined) return []
  const amounts = amountMode === 'separate_columns' ? [income, expense] : [amount]
  const used = wordsOnTradeRows(sheet, headerRow, date, amounts, account)
  return [...distinctValues(sheet, headerRow, account), ''].filter(
    (name) => used.has(name) && !accountNames[name],
  )
}

/** 날짜와 금액이 있어 거래로 읽을 줄에서, 한 열에 적힌 말을 모은다. */
function wordsOnTradeRows(
  sheet: ParsedImportSheet,
  headerRow: number,
  date: number | undefined,
  amounts: ReadonlyArray<number | undefined>,
  column: number,
): Set<string> {
  return new Set(
    sheet.rows.flatMap((row) =>
      row.rowNumber > headerRow &&
      (date === undefined || row.cells[date]?.text.trim()) &&
      amounts.some((index) => index !== undefined && readAmount(row.cells[index]) !== 0)
        ? [row.cells[column]?.text.trim() ?? '']
        : [],
    ),
  )
}

/** 뜻을 짐작해 등록하지는 않지만, 지출과 수입이 섞였는지 살필 때는 단서로 쓰는 말 */
function directionClue(value: string): TransactionType | undefined {
  // 10,000줄 파일에서도 화면이 멈추지 않게, 구분 말일 수 없는 숫자와 긴 글은 바로 넘긴다.
  if (value.length > 20 || !/\p{L}/u.test(value)) return undefined
  const text = plain(value)
  if (/^(?:급여|월급|입)$|수입$/.test(text)) return 'income'
  if (/^출$|지출$/.test(text)) return 'expense'
  // 쓴 돈을 취소하면 돈이 돌아온다. '입금취소'는 반대라서 뺀다.
  if (/^(?!.*(?:입금|수입)).*(?:취소|환불|반품)(?:완료|건)?$/.test(text)) return 'income'
  return knownDirection(value)
}

export interface UnusedDirection {
  column: number
  /** 그 열에서 서로 다르게 적힌 두 줄 */
  examples: ParsedImportRow[]
}

/**
 * 지출과 수입이 섞인 것으로 보이는데 지금 열 맞추기로는 쓰지 않는 열.
 * 한 가지로 정하면 그 열에 적힌 말과 반대로 등록되는 줄이 생기므로, 그 열을 쓸지 사용자에게 묻는다.
 */
export function findUnusedDirection(
  sheet: ParsedImportSheet,
  { headerRow, columns, amountMode, expenseSign, directionValues }: ImportMapping,
): UnusedDirection | undefined {
  const separate = amountMode === 'separate_columns'
  // 입금 열과 출금 열이 다 있으면 금액이 적힌 자리로 이미 나뉜다.
  if (separate && columns.income !== undefined && columns.expense !== undefined) return undefined
  const amount = separate ? (columns.income ?? columns.expense) : columns.amount
  if (amount === undefined) return undefined

  const chosen = amountMode === 'direction' ? columns.direction : undefined
  if (amountMode === 'direction' && chosen === undefined) return undefined
  const rows = sheet.rows.filter(
    (row) =>
      row.rowNumber > headerRow &&
      readAmount(row.cells[amount]) !== 0 &&
      (columns.date === undefined || row.cells[columns.date]?.text.trim()),
  )
  const textAt = (row: ParsedImportRow, column: number) => row.cells[column]?.text.trim() ?? ''
  const minusRows = new Set(rows.filter((row) => readAmount(row.cells[amount]) < 0))
  const isMinus = (row: ParsedImportRow) => minusRows.has(row)
  const mixedSigns = minusRows.size > 0 && minusRows.size < rows.length
  const chosenHasBoth =
    chosen !== undefined && hasBothKinds(rows.flatMap((row) => row.cells[chosen] ?? []))

  /** 지금 답대로 등록될 종류. 아직 답하지 않았으면 undefined. */
  const typeOf = (row: ParsedImportRow): TransactionType | undefined => {
    if (separate) return columns.income === undefined ? 'expense' : 'income'
    if (chosen !== undefined) return directionValues[textAt(row, chosen)]
    return expenseSign && ((expenseSign === 'negative') === isMinus(row) ? 'expense' : 'income')
  }
  /** 답 하나로 함께 정해지는 줄의 묶음 */
  const answerOf = (row: ParsedImportRow) =>
    chosen === undefined ? String(isMinus(row)) : textAt(row, chosen)

  const used = [columns.date, columns.account, amount, chosen]
  const header = sheet.rows.find((row) => row.rowNumber === headerRow)
  const clueOf = new Map<string, TransactionType | undefined>()
  const readClue = (text: string) => {
    if (!clueOf.has(text)) clueOf.set(text, directionClue(text))
    return clueOf.get(text)
  }
  let best: (UnusedDirection & { clues: number }) | undefined
  for (let column = 0; column < sheet.columnCount; column += 1) {
    if (used.includes(column)) continue
    const title = headerText(header?.cells[column])
    if (!isDirectionTitle(title) && !rows.some((row) => readClue(textAt(row, column)))) continue
    const written = rows.map((row) => {
      const text = textAt(row, column)
      return { row, text, type: typeOf(row), clue: readClue(text) }
    })
    const clues = written.filter(({ clue }) => clue).length
    const filled = written.filter(({ text }) => text).length
    const kinds = new Set(written.map(({ text }) => text)).size
    const isTitled = isDirectionTitle(title) && kinds > 1 && kinds <= 5 && !mixedSigns
    // 내용 열에 '급여 입금'이 하나 있다고 구분 열로 보지는 않는다. 다른 열이면 '취소' 하나도 수입이 섞였다는 단서다.
    const looksSorted =
      column === columns.description
        ? clues === filled
        : clues * 2 >= filled ||
          SORTING_TITLE.test(title) ||
          written.some(({ clue }) => clue === 'income')
    if (!isTitled && (clues === 0 || !looksSorted)) continue
    if (best && best.clues >= clues) continue

    const opposite = written.some(({ row, type, clue }) => {
      if (chosenHasBoth && knownDirection(textAt(row, chosen!))) return false
      return (type === 'income' && clue === 'expense') || (type === 'expense' && clue === 'income')
    })
    const groups = new Map<string, typeof written>()
    for (const item of written) {
      if (chosen !== undefined && item.type) continue
      const key = answerOf(item.row)
      const group = groups.get(key)
      if (group) group.push(item)
      else groups.set(key, [item])
    }
    const oneAnswerMixes = [...groups.values()].some((group) => {
      const income = group.filter(({ clue }) => clue === 'income').length
      const expense = group.filter(({ clue }) => clue === 'expense').length
      if (income > 0 && expense > 0) return true
      // '수입'만 적고 나머지는 비워 둔 열도 있다. 부호가 섞인 금액은 부호로 나뉘니 여기서 묻지 않는다.
      if (chosen !== undefined || mixedSigns) return false
      if (income > 0) return income < group.length
      // 쓴 돈만 적힌 카드 명세의 '카드결제'나 '자동출금'은 섞였다는 단서가 아니다.
      return (
        expense > 0 &&
        expense < group.length &&
        group.some(({ type, text, clue }) => clue && (!type || /^(지출|출금?)$/.test(plain(text))))
      )
    })
    if (!isTitled && !opposite && !oneAnswerMixes) continue

    const first =
      written.find(({ clue }) => clue === 'income') ??
      written.find(({ clue }) => clue) ??
      written[0]!
    const others = written.filter(
      ({ text, clue }) => text !== first.text && (!clue || clue !== first.clue),
    )
    const second = others.find(({ clue }) => clue) ?? others[0]
    const examples = [first.row, ...(second ? [second.row] : [])]
    best = { column, clues, examples: examples.sort((a, b) => a.rowNumber - b.rowNumber) }
  }
  return best && { column: best.column, examples: best.examples }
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
