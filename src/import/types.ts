/** 금액은 정수 원, 날짜는 YYYY-MM-DD 문자열로만 다룬다. */
export type Won = number
export type ISODate = string
export type YearMonth = string
export type Id = string
export type TransactionType = 'income' | 'expense' | 'transfer'

/** 거래 한 건의 최대 금액 */
export const MAX_AMOUNT: Won = 999_999_999_999

export interface TransactionInput {
  type: TransactionType
  amount: Won
  occurredOn: ISODate
  accountId: Id
  toAccountId?: Id | null | undefined
  description?: string | undefined
  memo?: string | undefined
}

/** 가계부에 이미 적혀 있는 거래. 중복 판단의 비교 대상이다. */
export interface LedgerTransaction {
  id: Id
  type: TransactionType
  amount: Won
  occurredOn: ISODate
  accountId: Id
  toAccountId: Id | null
  description: string
  memo: string
  createdAt: string
  deletedAt: string | null
}

export type ImportField =
  | 'date'
  | 'amount'
  | 'direction'
  | 'income'
  | 'expense'
  | 'description'
  | 'memo'
  | 'account'

export interface ImportMapping {
  /** 제목 줄 번호(1부터). 이 줄 다음부터 거래로 읽는다. */
  headerRow: number
  /** 0부터 세는 열 번호. 제목이 같은 열이 둘 있어도 구분된다. */
  columns: Partial<Record<ImportField, number>>
  /** 12/25처럼 연도가 없는 날짜에 붙일 연도. 없으면 그런 줄은 오류가 된다. */
  baseYear?: number | undefined
  amountMode: 'signed' | 'direction' | 'separate_columns'
  /** 금액 한 열에서 지출에 붙는 부호. 모르면 비워 두고 사용자에게 묻는다. */
  expenseSign?: 'negative' | 'positive' | undefined
  directionValues: Record<string, TransactionType>
  accountNames: Record<string, Id>
}

export type MappedRow =
  | { status: 'invalid'; rowNumber: number; fields: Record<string, string> }
  | { status: 'ready'; rowNumber: number; transaction: TransactionInput }

/** 파일·압축·구조·셀·시간의 상한. 넘으면 읽지 않고 이유를 알린다. */
export const IMPORT_LIMITS = {
  /** 파일 최대 크기: 5MiB */
  MAX_FILE_BYTES: 5 * 1024 * 1024,
  /** ZIP 내부 최대 항목 수: 1,000개 */
  MAX_ZIP_ENTRIES: 1_000,
  /** 스트리밍 실제 총 해제량 상한: 25MiB */
  MAX_TOTAL_UNCOMPRESSED_BYTES: 25 * 1024 * 1024,
  /** 단일 XML 항목 해제 크기 상한: 10MiB */
  MAX_SINGLE_XML_BYTES: 10 * 1024 * 1024,
  /** 최대 시트 수: 20개 */
  MAX_SHEETS: 20,
  /** 통합문서 전체 셀 수 상한: 200,000개 */
  MAX_TOTAL_CELLS: 200_000,
  /** 선택 시트 최대 행 수: 10,000행 */
  MAX_SHEET_ROWS: 10_000,
  /** 선택 시트 최대 열 수: 50열 */
  MAX_SHEET_COLS: 50,
  /** 단일 셀 문자열 최대 길이: 2,000자 */
  MAX_CELL_CHARS: 2_000,
  /** 파싱 제한 시간: 10초 (초과 시 Worker terminate) */
  PARSE_TIMEOUT_MS: 10_000,
  /** 거래 내용 최대 길이: 100자 */
  MAX_DESCRIPTION_CHARS: 100,
  /** 거래 메모 최대 길이: 500자 */
  MAX_MEMO_CHARS: 500,
} as const

export type ImportFileKind = 'xlsx' | 'csv'

export type ImportErrorCode =
  | 'file_empty'
  | 'file_too_large'
  | 'unsupported_file_type'
  | 'encrypted_workbook'
  | 'zip_path_traversal'
  | 'zip_duplicate_entry'
  | 'zip_too_many_entries'
  | 'zip_uncompressed_limit_exceeded'
  | 'xml_entry_too_large'
  | 'macro_not_allowed'
  | 'external_links_not_allowed'
  | 'xml_dtd_not_allowed'
  | 'too_many_sheets'
  | 'too_many_cells'
  | 'sheet_not_found'
  | 'too_many_rows'
  | 'too_many_columns'
  | 'cell_too_long'
  | 'encoding_error'
  | 'csv_parse_error'
  | 'parse_timeout'
  | 'worker_error'

