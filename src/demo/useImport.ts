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

/** 사용자가 직접 바꾼 체크. 행 번호마다 등록에 넣을지 적는다. */
type Picks = ReadonlyMap<number, boolean>
const NO_PICKS: Picks = new Map()

/** 오류가 난 줄은 고를 수 없으므로 그대로 둔다. */
const applyPicks = (rows: readonly ReviewRow[], picks: Picks): ReviewRow[] =>
  rows.map((row) => {
    const include = picks.get(row.rowNumber)
    if (row.status === 'invalid' || include === undefined) return row
    return { ...row, status: include ? 'ready' : 'excluded' }
  })

export function useImport() {
  const [ledger, setLedger] = useState<LedgerTransaction[]>(SAMPLE_LEDGER)
  const [step, setStep] = useState<Step>('file')
  const [file, setFile] = useState<OpenedFile | null>(null)
  const [workbook, setWorkbook] = useState<ParsedImportWorkbook | null>(null)
  const [mapping, setMapping] = useState<Mapping | null>(null)
  /** 직접 바꾼 체크를 넣기 전의 확인 결과 */
  const [reviewed, setReviewed] = useState<ReviewRow[]>([])
  const [picks, setPicks] = useState<Picks>(NO_PICKS)
  const rows = useMemo(() => applyPicks(reviewed, picks), [reviewed, picks])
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
    // 파일, 시트, 글자 형식이 바뀌면 같은 행 번호가 다른 거래일 수 있다.
    setPicks(NO_PICKS)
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

  async function review(book: ParsedImportWorkbook, chosen: Mapping, kept: Picks) {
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
    const result = await reviewRows(mapped, ledger)
    setBusy(false)
    setMappingError('')
    setReviewed(result)
    setPicks(kept)
    setSaved(new Set())
    setPreviousRemaining(null)
    setMonth(budgetMonth(applyPicks(result, kept)))
    setStep('review')
  }

  /** 가계부에 등록한 거래는 그대로 두고 파일만 비운다. */
  function clearFile() {
    parsing.current?.abort()
    setBusy(false)
    setFile(null)
    setWorkbook(null)
    setMapping(null)
    setReviewed([])
    setPicks(NO_PICKS)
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
    await review(book, guessed, NO_PICKS)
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
    else await review(workbook, mapping, picks)
  }

  function toggleRow(rowNumber: number, include: boolean) {
    const row = reviewed.find((item) => item.rowNumber === rowNumber)
    if (!row || row.status === 'invalid') return
    setPicks((current) => {
      const next = new Map(current)
      // 처음 상태로 되돌린 줄은 바꾸지 않은 것과 같다. 열을 고쳐 중복이 되면 다시 빠져야 한다.
      if (include === (row.status === 'ready')) next.delete(rowNumber)
      else next.set(rowNumber, include)
      return next
    })
  }

  function register() {
    const result = registerRows(ledger, rows)
    setPreviousRemaining(budgetStatus(ledger, month, MONTHLY_BUDGET).remaining)
    setLedger(result.ledger)
    setSaved(new Set(result.saved))
    setStep('result')
  }

  async function checkSameFileAgain() {
    if (workbook && mapping) await review(workbook, mapping, NO_PICKS)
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
