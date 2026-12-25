import {
  distinctValues,
  findFirstAmount,
  findUnusedDirection,
  guessAccountNames,
  guessColumns,
  guessDirectionValues,
  guessExpenseSign,
  unclearAccounts,
  unclearDirections,
  yearlessDates,
  type ImportMapping,
  type ParsedImportSheet,
  type ParsedImportWorkbook,
} from '../import/index.ts'
import { ACCOUNTS } from './sample.ts'

/** 이체를 받는 계좌는 사용자가 고르기 전까지 빈 글자다. */
export type Mapping = ImportMapping & {
  accountId: string
  toAccountId: string
  /** 해를 넘긴 것처럼 보이는 파일에서 모두 같은 해인지. 답하기 전에는 undefined. */
  sameYear?: boolean | undefined
  /** 지출과 수입을 나누는 열로 보이지만 쓰지 않기로 한 열 */
  ignoredDirection?: number | undefined
}

export function guessMapping({ sheet }: ParsedImportWorkbook, headerRow?: number): Mapping {
  const header = headerRow ?? sheet.rows[0]?.rowNumber ?? 1
  const guessed = guessColumns(sheet, header)
  return {
    headerRow: header,
    ...guessed,
    directionValues: guessDirectionValues(distinctValues(sheet, header, guessed.columns.direction)),
    accountNames: guessAccountNames(distinctValues(sheet, header, guessed.columns.account), ACCOUNTS),
    accountId: ACCOUNTS[0].id,
    toAccountId: '',
  }
}

/**
 * 금액을 한 열에서만 읽고 있었으면 방식이 바뀌어도 그 열을 계속 읽는다.
 * 제목으로 따로 잡아 둔 다른 금액 열로 넘어가면, 묻지도 않은 금액이 말없이 바뀐다.
 */
function keepAmountColumn(current: Mapping, amountMode: Mapping['amountMode']): Mapping['columns'] {
  const { columns } = current
  const sides = (['expense', 'income'] as const).filter((side) => columns[side] !== undefined)
  const [side] = sides
  if (!side || sides.length === 2) return columns
  const wasSeparate = current.amountMode === 'separate_columns'
  if (wasSeparate === (amountMode === 'separate_columns')) return columns
  const next = { ...columns }
  if (wasSeparate) next.amount = columns[side]!
  else if (columns.amount !== undefined) next[side] = columns.amount
  return next
}

/** 사용자가 고친 값에 맞춰, 그 값에 기대던 추측을 다시 한다. */
export function applyChange(
  sheet: ParsedImportSheet,
  current: Mapping,
  change: Partial<Mapping>,
): Mapping {
  const next = {
    ...current,
    columns: keepAmountColumn(current, change.amountMode ?? current.amountMode),
    ...change,
  }
  const { headerRow, columns } = next
  if (columns.date !== current.columns.date) {
    next.baseYear = undefined
    next.sameYear = undefined
  }
  if (columns.direction !== current.columns.direction)
    next.directionValues = guessDirectionValues(distinctValues(sheet, headerRow, columns.direction))
  if (columns.account !== current.columns.account)
    next.accountNames = guessAccountNames(distinctValues(sheet, headerRow, columns.account), ACCOUNTS)
  if (columns.amount !== current.columns.amount || next.amountMode !== current.amountMode)
    next.expenseSign = guessExpenseSign(sheet, headerRow, columns.amount)
  return next
}

export const hasTransfer = (sheet: ParsedImportSheet, mapping: Mapping) =>
  mapping.amountMode === 'direction' &&
  [...distinctValues(sheet, mapping.headerRow, mapping.columns.direction), ''].some(
    (value) => mapping.directionValues[value] === 'transfer',
  )

export const isYear = (year: number | undefined) =>
  year !== undefined && Number.isInteger(year) && year >= 2000 && year <= 2100

/** 구분으로 보이는 열을 쓰겠다고 답했을 때 바꿀 값. 그 열이 내용이나 메모로 잡혀 있었으면 비워 다시 고르게 한다. */
export function splitByColumn(current: Mapping, column: number): Partial<Mapping> {
  const next = { ...keepAmountColumn(current, 'direction'), direction: column }
  delete next.income
  delete next.expense
  if (next.description === column) delete next.description
  if (next.memo === column) delete next.memo
  return { amountMode: 'direction', columns: next }
}

/** 추측으로 넘기면 잘못 등록될 수 있어 먼저 묻는 것. 화면에 놓인 순서대로 돌려준다. */
export function openQuestions(
  sheet: ParsedImportSheet,
  mapping: Mapping,
  unused = findUnusedDirection(sheet, mapping),
): string[] {
  const { columns, amountMode, headerRow, baseYear } = mapping
  const questions: string[] = []
  if (columns.date === undefined) questions.push('날짜 열을 선택해 주세요.')
  const yearless = yearlessDates(sheet, headerRow, columns.date)
  if (yearless.crossesYear && mapping.sameYear === undefined)
    questions.push('날짜에 연도가 없는데 해를 넘긴 것 같아요. 모두 같은 해인지 골라 주세요.')
  else if (yearless.crossesYear && !mapping.sameYear)
    questions.push(
      '해가 바뀌는 파일은 연도가 있어야 해요. 엑셀에서 날짜를 2026-12-05처럼 고쳐 주세요.',
    )
  else if (yearless.found && !isYear(baseYear))
    questions.push('날짜에 연도가 없어요. 몇 년도 거래인지 적어 주세요.')

  if (amountMode === 'separate_columns') {
    if (columns.income === undefined && columns.expense === undefined)
      questions.push('입금 열 또는 출금 열을 선택해 주세요.')
  } else if (columns.amount === undefined) questions.push('금액 열을 선택해 주세요.')
  else if (amountMode === 'signed' && !findFirstAmount(sheet, headerRow, columns.amount))
    questions.push('금액 열에서 금액을 읽지 못했어요. 다른 열을 골라 주세요.')
  if (amountMode === 'direction' && columns.direction === undefined)
    questions.push('입출금 구분 열을 선택해 주세요.')

  if (unused && unused.column !== mapping.ignoredDirection)
    questions.push('지출과 수입이 섞인 것 같아요. 어느 열로 나눌지 골라 주세요.')
  else if (
    amountMode === 'signed' &&
    !mapping.expenseSign &&
    findFirstAmount(sheet, headerRow, columns.amount)
  )
    questions.push('금액이 쓴 돈인지 받은 돈인지 골라 주세요.')
  if (amountMode === 'direction')
    for (const value of unclearDirections(sheet, mapping))
      questions.push(
        value ? `구분에 적힌 "${value}"의 뜻을 골라 주세요.` : '구분이 빈칸인 줄의 뜻을 골라 주세요.',
      )

  if (columns.description === undefined) questions.push('내용 열을 선택해 주세요.')
  for (const name of unclearAccounts(sheet, mapping))
    questions.push(
      `${name ? `"${name}"` : '계좌가 빈칸인'} 거래를 넣을 계좌를 골라 주세요. 나눌 필요가 없으면 계좌 열을 '선택 안 함'으로 바꾸세요.`,
    )
  if (hasTransfer(sheet, mapping) && !mapping.toAccountId)
    questions.push('이체한 돈을 받은 계좌를 골라 주세요.')
  return questions
}
