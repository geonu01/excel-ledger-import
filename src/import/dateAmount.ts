import { isValidISODate } from './date.ts'
import { isWon } from './money.ts'
import {
  MAX_AMOUNT,
  type ISODate,
  type ImportMapping,
  type TransactionType,
  type Won,
} from './types.ts'
import type { ParsedImportCell } from './types.ts'

export type DateParseReason =
  | 'empty_date'
  | 'formula_not_allowed'
  | 'non_existent_1900_leap_day'
  | 'invalid_excel_serial'
  | 'base_year_required'
  | 'invalid_date_format'
  | 'invalid_calendar_date'
  | 'date_out_of_supported_range'

export type DateParseResult =
  | { ok: true; date: ISODate }
  | { ok: false; reason: DateParseReason; message: string }

const MS_PER_DAY = 86_400_000
const UTC_1899_12_31 = Date.UTC(1899, 11, 31)
const UTC_1899_12_30 = Date.UTC(1899, 11, 30)
const UTC_1904_01_01 = Date.UTC(1904, 0, 1)
const MAX_EXCEL_SERIAL = 2_958_465 // 9999-12-31

/**
 * 거래 허용 날짜 범위(2000-01-01 ~ 2100-12-31) 확인
 */
export function isTransactionDateInRange(date: ISODate): boolean {
  return isValidISODate(date) && date >= '2000-01-01' && date <= '2100-12-31'
}

/**
 * xlsx 숫자 serial 날짜를 ISO 달력 날짜(YYYY-MM-DD)로 변환한다.
 * - 1900 체계(기본): serial 1 = 1900-01-01, serial 59 = 1900-02-28,
 *   존재하지 않는 윤일인 serial 60(1900-02-29)은 거부, serial 61 = 1900-03-01.
 * - 1904 체계(date1904=true): serial 0 = 1904-01-01 (1904년은 실제 윤년이므로 serial 59 = 1904-02-29 유효).
 * - 소수 시간 부분은 시간대 변환 없이 버린다.
 */
export function parseExcelSerialDate(
  serial: number,
  options?: { date1904?: boolean | undefined },
): DateParseResult {
  if (typeof serial !== 'number' || !Number.isFinite(serial)) {
    return {
      ok: false,
      reason: 'invalid_excel_serial',
      message: '날짜로 읽을 수 없는 숫자예요. 2026-12-05처럼 적어 주세요.',
    }
  }

  const date1904 = options?.date1904 === true
  const wholeDays = Math.floor(serial)

  if (date1904) {
    if (wholeDays < 0 || wholeDays > MAX_EXCEL_SERIAL) {
      return {
        ok: false,
        reason: 'invalid_excel_serial',
        message: '날짜로 읽을 수 없는 숫자예요. 2026-12-05처럼 적어 주세요.',
      }
    }
    const utcMs = UTC_1904_01_01 + wholeDays * MS_PER_DAY
    const dateObj = new Date(utcMs)
    const year = dateObj.getUTCFullYear()
    if (!Number.isFinite(utcMs) || year < 1904 || year > 9999) {
      return {
        ok: false,
        reason: 'invalid_excel_serial',
        message: '날짜로 읽을 수 없는 숫자예요. 2026-12-05처럼 적어 주세요.',
      }
    }
    const iso = dateObj.toISOString().slice(0, 10)
    if (!isValidISODate(iso)) {
      return {
        ok: false,
        reason: 'invalid_calendar_date',
        message: '달력에 없는 날짜예요.',
      }
    }
    return { ok: true, date: iso }
  }

  if (wholeDays < 1 || wholeDays > MAX_EXCEL_SERIAL) {
    return {
      ok: false,
      reason: 'invalid_excel_serial',
      message: '날짜로 읽을 수 없는 숫자예요. 2026-12-05처럼 적어 주세요.',
    }
  }

  if (wholeDays === 60) {
    return {
      ok: false,
      reason: 'non_existent_1900_leap_day',
      message: '존재하지 않는 날짜(1900-02-29)는 가져올 수 없어요.',
    }
  }

  const baseUtc = wholeDays < 60 ? UTC_1899_12_31 : UTC_1899_12_30
  const utcMs = baseUtc + wholeDays * MS_PER_DAY
  const dateObj = new Date(utcMs)
  const year = dateObj.getUTCFullYear()
  if (!Number.isFinite(utcMs) || year < 1900 || year > 9999) {
    return {
      ok: false,
      reason: 'invalid_excel_serial',
      message: '날짜로 읽을 수 없는 숫자예요. 2026-12-05처럼 적어 주세요.',
    }
  }

  const iso = dateObj.toISOString().slice(0, 10)
  if (!isValidISODate(iso)) {
    return {
      ok: false,
      reason: 'invalid_calendar_date',
      message: '달력에 없는 날짜예요.',
    }
  }

  return { ok: true, date: iso }
}

