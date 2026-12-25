import { readAmount } from './columns.ts'
import { parseImportDateCell, resolveRowAmount } from './dateAmount.ts'
import {
  IMPORT_LIMITS,
  type Id,
  type ImportField,
  type ImportMapping,
  type MappedRow,
  type ParsedImportRow,
  type ParsedImportSheet,
  type TransactionInput,
} from './types.ts'

export interface MapSheetRowsOptions {
  /** 계좌 열을 매핑하지 않았을 때 사용할 기본 계좌 ID */
  defaultAccountId?: Id | undefined
  /** 이체(transfer)일 때 기본 입금 계좌 ID */
  defaultToAccountId?: Id | undefined
  /** xlsx 통합문서의 1904 날짜 체계 여부 */
  date1904?: boolean | undefined
  /** 숫자 셀을 엑셀 serial 날짜로 허용할지 여부 (기본: true) */
  allowExcelSerial?: boolean | undefined
}

const MAPPED_FIELDS: readonly ImportField[] = [
  'date',
  'amount',
  'direction',
  'income',
  'expense',
  'description',
  'memo',
  'account',
]

/**
 * 구분이 지출인데 다른 지출 줄과 부호가 반대인 줄을 찾는다. 환불일 수 있어 지출로 세지 않는다.
 * 부호를 붙이지 않은 파일에는 해당하지 않는다.
 */
function oddExpenseSign(sheet: ParsedImportSheet, mapping: ImportMapping) {
  const { headerRow, columns, amountMode, directionValues } = mapping
  const signOf = (row: ParsedImportRow) => Math.sign(readAmount(row.cells[columns.amount ?? -1]))
  const isExpense = (row: ParsedImportRow) =>
    amountMode === 'direction' &&
    row.rowNumber > headerRow &&
    directionValues[row.cells[columns.direction ?? -1]?.text.trim() ?? ''] === 'expense'
  const balance = sheet.rows.filter(isExpense).reduce((sum, row) => sum + signOf(row), 0)
  const usual = balance > 0 ? 1 : -1
  const hasUsual = sheet.rows.some((row) => isExpense(row) && signOf(row) === usual)
  return (row: ParsedImportRow) => hasUsual && isExpense(row) && signOf(row) === -usual
}

/**
 * 파싱된 시트 행들을 사용자의 열 매핑(ImportMapping)에 따라 검증·변환해 MappedRow[]를 반환한다.
 * - 매핑 대상 열에 수식(`hasFormula`)이 있으면 캐시 값이 있어도 수식 오류(`invalid`)로 표시한다.
 * - 비매핑 열의 수식은 실행하지 않고 무시한다.
 * - 내용(100자)·메모(500자) 초과를 조용히 자르지 않고 오류로 표시한다.
 */
