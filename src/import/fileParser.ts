import Papa from 'papaparse'
import * as XLSXNs from 'xlsx/dist/xlsx.mini.min.js'
import type { WorkBook, WorkSheet, CellObject } from 'xlsx'
import {
  IMPORT_LIMITS,
  makeImportError,
  type ImportFileKind,
  type ImportParseResult,
  type ParseImportOptions,
  type ParsedImportCell,
  type ParsedImportRow,
} from './types.ts'
import {
  classifyOle2File,
  inspectAndScanXlsxZip,
  isOle2CompoundFile,
  isZipSignature,
  looksLikeDisguisedHtmlOrXml,
} from './zipSecurity.ts'

const XLSX = ((XLSXNs as unknown as { default?: typeof XLSXNs }).default ??
  XLSXNs) as typeof XLSXNs

function getFileExtension(fileName: string | undefined): string | null {
  if (!fileName) return null
  const trimmed = fileName.trim()
  const dotIdx = trimmed.lastIndexOf('.')
  if (dotIdx <= 0 || dotIdx === trimmed.length - 1) return null
  return trimmed.slice(dotIdx + 1).toLowerCase()
}

function hasFormulaTriggerPrefix(text: string): boolean {
  return text.length > 0 && /^[=+\-@]/.test(text)
}

function decodeCsvText(
  bytes: Uint8Array,
  options: ParseImportOptions | undefined,
):
  | { ok: true; text: string; encodingUsed: 'utf-8' | 'euc-kr'; encodingFallback: boolean }
  | { ok: false; error: ReturnType<typeof makeImportError> } {
  // UTF-16 LE / BE BOM 거부
  if (
    bytes.byteLength >= 2 &&
    ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))
  ) {
    return {
      ok: false,
      error: makeImportError(
        'encoding_error',
        'UTF-16 인코딩 CSV는 지원하지 않아요. UTF-8 또는 EUC-KR로 저장해 주세요.',
      ),
    }
  }

  const requestedEncoding = options?.encoding ?? 'utf-8'

  if (requestedEncoding === 'euc-kr') {
    try {
      // UTF-8 BOM이 붙은 파일이면 BOM 이후 바이트 디코딩
      const hasUtf8Bom =
        bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      const targetBytes = hasUtf8Bom ? bytes.subarray(3) : bytes
      const text = new TextDecoder('euc-kr', { fatal: true }).decode(targetBytes)
      return { ok: true, text, encodingUsed: 'euc-kr', encodingFallback: false }
    } catch {
      return {
        ok: false,
        error: makeImportError(
          'encoding_error',
          'EUC-KR 인코딩으로 읽을 수 없는 문자가 포함되어 있어요.',
        ),
      }
    }
  }

  try {
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    const text = raw.startsWith('\uFEFF') ? raw.slice(1) : raw
    return { ok: true, text, encodingUsed: 'utf-8', encodingFallback: false }
  } catch {
    if (options?.fallbackToEucKr === true) {
      try {
        const text = new TextDecoder('euc-kr', { fatal: true }).decode(bytes)
        return { ok: true, text, encodingUsed: 'euc-kr', encodingFallback: true }
      } catch {
        // fall through
      }
    }
    return {
      ok: false,
      error: makeImportError(
        'encoding_error',
        'UTF-8 인코딩으로 읽을 수 없는 문자가 감지되었어요. 한국어 엑셀 CSV라면 EUC-KR 인코딩을 선택해 주세요.',
      ),
    }
  }
}

interface SheetBounds {
  maxRow: number
  maxCol: number
  actualCellCount: number
  boundingCellCount: number
}