export interface ImportParseError {
  code: ImportErrorCode
  message: string
  /** 암호화 파일 등 사용자 조치 안내가 필요한 경우 추가 안내 문구 */
  guidance?: string | undefined
}

export interface ParsedImportCell {
  /** 표시/매핑용 텍스트 (수식은 실행하지 않으며, HTML 변환도 하지 않음) */
  text: string
  /** 엑셀 화면에 보이는 모양(14,800 · 2026-12-25). 화면에 보여 줄 때만 쓴다 */
  display?: string | undefined
  /** 파서가 읽은 원시 값 (수식 캐시 값이 있어도 hasFormula=true면 매핑 단계에서 거부) */
  rawValue: string | number | boolean | null
  /** 셀 값 종류 */
  valueType: 'string' | 'number' | 'boolean' | 'empty' | 'error'
  /** xlsx 셀에 수식(`f` 속성)이 존재하는지 여부 */
  hasFormula: boolean
  /** 수식 원문 (존재할 때만) */
  formula?: string | undefined
  /** 숫자 서식 문자열 (존재할 때만) */
  numFmt?: string | undefined
  /** CSV에서 `=`, `+`, `-`, `@`로 시작하는 문자열인지 여부 (순수 텍스트로 처리됨) */
  startsWithFormulaTrigger?: boolean | undefined
}

export interface ParsedImportRow {
  /** 원본 파일/시트의 1-based 행 번호 */
  rowNumber: number
  /** 열 인덱스(0-based) 순서의 셀 배열 */
  cells: ParsedImportCell[]
}

export interface ParsedImportSheet {
  name: string
  rowCount: number
  columnCount: number
  rows: ParsedImportRow[]
}

export interface ParsedImportWorkbook {
  fileKind: ImportFileKind
  sheetNames: string[]
  selectedSheetName: string
  /** xlsx 통합문서가 1904 날짜 체계를 사용하는지 여부 (CSV는 항상 false) */
  date1904: boolean
  /** CSV 디코딩에 실제 사용된 인코딩 */
  encodingUsed: 'utf-8' | 'euc-kr'
  /** UTF-8 디코딩 실패 후 EUC-KR 폴백이 일어났는지 여부 */
  encodingFallback: boolean
  /** 감지된 CSV 구분자 (xlsx는 undefined) */
  delimiter?: string | undefined
  /** 통합문서 전체 셀 수 */
  totalCells: number
  /** 선택된 시트 파싱 결과 */
  sheet: ParsedImportSheet
}

export type ImportParseResult =
  | { ok: true; data: ParsedImportWorkbook }
  | { ok: false; error: ImportParseError; terminated?: boolean | undefined }

export interface ParseImportOptions {
  /** 파일 이름 (확장자 힌트용, 실제 내용은 시그니처/구조로 검증) */
  fileName?: string | undefined
  /** 명시적 파일 종류 지정 (생략 시 파일명과 시그니처로 판별) */
  fileKind?: ImportFileKind | undefined
  /** 선택할 시트 이름 (생략 시 첫 번째 시트) */
  sheetName?: string | undefined
  /** CSV 인코딩 (기본: 'utf-8') */
  encoding?: 'utf-8' | 'euc-kr' | undefined
  /** UTF-8 디코딩 오류 감지 시 자동으로 EUC-KR로 재시도할지 여부 (기본: false) */
  fallbackToEucKr?: boolean | undefined
  /** CSV 구분자 지정 (생략 시 자동 감지) */
  delimiter?: ',' | '\t' | ';' | '|' | undefined
  /** 파싱 제한 시간(ms). 기본 및 최대 10,000ms */
  timeoutMs?: number | undefined
}

export interface ImportWorkerRequest {
  requestId: string
  bytes: Uint8Array
  options?: ParseImportOptions | undefined
}

export interface ImportWorkerResponse {
  requestId: string
  result: ImportParseResult
}

export const ENCRYPTED_WORKBOOK_GUIDANCE =
  'PC 엑셀에서 열어 암호 없이 다른 이름으로 저장한 뒤 넣어 주세요. 다 쓴 뒤에는 암호 없는 파일을 지우는 게 안전해요.'

export function makeImportError(
  code: ImportErrorCode,
  message: string,
  guidance?: string,
): ImportParseError {
  return guidance !== undefined ? { code, message, guidance } : { code, message }
}