export function mapSheetRows(
  sheet: ParsedImportSheet,
  mapping: ImportMapping,
  options?: MapSheetRowsOptions,
): MappedRow[] {
  const results: MappedRow[] = []
  const headerRow = mapping.headerRow
  const isOddSign = oddExpenseSign(sheet, mapping)

  for (const row of sheet.rows) {
    if (row.rowNumber <= headerRow) continue

    // 매핑된 열이 모두 비어 있고 수식도 없으면 빈 행으로 간주해 건너뛴다
    let anyMappedPresent = false
    for (const field of MAPPED_FIELDS) {
      const colIdx = mapping.columns[field]
      if (colIdx === undefined) continue
      const cell = row.cells[colIdx]
      if (cell && (cell.valueType !== 'empty' || cell.hasFormula || cell.text.trim().length > 0)) {
        anyMappedPresent = true
        break
      }
    }
    if (!anyMappedPresent) continue

    const fields: Record<string, string> = {}

    // 1. 매핑 대상 열의 수식 셀 검사 (캐시 값이 있어도 수식 오류로 기록)
    for (const field of MAPPED_FIELDS) {
      const colIdx = mapping.columns[field]
      if (colIdx === undefined) continue
      const cell = row.cells[colIdx]
      if (cell?.hasFormula) {
        fields[field] = '수식이 포함된 셀은 가져올 수 없어요.'
      }
    }

    // 2. 날짜 파싱 및 검증
    const dateCol = mapping.columns.date
    let occurredOn: string | null = null
    if (dateCol === undefined) {
      fields.date = '날짜 열이 지정되지 않았어요.'
    } else if (!fields.date) {
      const dateRes = parseImportDateCell(row.cells[dateCol], {
        baseYear: mapping.baseYear,
        allowExcelSerial: options?.allowExcelSerial ?? true,
        date1904: options?.date1904 ?? false,
        enforceSupportedRange: true,
      })
      if (!dateRes.ok) {
        fields.date = dateRes.message
      } else {
        occurredOn = dateRes.date
      }
    }

    // 3. 금액·거래 종류 파싱 및 검증
    const amountRes = resolveRowAmount(row.cells, mapping)
    if (!amountRes.ok) {
      for (const [k, v] of Object.entries(amountRes.fields)) {
        if (!fields[k]) {
          fields[k] = v
        }
      }
    } else if (isOddSign(row)) {
      fields.amount =
        '구분은 지출인데 다른 지출 줄과 부호가 반대예요. 취소나 환불이면 수입으로 고쳐 주세요.'
    }

    // 4. 내용(description) 필수 열 확인 및 100자 검증 (자동 잘라내기 금지)
    const descCol = mapping.columns.description
    let description = ''
    if (descCol === undefined) {
      fields.description = '내용 열이 지정되지 않았어요.'
    } else if (!fields.description) {
      description = row.cells[descCol]?.text.trim() ?? ''
      if (description.length > IMPORT_LIMITS.MAX_DESCRIPTION_CHARS) {
        fields.description = `내용은 ${IMPORT_LIMITS.MAX_DESCRIPTION_CHARS}자 이하여야 해요 (현재 ${description.length}자).`
      }
    }

    // 5. 메모(memo) 500자 검증 (자동 잘라내기 금지)
    const memoCol = mapping.columns.memo
    let memo = ''
    if (memoCol !== undefined && !fields.memo) {
      memo = row.cells[memoCol]?.text.trim() ?? ''
      if (memo.length > IMPORT_LIMITS.MAX_MEMO_CHARS) {
        fields.memo = `메모는 ${IMPORT_LIMITS.MAX_MEMO_CHARS}자 이하여야 해요 (현재 ${memo.length}자).`
      }
    }

    // 6. 계좌(account) 매핑 검증
    const accountCol = mapping.columns.account
    let accountId: Id | undefined
    if (accountCol !== undefined) {
      if (!fields.account) {
        const accountName = row.cells[accountCol]?.text.trim() ?? ''
        const mappedId = mapping.accountNames[accountName]
        if (!mappedId) {
          fields.account =
            accountName.length === 0
              ? '계좌 이름이 비어 있어요.'
              : '어느 계좌인지 정하지 않은 이름이에요.'
        } else {
          accountId = mappedId
        }
      }
    } else if (options?.defaultAccountId) {
      accountId = options.defaultAccountId
    } else {
      fields.account = '계좌가 지정되지 않았어요.'
    }

    const isTransfer = amountRes.ok && amountRes.type === 'transfer'
    const toAccountId = isTransfer ? options?.defaultToAccountId : undefined
    if (isTransfer && !fields.toAccountId) {
      if (!toAccountId) {
        fields.toAccountId = '이체 입금 계좌가 지정되지 않았어요.'
      } else if (accountId && toAccountId === accountId) {
        fields.toAccountId = '보낸 계좌와 받는 계좌가 같을 수 없어요.'
      }
    }

    if (Object.keys(fields).length > 0 || !amountRes.ok || !occurredOn || !accountId) {
      results.push({
        status: 'invalid',
        rowNumber: row.rowNumber,
        fields,
      })
      continue
    }

    const transaction: TransactionInput = {
      type: amountRes.type,
      amount: amountRes.amount,
      occurredOn,
      accountId,
      ...(isTransfer && toAccountId ? { toAccountId } : {}),
      description,
      memo,
    }

    results.push({
      status: 'ready',
      rowNumber: row.rowNumber,
      transaction,
    })
  }

  return results
}