function inspectSheetBoundsAndCells(
  sheet: WorkSheet,
  checkDeadline: () => void,
): { ok: true; bounds: SheetBounds } | { ok: false; error: ReturnType<typeof makeImportError> } {
  let maxRow = -1
  let maxCol = -1
  let minRow = 0
  let minCol = 0
  let actualCellCount = 0

  const ref = sheet['!ref']
  if (typeof ref === 'string' && ref.length > 0) {
    const range = XLSX.utils.decode_range(ref)
    if (range.e.r >= range.s.r && range.e.c >= range.s.c) {
      minRow = range.s.r
      minCol = range.s.c
      maxRow = range.e.r
      maxCol = range.e.c
    }
  }

  const keys = Object.keys(sheet)
  for (let i = 0; i < keys.length; i++) {
    if ((i & 255) === 0) checkDeadline()
    const key = keys[i]!
    if (key.startsWith('!')) continue

    actualCellCount++
    const coord = XLSX.utils.decode_cell(key)
    if (coord.r > maxRow) maxRow = coord.r
    if (coord.c > maxCol) maxCol = coord.c

    const cell = sheet[key] as CellObject | undefined
    if (!cell) continue

    const rawStr = cell.v === undefined || cell.v === null ? '' : String(cell.v)
    const fmtStr = typeof cell.w === 'string' ? cell.w : ''
    const formulaStr = typeof cell.f === 'string' ? cell.f : ''

    if (
      rawStr.length > IMPORT_LIMITS.MAX_CELL_CHARS ||
      fmtStr.length > IMPORT_LIMITS.MAX_CELL_CHARS ||
      formulaStr.length > IMPORT_LIMITS.MAX_CELL_CHARS
    ) {
      return {
        ok: false,
        error: makeImportError(
          'cell_too_long',
          `셀 문자열 길이가 ${IMPORT_LIMITS.MAX_CELL_CHARS.toLocaleString('en-US')}자 상한을 초과했어요.`,
        ),
      }
    }
  }

  const boundingCellCount =
    maxRow >= minRow && maxCol >= minCol ? (maxRow - minRow + 1) * (maxCol - minCol + 1) : 0

  return {
    ok: true,
    bounds: {
      maxRow,
      maxCol,
      actualCellCount,
      boundingCellCount,
    },
  }
}

function toParsedXlsxCell(cell: CellObject | undefined): ParsedImportCell {
  if (!cell) {
    return {
      text: '',
      rawValue: null,
      valueType: 'empty',
      hasFormula: false,
    }
  }

  const hasFormula = typeof cell.f === 'string' && cell.f.trim().length > 0
  const formula = hasFormula ? cell.f : undefined
  const numFmt = typeof cell.z === 'string' ? cell.z : undefined

  if (cell.t === 'z' || (cell.v === undefined && !hasFormula)) {
    return {
      text: '',
      rawValue: null,
      valueType: 'empty',
      hasFormula,
      ...(formula !== undefined ? { formula } : {}),
      ...(numFmt !== undefined ? { numFmt } : {}),
    }
  }

  if (cell.t === 'n' && typeof cell.v === 'number') {
    return {
      text: String(cell.v),
      ...(typeof cell.w === 'string' ? { display: cell.w } : {}),
      rawValue: cell.v,
      valueType: 'number',
      hasFormula,
      ...(formula !== undefined ? { formula } : {}),
      ...(numFmt !== undefined ? { numFmt } : {}),
    }
  }

  if (cell.t === 'b' && typeof cell.v === 'boolean') {
    return {
      text: cell.v ? 'TRUE' : 'FALSE',
      rawValue: cell.v,
      valueType: 'boolean',
      hasFormula,
      ...(formula !== undefined ? { formula } : {}),
      ...(numFmt !== undefined ? { numFmt } : {}),
    }
  }

  if (cell.t === 'e') {
    const errText = typeof cell.w === 'string' ? cell.w : String(cell.v ?? '')
    return {
      text: errText,
      rawValue: errText,
      valueType: 'error',
      hasFormula,
      ...(formula !== undefined ? { formula } : {}),
      ...(numFmt !== undefined ? { numFmt } : {}),
    }
  }

  const strVal = cell.v === undefined || cell.v === null ? '' : String(cell.v)
  return {
    text: strVal,
    rawValue: strVal,
    valueType: strVal.length === 0 && !hasFormula ? 'empty' : 'string',
    hasFormula,
    ...(formula !== undefined ? { formula } : {}),
    ...(numFmt !== undefined ? { numFmt } : {}),
  }
}