/** 한글 문서와 옛 프로그램에서 오는 전각 숫자·기호를 반각으로 바꾼다. ①이나 ² 같은 글자는 숫자로 바꾸지 않는다. */
function toHalfWidth(text: string): string {
  return text
    .replace(/[\uFF01-\uFF5E]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replaceAll('\uFFE6', '₩')
    .replaceAll('\u2212', '-')
    .trim()
}

// 날짜 뒤의 요일과 시각은 읽고 버린다. 시간대가 붙은 시각은 날짜가 달라질 수 있어 받지 않는다.
const WEEKDAY_TIME = String.raw`(?:\s*\([월화수목금토일]\))?(?:(?:T|\s+)(?:(?:오전|오후|AM|PM)\s*)?\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s*(?:AM|PM))?)?`
const YEAR_FIRST = new RegExp(
  String.raw`^(\d{4})\s*(?:([-/.])\s*(\d{1,2})\s*\2\s*(\d{1,2})\.?|년\s*(\d{1,2})월\s*(\d{1,2})일)${WEEKDAY_TIME}$`,
  'i',
)
const EIGHT_DIGITS = new RegExp(String.raw`^(\d{4})(\d{2})(\d{2})${WEEKDAY_TIME}$`, 'i')
const MONTH_DAY = new RegExp(
  String.raw`^(\d{1,2})\s*(?:[-/.]\s*(\d{1,2})\.?|월\s*(\d{1,2})일)${WEEKDAY_TIME}$`,
  'i',
)

/**
 * 연도가 맨 앞에 오는 날짜는 구분 기호나 0을 붙였는지와 상관없이 읽는다.
 * 연도가 없는 날짜는 baseYear를 받았을 때만 읽고, 12/05/26처럼 순서를 알 수 없는 날짜는 읽지 않는다.
 */
export function parseDateText(rawText: string, baseYear?: number): DateParseResult {
  const text = toHalfWidth(rawText)
  if (text.length === 0) return { ok: false, reason: 'empty_date', message: '날짜가 비어 있어요.' }

  const full = YEAR_FIRST.exec(text)
  const digits = full ? null : EIGHT_DIGITS.exec(text)
  const short = full || digits ? null : MONTH_DAY.exec(text)
  const [year, month, day] = full
    ? [full[1], full[3] ?? full[5], full[4] ?? full[6]]
    : digits
      ? [digits[1], digits[2], digits[3]]
      : [baseYear?.toString(), short?.[1], short?.[2] ?? short?.[3]]

  if (!month || !day)
    return {
      ok: false,
      reason: 'invalid_date_format',
      message: '날짜로 읽을 수 없어요. 2026-12-05처럼 적어 주세요.',
    }
  if (!year || !/^\d{4}$/.test(year))
    return { ok: false, reason: 'base_year_required', message: '연도가 없는 날짜예요.' }

  const date = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
  return isValidISODate(date)
    ? { ok: true, date }
    : { ok: false, reason: 'invalid_calendar_date', message: '달력에 없는 날짜예요.' }
}

/**
 * 파싱된 셀에서 날짜를 추출한다.
 * - 매핑 대상 셀에 수식(`hasFormula`)이 있으면 캐시 값이 있어도 즉시 거부한다.
 * - xlsx 숫자 셀은 20261205 같은 8자리면 날짜 글자로, 아니면 엑셀 날짜 숫자로 읽는다.
 *   엑셀 날짜 숫자는 7자리를 넘지 않아 서로 겹치지 않는다.
 */
export function parseImportDateCell(
  cell: ParsedImportCell | undefined,
  options: {
    baseYear?: number | undefined
    allowExcelSerial?: boolean | undefined
    date1904?: boolean | undefined
    enforceSupportedRange?: boolean | undefined
  },
): DateParseResult {
  if (!cell) {
    return { ok: false, reason: 'empty_date', message: '날짜가 비어 있어요.' }
  }
  if (cell.hasFormula) {
    return {
      ok: false,
      reason: 'formula_not_allowed',
      message: '수식이 포함된 날짜 셀은 가져올 수 없어요.',
    }
  }
  if (cell.valueType === 'empty' || cell.text.trim().length === 0) {
    return { ok: false, reason: 'empty_date', message: '날짜가 비어 있어요.' }
  }

  let parsed: DateParseResult
  if (typeof cell.rawValue === 'number' && options.allowExcelSerial !== false) {
    parsed =
      cell.rawValue > MAX_EXCEL_SERIAL && Number.isInteger(cell.rawValue)
        ? parseDateText(String(cell.rawValue))
        : parseExcelSerialDate(cell.rawValue, { date1904: options.date1904 })
  } else {
    parsed = parseDateText(cell.text, options.baseYear)
  }

  if (!parsed.ok) return parsed
  if (options.enforceSupportedRange === true && !isTransactionDateInRange(parsed.date)) {
    return {
      ok: false,
      reason: 'date_out_of_supported_range',
      message: '날짜는 2000-01-01부터 2100-12-31 사이여야 해요.',
    }
  }
  return parsed
}

export type SignedWonParseReason =
  | 'empty_amount'
  | 'decimal_not_allowed'
  | 'foreign_currency_not_allowed'
  | 'invalid_amount_format'
  | 'amount_out_of_range'

export type SignedWonParseResult =
  | { ok: true; value: number; explicitPlus: boolean }
  | { ok: false; reason: SignedWonParseReason; message: string }

// 한국어 윈도에서 저장한 CSV에는 ₩ 대신 역슬래시가 들어온다.
const AMOUNT_TEXT =
  /^([+-])?\s*(?:[₩\\]|KRW)?\s*([+-])?\s*(\d+|\d{1,3}(?:,\d{3})+)(\.\d*)?\s*(?:원|KRW)?$/i

/** 회계 서식에서는 0원이나 빈칸을 '-'로 적는다. */
const isBlankAmount = (text: string) => /^-*$/.test(toHalfWidth(text))

/**
 * 부호 있는 원화 금액 셀 값을 정수 원으로 파싱한다.
 * - 32,000 · 32000.00 · ₩32,000 · 32,000원을 읽고, 1원 미만 금액, 외화, 잘못된 쉼표 위치는 거부한다.
 * - 부동소수 계산이나 toFixed/parseFloat를 사용하지 않는다.
 */
export function parseSignedWonCell(
  raw: string | number | boolean | null | undefined,
): SignedWonParseResult {
  if (raw === null || raw === undefined || typeof raw === 'boolean') {
    return { ok: false, reason: 'empty_amount', message: '금액이 비어 있어요.' }
  }

  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || !Number.isInteger(raw)) {
      return {
        ok: false,
        reason: 'decimal_not_allowed',
        message: '소수점 금액은 가져올 수 없어요.',
      }
    }
    if (!Number.isSafeInteger(raw) || Math.abs(raw) > MAX_AMOUNT) {
      return {
        ok: false,
        reason: 'amount_out_of_range',
        message: '허용된 금액 범위를 초과했어요.',
      }
    }
    return { ok: true, value: raw, explicitPlus: false }
  }

  const text = toHalfWidth(raw)
  if (isBlankAmount(text)) {
    return { ok: false, reason: 'empty_amount', message: '금액이 비어 있어요.' }
  }

  if (/[$€¥￥£]|USD|JPY|EUR|CNY|GBP/i.test(text)) {
    return {
      ok: false,
      reason: 'foreign_currency_not_allowed',
      message: '외화 금액은 자동으로 환산하지 않아요.',
    }
  }

  const match = AMOUNT_TEXT.exec(text)
  if (!match || (match[1] && match[2])) {
    return {
      ok: false,
      reason: 'invalid_amount_format',
      message: '금액으로 읽을 수 없어요.',
    }
  }
  const decimals = (match[4] ?? '').slice(1)
  if (decimals.length > 2) {
    // 32.000은 32원일 수도, 천 단위를 점으로 적은 32,000원일 수도 있다.
    return {
      ok: false,
      reason: 'invalid_amount_format',
      message: '점이 천 단위인지 소수점인지 알 수 없어요. 32,000처럼 적어 주세요.',
    }
  }
  if (/[1-9]/.test(decimals)) {
    return {
      ok: false,
      reason: 'decimal_not_allowed',
      message: '소수점 금액은 가져올 수 없어요.',
    }
  }

  const signChar = match[1] ?? match[2]
  const digits = match[3]!.replaceAll(',', '')
  const magnitudeBig = BigInt(digits)
  if (magnitudeBig > BigInt(MAX_AMOUNT)) {
    return {
      ok: false,
      reason: 'amount_out_of_range',
      message: '허용된 금액 범위를 초과했어요.',
    }
  }

  const magnitude = Number(magnitudeBig)
  if (!isWon(magnitude)) {
    return {
      ok: false,
      reason: 'amount_out_of_range',
      message: '허용된 금액 범위를 초과했어요.',
    }
  }

  if (magnitude === 0) {
    return { ok: true, value: 0, explicitPlus: signChar === '+' }
  }

  const signedValue = signChar === '-' ? -magnitude : magnitude
  return {
    ok: true,
    value: signedValue,
    explicitPlus: signChar === '+',
  }
}

