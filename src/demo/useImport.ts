import { useEffect, useMemo, useRef, useState } from 'react'
import {
  IMPORT_LIMITS,
  budgetStatus,
  distinctValues,
  findFirstAmount,
  guessAccountNames,
  guessColumns,
  guessDirectionValues,
  guessExpenseSign,
  makeImportError,
  mapSheetRows,
  registerRows,
  reviewRows,
  runImportWorkerJob,
  unclearDirections,
  yearlessDates,
  type ImportMapping,
  type ImportParseError,
  type LedgerTransaction,
  type ParsedImportSheet,
  type ParsedImportWorkbook,
  type ReviewRow,
} from '../import/index.ts'
import {
  ACCOUNTS,
  MONTHLY_BUDGET,
  SAMPLE_FILE_NAME,
  SAMPLE_LEDGER,
  SAMPLE_MONTH,
  sampleBytes,
} from './sample.ts'

export type Step = 'file' | 'mapping' | 'review' | 'result'
/** 이체를 받는 계좌는 사용자가 고르기 전까지 빈 글자다. */
export type Mapping = ImportMapping & {
  accountId: string
  toAccountId: string
  /** 해를 넘긴 것처럼 보이는 파일에서 모두 같은 해인지. 답하기 전에는 undefined. */
  sameYear?: boolean | undefined
}
export type Encoding = 'utf-8' | 'euc-kr'

interface OpenedFile {
  name: string
  bytes: Uint8Array
}