function parseXlsxBytes(
  bytes: Uint8Array,
  options: ParseImportOptions | undefined,
  checkDeadline: () => void,
): ImportParseResult {
  const zipScan = inspectAndScanXlsxZip(bytes, checkDeadline)
  if (!zipScan.ok) {
    return zipScan
  }

  let workbook: WorkBook
  try {
    workbook = XLSX.read(bytes, {
      type: 'array',
      cellFormula: true,
      cellNF: true,
      cellDates: false,
      cellHTML: false,
    })
  } catch (error: unknown) {
    if (error instanceof Error && error.message === 'parse_timeout') {
      return {
        ok: false,
        error: makeImportError(
          'parse_timeout',
          '파일 분석 시간이 10초 제한을 초과해 중단되었어요.',
        ),
      }
    }
    return {
      ok: false,
      error: makeImportError(
        'unsupported_file_type',
        '엑셀(.xlsx) 파일을 읽을 수 없어요. 파일이 손상되었거나 지원하지 않는 형식이에요.',
      ),
    }
  }

  checkDeadline()

  const sheetNames = workbook.SheetNames
  if (!Array.isArray(sheetNames) || sheetNames.length === 0) {
    return {
      ok: false,
      error: makeImportError('unsupported_file_type', '엑셀 통합문서에 시트가 없어요.'),
    }
  }

  if (sheetNames.length > IMPORT_LIMITS.MAX_SHEETS) {
    return {
      ok: false,
      error: makeImportError(
        'too_many_sheets',
        `시트 수가 ${IMPORT_LIMITS.MAX_SHEETS}개 상한을 초과했어요.`,
      ),
    }
  }

  const selectedSheetName = options?.sheetName ?? sheetNames[0]!
  if (!sheetNames.includes(selectedSheetName)) {
    return {
      ok: false,
      error: makeImportError('sheet_not_found', `선택한 시트(${selectedSheetName})를 찾을 수 없어요.`),
    }
  }

  let totalActualCells = 0
  let totalBoundingCells = 0
  let selectedBounds: SheetBounds | null = null

  for (const name of sheetNames) {
    checkDeadline()
    const ws = workbook.Sheets[name]
    if (!ws) continue

    const inspected = inspectSheetBoundsAndCells(ws, checkDeadline)
    if (!inspected.ok) {
      return inspected
    }

    totalActualCells += inspected.bounds.actualCellCount
    totalBoundingCells += inspected.bounds.boundingCellCount

    if (
      totalActualCells > IMPORT_LIMITS.MAX_TOTAL_CELLS ||
      totalBoundingCells > IMPORT_LIMITS.MAX_TOTAL_CELLS
    ) {
      return {
        ok: false,
        error: makeImportError(
          'too_many_cells',
          `전체 셀 수가 ${IMPORT_LIMITS.MAX_TOTAL_CELLS.toLocaleString('en-US')}개 상한을 초과했어요.`,
        ),
      }
    }

    if (name === selectedSheetName) {
      selectedBounds = inspected.bounds
    }
  }

  const targetSheet = workbook.Sheets[selectedSheetName]
  if (!targetSheet || !selectedBounds) {
    return {
      ok: false,
      error: makeImportError('sheet_not_found', `선택한 시트(${selectedSheetName})를 찾을 수 없어요.`),
    }
  }

  const maxRowCount = selectedBounds.maxRow + 1
  const maxColCount = selectedBounds.maxCol + 1

  if (maxRowCount > IMPORT_LIMITS.MAX_SHEET_ROWS) {
    return {
      ok: false,
      error: makeImportError(
        'too_many_rows',
        `선택한 시트의 행 수가 ${IMPORT_LIMITS.MAX_SHEET_ROWS.toLocaleString('en-US')}행 상한을 초과했어요.`,
      ),
    }
  }

  if (maxColCount > IMPORT_LIMITS.MAX_SHEET_COLS) {
    return {
      ok: false,
      error: makeImportError(
        'too_many_columns',
        `선택한 시트의 열 수가 ${IMPORT_LIMITS.MAX_SHEET_COLS}열 상한을 초과했어요.`,
      ),
    }
  }

  const rows: ParsedImportRow[] = []
  const colCount = Math.max(0, maxColCount)

  for (let r = 0; r < maxRowCount; r++) {
    if ((r & 63) === 0) checkDeadline()
    const cells: ParsedImportCell[] = new Array<ParsedImportCell>(colCount)
    let hasNonEmptyOrFormula = false

    for (let c = 0; c < colCount; c++) {
      const addr = XLSX.utils.encode_cell({ r, c })
      const rawCell = targetSheet[addr] as CellObject | undefined
      const parsedCell = toParsedXlsxCell(rawCell)
      if (parsedCell.valueType !== 'empty' || parsedCell.hasFormula) {
        hasNonEmptyOrFormula = true
      }
      cells[c] = parsedCell
    }

    if (hasNonEmptyOrFormula) {
      rows.push({
        rowNumber: r + 1,
        cells,
      })
    }
  }

  const wbDate1904 =
    zipScan.summary.date1904FromXml ||
    String(workbook.Workbook?.WBProps?.date1904 ?? '').toLowerCase() === 'true' ||
    String(workbook.Workbook?.WBProps?.date1904 ?? '') === '1'

  return {
    ok: true,
    data: {
      fileKind: 'xlsx',
      sheetNames: [...sheetNames],
      selectedSheetName,
      date1904: wbDate1904,
      encodingUsed: 'utf-8',
      encodingFallback: false,
      totalCells: Math.max(totalActualCells, zipScan.summary.xmlCellTagCount),
      sheet: {
        name: selectedSheetName,
        rowCount: rows.length,
        columnCount: colCount,
        rows,
      },
    },
  }
}