export type ResolvedRowAmountResult =
  | { ok: true; type: TransactionType; amount: Won }
  | { ok: false; fields: Record<string, string> }

/**
 * 매핑 설정(signed | direction | separate_columns)에 따라 행의 거래 종류(type)와 양수 금액(amount)을 결정한다.
 * - 금액 한 열(signed)에서 어느 부호가 지출인지 정하지 않았으면 추측하지 않고 오류로 돌려준다.
 * - 매핑 대상 열에 수식(`hasFormula`)이 있으면 캐시 값이 있어도 수식 오류로 거부한다.
 * - 부호와 입출금 구분 충돌, 입·출금 두 열 모두 양수, 0원, 소수 원, 범위 초과를 모두 거부한다.
 */
export function resolveRowAmount(
  cells: readonly ParsedImportCell[],
  mapping: ImportMapping,
): ResolvedRowAmountResult {
  if (mapping.amountMode === 'signed') {
    const { expenseSign } = mapping
    if (!expenseSign) {
      return { ok: false, fields: { amount: '쓴 돈인지 받은 돈인지 정하지 않았어요.' } }
    }
    const amountCol = mapping.columns.amount
    if (amountCol === undefined) {
      return { ok: false, fields: { amount: '금액 열이 지정되지 않았어요.' } }
    }
    const cell = cells[amountCol]
    if (!cell || cell.valueType === 'empty' || isBlankAmount(cell.text)) {
      return { ok: false, fields: { amount: '금액이 비어 있어요.' } }
    }
    if (cell.hasFormula) {
      return { ok: false, fields: { amount: '수식이 포함된 금액 셀은 가져올 수 없어요.' } }
    }

    const parsed = parseSignedWonCell(
      typeof cell.rawValue === 'number' ? cell.rawValue : cell.text,
    )
    if (!parsed.ok) {
      return { ok: false, fields: { amount: parsed.message } }
    }
    if (parsed.value === 0) {
      return { ok: false, fields: { amount: '0원 거래는 등록할 수 없어요.' } }
    }

    const isNegative = parsed.value < 0
    const type: TransactionType =
      expenseSign === 'negative'
        ? isNegative
          ? 'expense'
          : 'income'
        : isNegative
          ? 'income'
          : 'expense'

    return { ok: true, type, amount: Math.abs(parsed.value) }
  }

  if (mapping.amountMode === 'direction') {
    const expenseSign = mapping.expenseSign ?? 'negative'
    const dirCol = mapping.columns.direction
    const amountCol = mapping.columns.amount
    const fields: Record<string, string> = {}

    if (dirCol === undefined) {
      fields.direction = '입출금 구분 열이 지정되지 않았어요.'
    }
    if (amountCol === undefined) {
      fields.amount = '금액 열이 지정되지 않았어요.'
    }
    if (Object.keys(fields).length > 0) {
      return { ok: false, fields }
    }

    const dirCell = cells[dirCol!]
    const amountCell = cells[amountCol!]

    if (dirCell?.hasFormula) {
      fields.direction = '수식이 포함된 입출금 구분 셀은 가져올 수 없어요.'
    }
    if (amountCell?.hasFormula) {
      fields.amount = '수식이 포함된 금액 셀은 가져올 수 없어요.'
    }
    if (Object.keys(fields).length > 0) {
      return { ok: false, fields }
    }

    const dirKey = dirCell?.text.trim() ?? ''
    const resolvedType = mapping.directionValues[dirKey]
    if (!resolvedType) {
      fields.direction = '지출인지 수입인지 정하지 않은 구분이에요.'
    }

    if (!amountCell || amountCell.valueType === 'empty' || isBlankAmount(amountCell.text)) {
      fields.amount = '금액이 비어 있어요.'
      return { ok: false, fields }
    }

    const parsed = parseSignedWonCell(
      typeof amountCell.rawValue === 'number' ? amountCell.rawValue : amountCell.text,
    )
    if (!parsed.ok) {
      fields.amount = parsed.message
      return { ok: false, fields }
    }
    if (parsed.value === 0) {
      fields.amount = '0원 거래는 등록할 수 없어요.'
      return { ok: false, fields }
    }

    if (resolvedType === 'income' && parsed.value < 0) {
      fields.amount = '입금 구분과 음수 금액 부호가 충돌해요.'
      return { ok: false, fields }
    }
    if (resolvedType === 'expense') {
      if (expenseSign === 'positive' && parsed.value < 0) {
        fields.amount = '지출 양수 규칙과 음수 금액 부호가 충돌해요.'
        return { ok: false, fields }
      }
      if (expenseSign === 'negative' && parsed.explicitPlus) {
        fields.amount = '지출 구분과 양수(+) 금액 부호가 충돌해요.'
        return { ok: false, fields }
      }
    }
    if (resolvedType === 'transfer' && parsed.value < 0 && expenseSign === 'positive') {
      fields.amount = '이체 금액 부호가 올바르지 않아요.'
      return { ok: false, fields }
    }

    if (Object.keys(fields).length > 0 || !resolvedType) {
      return { ok: false, fields }
    }

    return { ok: true, type: resolvedType, amount: Math.abs(parsed.value) }
  }

  // separate_columns
  const incomeCol = mapping.columns.income
  const expenseCol = mapping.columns.expense
  const fields: Record<string, string> = {}

  if (incomeCol === undefined && expenseCol === undefined) {
    return {
      ok: false,
      fields: { amount: '입금 또는 출금 열이 지정되지 않았어요.' },
    }
  }

  const incomeCell = incomeCol !== undefined ? cells[incomeCol] : undefined
  const expenseCell = expenseCol !== undefined ? cells[expenseCol] : undefined

  if (incomeCell?.hasFormula) {
    fields.income = '수식이 포함된 입금 셀은 가져올 수 없어요.'
  }
  if (expenseCell?.hasFormula) {
    fields.expense = '수식이 포함된 출금 셀은 가져올 수 없어요.'
  }
  if (Object.keys(fields).length > 0) {
    return { ok: false, fields }
  }

  let incomeVal = 0
  if (incomeCell && incomeCell.valueType !== 'empty' && !isBlankAmount(incomeCell.text)) {
    const parsedIncome = parseSignedWonCell(
      typeof incomeCell.rawValue === 'number' ? incomeCell.rawValue : incomeCell.text,
    )
    if (!parsedIncome.ok) {
      fields.income = parsedIncome.message
    } else if (parsedIncome.value < 0) {
      fields.income = '입금 열에는 음수 금액을 넣을 수 없어요.'
    } else {
      incomeVal = parsedIncome.value
    }
  }

  let expenseVal = 0
  if (expenseCell && expenseCell.valueType !== 'empty' && !isBlankAmount(expenseCell.text)) {
    const parsedExpense = parseSignedWonCell(
      typeof expenseCell.rawValue === 'number' ? expenseCell.rawValue : expenseCell.text,
    )
    if (!parsedExpense.ok) {
      fields.expense = parsedExpense.message
    } else if (parsedExpense.value < 0) {
      fields.expense = '출금 열에는 음수 금액을 넣을 수 없어요.'
    } else {
      expenseVal = parsedExpense.value
    }
  }

  if (Object.keys(fields).length > 0) {
    return { ok: false, fields }
  }

  if (incomeVal > 0 && expenseVal > 0) {
    return {
      ok: false,
      fields: {
        income: '입금과 출금 두 열에 동시에 금액이 있어요.',
        expense: '입금과 출금 두 열에 동시에 금액이 있어요.',
      },
    }
  }

  if (incomeVal === 0 && expenseVal === 0) {
    return {
      ok: false,
      fields: { amount: '입금 또는 출금 금액이 0원이거나 비어 있어요.' },
    }
  }

  if (incomeVal > 0) {
    return { ok: true, type: 'income', amount: incomeVal }
  }
  return { ok: true, type: 'expense', amount: expenseVal }
}
