import { describe, expect, it } from 'vitest'
import {
  isTransactionDateInRange,
  parseExcelSerialDate,
  parseDateText,
  parseImportDateCell,
  parseSignedWonCell,
  resolveRowAmount,
} from './dateAmount.ts'
import type { ImportMapping, ParsedImportCell } from './types.ts'

function makeCell(
  rawValue: string | number | boolean | null,
  overrides: Partial<ParsedImportCell> = {},
): ParsedImportCell {
  const text = rawValue === null ? '' : String(rawValue)
  const valueType =
    rawValue === null
      ? 'empty'
      : typeof rawValue === 'number'
        ? 'number'
        : typeof rawValue === 'boolean'
          ? 'boolean'
          : 'string'
  return {
    text,
    rawValue,
    valueType,
    hasFormula: false,
    ...overrides,
  }
}

describe('parseExcelSerialDate (1900 / 1904 체계 및 1900-02-29 거부)', () => {
  it('1900 체계에서 1=1900-01-01, 59=1900-02-28, 61=1900-03-01, 46344=2026-11-18을 정확히 계산한다', () => {
    expect(parseExcelSerialDate(1, { date1904: false })).toEqual({
      ok: true,
      date: '1900-01-01',
    })
    expect(parseExcelSerialDate(59, { date1904: false })).toEqual({
      ok: true,
      date: '1900-02-28',
    })
    expect(parseExcelSerialDate(61, { date1904: false })).toEqual({
      ok: true,
      date: '1900-03-01',
    })
    expect(parseExcelSerialDate(46344, { date1904: false })).toEqual({
      ok: true,
      date: '2026-11-18',
    })
  })

  it('1900 체계에서 존재하지 않는 윤일 1900-02-29(serial 60 및 60.x)를 거부한다', () => {
    const res60 = parseExcelSerialDate(60, { date1904: false })
    expect(res60.ok).toBe(false)
    if (!res60.ok) {
      expect(res60.reason).toBe('non_existent_1900_leap_day')
    }

    const res60Fraction = parseExcelSerialDate(60.75, { date1904: false })
    expect(res60Fraction.ok).toBe(false)
    if (!res60Fraction.ok) {
      expect(res60Fraction.reason).toBe('non_existent_1900_leap_day')
    }
  })

  it('1904 체계에서 0=1904-01-01, 59=1904-02-29(실제 윤년), 60=1904-03-01, 44882=2026-11-18을 계산한다', () => {
    expect(parseExcelSerialDate(0, { date1904: true })).toEqual({
      ok: true,
      date: '1904-01-01',
    })
    expect(parseExcelSerialDate(59, { date1904: true })).toEqual({
      ok: true,
      date: '1904-02-29',
    })
    expect(parseExcelSerialDate(60, { date1904: true })).toEqual({
      ok: true,
      date: '1904-03-01',
    })
    expect(parseExcelSerialDate(44882, { date1904: true })).toEqual({
      ok: true,
      date: '2026-11-18',
    })
  })

  it('소수 시각(시간 부분)은 시간대 변환 없이 버리고 달력 날짜만 추출한다', () => {
    expect(parseExcelSerialDate(46344.999, { date1904: false })).toEqual({
      ok: true,
      date: '2026-11-18',
    })
    expect(parseExcelSerialDate(44882.001, { date1904: true })).toEqual({
      ok: true,
      date: '2026-11-18',
    })
  })

  it('유효 범위 밖(0 이하 1900 체계, 음수 1904 체계, NaN, Infinity)을 거부한다', () => {
    expect(parseExcelSerialDate(0, { date1904: false }).ok).toBe(false)
    expect(parseExcelSerialDate(-1, { date1904: true }).ok).toBe(false)
    expect(parseExcelSerialDate(Number.NaN).ok).toBe(false)
    expect(parseExcelSerialDate(Number.POSITIVE_INFINITY).ok).toBe(false)
  })
})