function parseCsvBytes(
  bytes: Uint8Array,
  options: ParseImportOptions | undefined,
  checkDeadline: () => void,
): ImportParseResult {
  if (isZipSignature(bytes) || isOle2CompoundFile(bytes)) {
    return {
      ok: false,
      error: makeImportError(
        'unsupported_file_type',
        'CSV 확장자이지만 실제로는 바이너리/압축 파일이에요.',
      ),
    }
  }

  const decoded = decodeCsvText(bytes, options)
  if (!decoded.ok) {
    return decoded
  }

  checkDeadline()

  if (decoded.text.includes('\0') || looksLikeDisguisedHtmlOrXml(decoded.text)) {
    return {
      ok: false,
      error: makeImportError(
        'unsupported_file_type',
        '유효한 CSV 텍스트 파일이 아니에요(HTML 또는 바이너리 위장 파일).',
      ),
    }
  }

  // 빈 줄이 많으면 구분자를 잘못 고를 수 있어, 구분자는 빈 줄을 뺀 앞부분으로 먼저 정한다.
  const delimiter =
    options?.delimiter ??
    Papa.parse<string[]>(decoded.text, { preview: 10, skipEmptyLines: 'greedy' }).meta.delimiter

  // 본문은 빈 줄을 남긴 채 읽는다. 여기서 빈 줄을 빼면 화면의 행 번호가 파일과 어긋난다.
  const parsedCsv = Papa.parse<string[]>(decoded.text, {
    header: false,
    skipEmptyLines: false,
    dynamicTyping: false,
    delimiter,
  })

  checkDeadline()

  const fatalError = parsedCsv.errors.find(
    (err) => err.type === 'Quotes' || err.code === 'UndetectableDelimiter',
  )
  if (fatalError && fatalError.type === 'Quotes') {
    return {
      ok: false,
      error: makeImportError(
        'csv_parse_error',
        `CSV 따옴표 구문 오류가 있어요 (행 ${(fatalError.row ?? 0) + 1}).`,
      ),
    }
  }

  const rawRows = parsedCsv.data
  const isBlank = (values: readonly string[]) => values.every((value) => value.trim() === '')
  if (rawRows.filter((values) => !isBlank(values)).length > IMPORT_LIMITS.MAX_SHEET_ROWS) {
    return {
      ok: false,
      error: makeImportError(
        'too_many_rows',
        `CSV 행 수가 ${IMPORT_LIMITS.MAX_SHEET_ROWS.toLocaleString('en-US')}행 상한을 초과했어요.`,
      ),
    }
  }

  let maxCols = 0
  let totalCells = 0
  const rows: ParsedImportRow[] = []

  for (let r = 0; r < rawRows.length; r++) {
    if ((r & 63) === 0) checkDeadline()
    const rowValues = rawRows[r] ?? []
    if (isBlank(rowValues)) continue
    if (rowValues.length > IMPORT_LIMITS.MAX_SHEET_COLS) {
      return {
        ok: false,
        error: makeImportError(
          'too_many_columns',
          `CSV 열 수가 ${IMPORT_LIMITS.MAX_SHEET_COLS}열 상한을 초과했어요.`,
        ),
      }
    }

    if (rowValues.length > maxCols) {
      maxCols = rowValues.length
    }

    totalCells += rowValues.length
    if (totalCells > IMPORT_LIMITS.MAX_TOTAL_CELLS) {
      return {
        ok: false,
        error: makeImportError(
          'too_many_cells',
          `전체 셀 수가 ${IMPORT_LIMITS.MAX_TOTAL_CELLS.toLocaleString('en-US')}개 상한을 초과했어요.`,
        ),
      }
    }

    const cells: ParsedImportCell[] = new Array<ParsedImportCell>(rowValues.length)
    for (let c = 0; c < rowValues.length; c++) {
      const textVal = rowValues[c] ?? ''
      if (textVal.length > IMPORT_LIMITS.MAX_CELL_CHARS) {
        return {
          ok: false,
          error: makeImportError(
            'cell_too_long',
            `셀 문자열 길이가 ${IMPORT_LIMITS.MAX_CELL_CHARS.toLocaleString('en-US')}자 상한을 초과했어요.`,
          ),
        }
      }

      const formulaTrigger = hasFormulaTriggerPrefix(textVal)
      cells[c] = {
        text: textVal,
        rawValue: textVal.length === 0 ? null : textVal,
        valueType: textVal.length === 0 ? 'empty' : 'string',
        hasFormula: false,
        ...(formulaTrigger ? { startsWithFormulaTrigger: true } : {}),
      }
    }

    rows.push({
      rowNumber: r + 1,
      cells,
    })
  }

  return {
    ok: true,
    data: {
      fileKind: 'csv',
      sheetNames: ['CSV'],
      selectedSheetName: 'CSV',
      date1904: false,
      encodingUsed: decoded.encodingUsed,
      encodingFallback: decoded.encodingFallback,
      delimiter: parsedCsv.meta.delimiter,
      totalCells,
      sheet: {
        name: 'CSV',
        rowCount: rows.length,
        columnCount: maxCols,
        rows,
      },
    },
  }
}