function guessMapping({ sheet }: ParsedImportWorkbook, headerRow?: number): Mapping {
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

/** 사용자가 고친 값에 맞춰, 그 값에 기대던 추측을 다시 한다. */
function applyChange(sheet: ParsedImportSheet, current: Mapping, change: Partial<Mapping>): Mapping {
  const next = { ...current, ...change }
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
  distinctValues(sheet, mapping.headerRow, mapping.columns.direction).some(
    (value) => mapping.directionValues[value] === 'transfer',
  )

export const isYear = (year: number | undefined) =>
  year !== undefined && Number.isInteger(year) && year >= 2000 && year <= 2100

/** 추측으로 넘기면 잘못 등록될 수 있는 것을 먼저 묻는다. 모두 정해졌으면 null. */
function openQuestion(sheet: ParsedImportSheet, mapping: Mapping): string | null {
  const { columns, amountMode, headerRow, baseYear } = mapping
  if (columns.date === undefined) return '날짜 열을 선택해 주세요.'
  if (columns.description === undefined) return '내용 열을 선택해 주세요.'
  if (amountMode === 'separate_columns') {
    if (columns.income === undefined && columns.expense === undefined)
      return '입금 열 또는 출금 열을 선택해 주세요.'
  } else if (columns.amount === undefined) return '금액 열을 선택해 주세요.'
  if (amountMode === 'direction' && columns.direction === undefined)
    return '입출금 구분 열을 선택해 주세요.'
  const yearless = yearlessDates(sheet, headerRow, columns.date)
  if (yearless.crossesYear && mapping.sameYear === undefined)
    return '날짜에 연도가 없는데 해를 넘긴 것 같아요. 모두 같은 해인지 골라 주세요.'
  if (yearless.crossesYear && !mapping.sameYear)
    return '해가 바뀌는 파일은 연도가 있어야 해요. 엑셀에서 날짜를 2026-12-05처럼 고쳐 주세요.'
  if (yearless.found && !isYear(baseYear))
    return '날짜에 연도가 없어요. 몇 년도 거래인지 적어 주세요.'
  if (amountMode === 'signed' && !mapping.expenseSign)
    return findFirstAmount(sheet, headerRow, columns.amount)
      ? '금액이 쓴 돈인지 받은 돈인지 골라 주세요.'
      : '금액 열에서 금액을 읽지 못했어요. 다른 열을 골라 주세요.'
  const [unclear] = amountMode === 'direction' ? unclearDirections(sheet, mapping) : []
  if (unclear) return `구분에 적힌 "${unclear}"의 뜻을 골라 주세요.`
  if (hasTransfer(sheet, mapping) && !mapping.toAccountId)
    return '이체한 돈을 받은 계좌를 골라 주세요.'
  return null
}

/** 예산에는 지금 고른 지출이 있는 가장 최근 달을 보여 준다. 고른 지출이 없으면 파일의 가장 최근 달. */
function budgetMonth(rows: readonly ReviewRow[]): string {
  const months = (status: ReviewRow['status']) =>
    rows
      .flatMap((row) =>
        row.status === status && row.status !== 'invalid' && row.transaction.type === 'expense'
          ? [row.transaction.occurredOn.slice(0, 7)]
          : [],
      )
      .sort()
  return months('ready').at(-1) ?? months('excluded').at(-1) ?? SAMPLE_MONTH
}

export function useImport() {
  const [ledger, setLedger] = useState<LedgerTransaction[]>(SAMPLE_LEDGER)
  const [step, setStep] = useState<Step>('file')
  const [file, setFile] = useState<OpenedFile | null>(null)
  const [workbook, setWorkbook] = useState<ParsedImportWorkbook | null>(null)
  const [mapping, setMapping] = useState<Mapping | null>(null)
  const [rows, setRows] = useState<ReviewRow[]>([])
  const [saved, setSaved] = useState<ReadonlySet<number>>(new Set())
  const [month, setMonth] = useState(SAMPLE_MONTH)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ImportParseError | null>(null)
  const [mappingError, setMappingError] = useState('')
  const [previousRemaining, setPreviousRemaining] = useState<number | null>(null)
  const parsing = useRef<AbortController | null>(null)

  useEffect(() => () => parsing.current?.abort(), [])

  async function parse(
    opened: OpenedFile,
    options: { sheetName?: string; encoding?: Encoding; fallbackToEucKr?: boolean } = {},
  ): Promise<ParsedImportWorkbook | null> {
    parsing.current?.abort()
    const controller = new AbortController()
    parsing.current = controller
    setBusy(true)
    setError(null)
    const result = await runImportWorkerJob(opened.bytes, {
      fileName: opened.name,
      signal: controller.signal,
      ...options,
    })
    if (controller.signal.aborted) return null
    setBusy(false)
    if (!result.ok) {
      setWorkbook(null)
      setMapping(null)
      setError(result.error)
      return null
    }
    setWorkbook(result.data)
    return result.data
  }

  async function review(book: ParsedImportWorkbook, chosen: Mapping) {
    const mapped = mapSheetRows(book.sheet, chosen, {
      defaultAccountId: chosen.columns.account === undefined ? chosen.accountId : undefined,
      defaultToAccountId: chosen.toAccountId || undefined,
      date1904: book.date1904,
      allowExcelSerial: book.fileKind === 'xlsx',
    })
    if (mapped.length === 0) {
      setMappingError('선택한 제목 줄 아래에 가져올 줄이 없어요.')
      return
    }
    setBusy(true)
    const reviewed = await reviewRows(mapped, ledger)
    setBusy(false)
    setMappingError('')
    setRows(reviewed)
    setSaved(new Set())
    setPreviousRemaining(null)
    setMonth(budgetMonth(reviewed))
    setStep('review')
  }

  /** 가계부에 등록한 거래는 그대로 두고 파일만 비운다. */
  function clearFile() {
    parsing.current?.abort()
    setBusy(false)
    setFile(null)
    setWorkbook(null)
    setMapping(null)
    setRows([])
    setSaved(new Set())
    setPreviousRemaining(null)
    setError(null)
    setMappingError('')
    setMonth(SAMPLE_MONTH)
    setStep('file')
  }

  /** 예시 파일은 열 맞추기까지 자동으로 끝내고 바로 결과를 보여 준다. */
  async function runSample() {
    const opened = { name: SAMPLE_FILE_NAME, bytes: sampleBytes() }
    setFile(opened)
    const book = await parse(opened)
    if (!book) return
    const guessed = guessMapping(book)
    setMapping(guessed)
    await review(book, guessed)
  }

  async function openFile(selected: File) {
    clearFile()
    // 큰 파일은 메모리에 올리기 전에 거절한다.
    if (selected.size > IMPORT_LIMITS.MAX_FILE_BYTES) {
      setFile({ name: selected.name, bytes: new Uint8Array() })
      setError(makeImportError('file_too_large', '파일이 5MB보다 커서 읽을 수 없어요.'))
      return
    }
    let bytes: Uint8Array
    try {
      bytes = new Uint8Array(await selected.arrayBuffer())
    } catch {
      setError(makeImportError('worker_error', '파일을 읽을 수 없어요. 다시 선택해 주세요.'))
      return
    }
    const opened = { name: selected.name, bytes }
    setFile(opened)
    const book = await parse(opened, { fallbackToEucKr: true })
    if (book) setMapping(guessMapping(book))
  }

  async function reopen(options: { sheetName?: string; encoding?: Encoding }) {
    if (!file) return
    const book = await parse(file, options)
    if (book) setMapping(guessMapping(book))
  }

  function changeHeaderRow(headerRow: number) {
    if (workbook) setMapping(guessMapping(workbook, headerRow))
  }

  function changeMapping(change: Partial<Mapping>) {
    setMappingError('')
    if (workbook) setMapping((current) => current && applyChange(workbook.sheet, current, change))
  }

  async function checkRows() {
    if (!workbook || !mapping) return
    const question = openQuestion(workbook.sheet, mapping)
    if (question) setMappingError(question)
    else await review(workbook, mapping)
  }

  function toggleRow(rowNumber: number, include: boolean) {
    setRows((current) =>
      current.map((row) =>
        row.rowNumber === rowNumber && row.status !== 'invalid'
          ? { ...row, status: include ? 'ready' : 'excluded' }
          : row,
      ),
    )
  }

  function register() {
    const result = registerRows(ledger, rows)
    setPreviousRemaining(budgetStatus(ledger, month, MONTHLY_BUDGET).remaining)
    setLedger(result.ledger)
    setSaved(new Set(result.saved))
    setStep('result')
  }

  async function checkSameFileAgain() {
    if (workbook && mapping) await review(workbook, mapping)
  }

  function startOver() {
    clearFile()
    setLedger(SAMPLE_LEDGER)
  }

  const budget = useMemo(() => budgetStatus(ledger, month, MONTHLY_BUDGET), [ledger, month])
  /** 지금 고른 줄을 등록하면 남을 예산. 실제 등록과 같은 함수로 계산한다. */
  const planned = useMemo(
    () =>
      step === 'review'
        ? budgetStatus(registerRows(ledger, rows).ledger, month, MONTHLY_BUDGET)
        : null,
    [step, ledger, rows, month],
  )

  return {
    ledger, step, file, workbook, mapping, rows, saved, month, busy, error, mappingError,
    budget, planned, previousRemaining, ledgerChanged: ledger !== SAMPLE_LEDGER,
    setStep, runSample, openFile, reopen, changeHeaderRow, changeMapping, checkRows, toggleRow,
    register, checkSameFileAgain, startOver, clearFile,
  }
}

export type ImportState = ReturnType<typeof useImport>