describe('parseDateText', () => {
  it.each([
    ['2026-12-05', '2026-12-05'],
    ['2026/12/05', '2026-12-05'],
    ['2026.12.05', '2026-12-05'],
    ['20261205', '2026-12-05'],
    ['2026-1-5', '2026-01-05'],
    ['2026/1/5', '2026-01-05'],
    ['2026. 1. 5.', '2026-01-05'],
    ['2026. 1. 5. (월)', '2026-01-05'],
    ['2026년 1월 5일', '2026-01-05'],
    ['２０２６－０１－０５', '2026-01-05'],
    ['2026-12-05 14:25:30', '2026-12-05'],
    ['2026-12-05T14:25', '2026-12-05'],
    ['2026/12/05 오후 2:25', '2026-12-05'],
    ['2026. 12. 5. 오전 9:05:00', '2026-12-05'],
    ['2024.02.29', '2024-02-29'],
  ])('%s → %s', (text, date) => {
    expect(parseDateText(text)).toEqual({ ok: true, date })
  })

  it.each([
    ['', 'empty_date'],
    ['2026-02-29', 'invalid_calendar_date'],
    ['20261301', 'invalid_calendar_date'],
    ['2026-12/05', 'invalid_date_format'],
    ['26.12.05', 'invalid_date_format'],
    ['12/05/2026', 'invalid_date_format'],
    ['2026-12-05T23:30:00Z', 'invalid_date_format'],
    ['2026-12-01 ~ 2026-12-31', 'invalid_date_format'],
    ['2026-12-0①', 'invalid_date_format'],
    ['Nov 18, 2026', 'invalid_date_format'],
    ['합계', 'invalid_date_format'],
  ])('%s은 추측하지 않고 거부한다', (text, reason) => {
    expect(parseDateText(text, 2026)).toMatchObject({ ok: false, reason })
  })

  it('연도가 없는 날짜는 연도를 받았을 때만 읽는다', () => {
    for (const text of ['12/5', '12.5', '12-05', '12월 5일']) {
      expect(parseDateText(text)).toMatchObject({ ok: false, reason: 'base_year_required' })
      expect(parseDateText(text, 2026)).toEqual({ ok: true, date: '2026-12-05' })
    }
    expect(parseDateText('2/29', 2024).ok).toBe(true)
    expect(parseDateText('2/29', 2026)).toMatchObject({ reason: 'invalid_calendar_date' })
  })

  it('parseImportDateCell은 수식 셀을 거부하고 xlsx 숫자 serial과 명시 문자열 포맷을 모두 처리한다', () => {
    const formulaDateCell = makeCell(46344, { hasFormula: true, formula: 'TODAY()' })
    const formulaRes = parseImportDateCell(formulaDateCell, {
      allowExcelSerial: true,
      date1904: false,
    })
    expect(formulaRes.ok).toBe(false)
    if (!formulaRes.ok) {
      expect(formulaRes.reason).toBe('formula_not_allowed')
    }

    const serialCell = makeCell(46344)
    expect(
      parseImportDateCell(serialCell, {
        allowExcelSerial: true,
        date1904: false,
      }),
    ).toEqual({ ok: true, date: '2026-11-18' })

    const yyyymmddNumberCell = makeCell(20261118)
    expect(
      parseImportDateCell(yyyymmddNumberCell, {
        allowExcelSerial: true,
        date1904: false,
      }),
    ).toEqual({ ok: true, date: '2026-11-18' })

    expect(isTransactionDateInRange('2026-11-18')).toBe(true)
    expect(isTransactionDateInRange('1999-12-31')).toBe(false)
    expect(isTransactionDateInRange('2101-01-01')).toBe(false)
  })
})