/**
 * 바이트 배열(.xlsx 또는 .csv)을 보안 경계 안에서 파싱한다.
 */
export function parseImportFile(
  input: Uint8Array | ArrayBuffer,
  options?: ParseImportOptions,
): ImportParseResult {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)

  if (bytes.byteLength === 0) {
    return {
      ok: false,
      error: makeImportError('file_empty', '빈 파일은 가져올 수 없어요.'),
    }
  }

  if (bytes.byteLength > IMPORT_LIMITS.MAX_FILE_BYTES) {
    return {
      ok: false,
      error: makeImportError(
        'file_too_large',
        '파일이 5MB보다 커서 읽을 수 없어요.',
      ),
    }
  }

  // OLE2 Compound File Binary(암호화된 xlsx 또는 구형 .xls)는 확장자와 무관하게 먼저 판별
  if (isOle2CompoundFile(bytes)) {
    return {
      ok: false,
      error: classifyOle2File(bytes),
    }
  }

  const ext = getFileExtension(options?.fileName)
  if (ext !== null && ext !== 'xlsx' && ext !== 'csv') {
    return {
      ok: false,
      error: makeImportError(
        'unsupported_file_type',
        `지원하지 않는 파일 확장자(.${ext})예요. .xlsx 또는 .csv 파일만 가져올 수 있어요.`,
      ),
    }
  }

  const timeoutMs = Math.min(
    options?.timeoutMs ?? IMPORT_LIMITS.PARSE_TIMEOUT_MS,
    IMPORT_LIMITS.PARSE_TIMEOUT_MS,
  )
  const startMs = performance.now()
  const checkDeadline = (): void => {
    if (performance.now() - startMs > timeoutMs) {
      throw new Error('parse_timeout')
    }
  }

  const targetKind: ImportFileKind =
    options?.fileKind ?? (ext === 'xlsx' ? 'xlsx' : ext === 'csv' ? 'csv' : isZipSignature(bytes) ? 'xlsx' : 'csv')

  try {
    if (targetKind === 'xlsx') {
      return parseXlsxBytes(bytes, options, checkDeadline)
    }
    return parseCsvBytes(bytes, options, checkDeadline)
  } catch (error: unknown) {
    if (error instanceof Error && error.message === 'parse_timeout') {
      return {
        ok: false,
        error: makeImportError(
          'parse_timeout',
          '파일 분석 시간이 10초 제한을 초과해 중단되었어요.',
        ),
      }
    }
    return {
      ok: false,
      error: makeImportError('worker_error', '파일을 분석하는 중 오류가 발생했어요.'),
    }
  }
}
