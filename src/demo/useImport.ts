import { useEffect, useMemo, useRef, useState } from 'react'
import {
  IMPORT_LIMITS,
  budgetStatus,
  findUnusedDirection,
  makeImportError,
  mapSheetRows,
  registerRows,
  reviewRows,
  runImportWorkerJob,
  type ImportParseError,
  type LedgerTransaction,
  type ParsedImportWorkbook,
  type ReviewRow,
} from '../import/index.ts'
import { applyChange, guessMapping, openQuestions, type Mapping } from './mapping.ts'
import {
  MONTHLY_BUDGET,
  SAMPLE_FILE_NAME,
  SAMPLE_LEDGER,
  SAMPLE_MONTH,
  sampleBytes,
} from './sample.ts'

export type Step = 'file' | 'mapping' | 'review' | 'result'
export type Encoding = 'utf-8' | 'euc-kr'

interface OpenedFile {
  name: string
  bytes: Uint8Array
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
    if (questions[0]) setMappingError(questions[0])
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

  const isMapping = step === 'mapping' && workbook && mapping
  const unusedDirection = isMapping ? findUnusedDirection(workbook.sheet, mapping) : undefined
  /** 미리보기로 가기 전에 답해야 하는 것. 화면에 표시한 물음의 수와 같다. */
  const questions = isMapping ? openQuestions(workbook.sheet, mapping, unusedDirection) : []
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
    questions, unusedDirection,
    budget, planned, previousRemaining, ledgerChanged: ledger !== SAMPLE_LEDGER,
    setStep, runSample, openFile, reopen, changeHeaderRow, changeMapping, checkRows, toggleRow,
    register, checkSameFileAgain, startOver, clearFile,
  }
}

export type ImportState = ReturnType<typeof useImport>