describe('parseSignedWonCell & resolveRowAmount (금액·부호·입출금 규칙)', () => {
  it.each([
    ['32000.00', 32000],
    ['32,000.0', 32000],
    ['₩32,000', 32000],
    ['￦32000', 32000],
    ['\\32,000', 32000],
    ['-₩32,000', -32000],
    ['₩ -32,000', -32000],
    ['−32,000', -32000],
    ['３２，０００원', 32000],
    ['32,000 KRW', 32000],
  ])('%s을 %i으로 읽는다', (text, value) => {
    expect(parseSignedWonCell(text)).toMatchObject({ ok: true, value })
  })

  it.each([
    ['32000.50', 'decimal_not_allowed'],
    // 점이 천 단위인지 소수점인지 알 수 없다.
    ['32.000', 'invalid_amount_format'],
    ['32.500', 'invalid_amount_format'],
    ['1,234.000원', 'invalid_amount_format'],
    ['32000①', 'invalid_amount_format'],
    ['-₩-32,000', 'invalid_amount_format'],
    ['(32,000)', 'invalid_amount_format'],
    ['₩', 'invalid_amount_format'],
    ['￥32,000', 'foreign_currency_not_allowed'],
    ['-', 'empty_amount'],
  ])('%s은 추측하지 않고 거부한다', (text, reason) => {
    expect(parseSignedWonCell(text)).toMatchObject({ ok: false, reason })
  })

  it('정수 원 문자열과 숫자를 파싱하고 소수·잘못된 콤마·외화·범위 초과를 거부한다', () => {
    expect(parseSignedWonCell('-1,000')).toEqual({ ok: true, value: -1000, explicitPlus: false })
    expect(parseSignedWonCell('+25,000원')).toEqual({ ok: true, value: 25000, explicitPlus: true })
    expect(parseSignedWonCell(15000)).toEqual({ ok: true, value: 15000, explicitPlus: false })
    expect(parseSignedWonCell('0')).toEqual({ ok: true, value: 0, explicitPlus: false })

    expect(parseSignedWonCell('1000.5').ok).toBe(false)
    expect(parseSignedWonCell(1000.5).ok).toBe(false)
    expect(parseSignedWonCell('1,000.01').ok).toBe(false)
    expect(parseSignedWonCell('12,34').ok).toBe(false)
    expect(parseSignedWonCell('$15').ok).toBe(false)
    expect(parseSignedWonCell('USD 100').ok).toBe(false)
    expect(parseSignedWonCell('1,000,000,000,000').ok).toBe(false)
  })

  it('signed 모드에서 사용자가 선택한 부호 규칙(expenseSign)으로 수입/지출과 양수 금액을 정규화한다', () => {
    const baseMapping: ImportMapping = {
      headerRow: 1,
      columns: { amount: 0 },
      amountMode: 'signed',
      expenseSign: 'negative',
      directionValues: {},
      accountNames: {},
    }

    expect(resolveRowAmount([makeCell('-1,000')], baseMapping)).toEqual({
      ok: true,
      type: 'expense',
      amount: 1000,
    })
    expect(resolveRowAmount([makeCell('2,500')], baseMapping)).toEqual({
      ok: true,
      type: 'income',
      amount: 2500,
    })
    expect(resolveRowAmount([makeCell('0')], baseMapping).ok).toBe(false)
    // 어느 부호가 지출인지 모르면 수입으로 넘기지 않는다
    expect(resolveRowAmount([makeCell('32,000')], { ...baseMapping, expenseSign: undefined })).toEqual({
      ok: false,
      fields: { amount: '쓴 돈인지 받은 돈인지 정하지 않았어요.' },
    })

    const positiveExpenseMapping: ImportMapping = {
      ...baseMapping,
      expenseSign: 'positive',
    }
    expect(resolveRowAmount([makeCell('1,000')], positiveExpenseMapping)).toEqual({
      ok: true,
      type: 'expense',
      amount: 1000,
    })
    expect(resolveRowAmount([makeCell('-1,000')], positiveExpenseMapping)).toEqual({
      ok: true,
      type: 'income',
      amount: 1000,
    })
  })

  it('direction 모드와 separate_columns 모드에서 부호 충돌·양쪽 양수·수식 셀을 거부한다', () => {
    const directionMapping: ImportMapping = {
      headerRow: 1,
      columns: { direction: 0, amount: 1 },
      amountMode: 'direction',
      expenseSign: 'negative',
      directionValues: { 출금: 'expense', 입금: 'income', 이체: 'transfer' },
      accountNames: {},
    }

    expect(resolveRowAmount([makeCell('출금'), makeCell('15,000')], directionMapping)).toEqual({
      ok: true,
      type: 'expense',
      amount: 15000,
    })
    // 입금인데 음수 금액이면 부호 충돌 거부
    expect(resolveRowAmount([makeCell('입금'), makeCell('-15,000')], directionMapping).ok).toBe(false)
    // 수식 셀이 금액 열에 있으면 캐시 값이 있어도 거부
    expect(
      resolveRowAmount(
        [makeCell('출금'), makeCell(15000, { hasFormula: true, formula: 'SUM(B1:B2)' })],
        directionMapping,
      ).ok,
    ).toBe(false)

    const separateMapping: ImportMapping = {
      ...directionMapping,
      columns: { income: 0, expense: 1 },
      amountMode: 'separate_columns',
    }
    expect(resolveRowAmount([makeCell(''), makeCell('12,000')], separateMapping)).toEqual({
      ok: true,
      type: 'expense',
      amount: 12000,
    })
    // 회계 서식의 '-'는 빈칸이다
    expect(resolveRowAmount([makeCell('-'), makeCell('12,000')], separateMapping)).toEqual({
      ok: true,
      type: 'expense',
      amount: 12000,
    })
    // 입금·출금 두 열 모두 양수면 거부
    expect(resolveRowAmount([makeCell('10,000'), makeCell('12,000')], separateMapping).ok).toBe(false)
    // 둘 다 0원/빈칸이면 거부
    expect(resolveRowAmount([makeCell('0'), makeCell('')], separateMapping).ok).toBe(false)
  })
})
