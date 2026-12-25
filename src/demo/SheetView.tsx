import { useMemo } from 'react'
import { columnLetter, type ParsedImportCell } from '../import/index.ts'
import { SAMPLE_CELLS, SAMPLE_FILE_NAME } from './sample.ts'
import type { ImportState } from './useImport.ts'

const MAX_ROWS = 200

type Mark = 'duplicate' | 'invalid' | 'saved' | null
const MARK_LABEL = { duplicate: '중복', invalid: '오류', saved: '등록됨' } as const

interface SheetRow {
  rowNumber: number
  cells: Array<{ text: string; isNumber: boolean }>
}

const looksNumeric = (text: string) => /^[+-]?[₩\\]?[+-]?[\d,]+(?:\.\d+)?(?:\s*원)?$/.test(text.trim())
const showCell = (cell: ParsedImportCell) => {
  const text = cell.display ?? cell.text
  return { text, isNumber: looksNumeric(text) }
}

const SAMPLE_ROWS: SheetRow[] = SAMPLE_CELLS.map((cells, index) => ({
  rowNumber: index + 1,
  cells: cells.map((text) => ({ text, isNumber: looksNumeric(text) })),
}))

/** 넣은 파일을 엑셀에서 보던 모양 그대로 보여 주고, 걸러진 줄에 표시를 남긴다. */
export function SheetView({
  state,
  activeRow,
  onActiveRow,
}: {
  state: ImportState
  activeRow: number | null
  onActiveRow: (rowNumber: number | null) => void
}) {
  const { workbook, file, rows, saved, mapping } = state

  const shown = useMemo<SheetRow[]>(
    () =>
      workbook?.sheet.rows
        .slice(0, MAX_ROWS)
        .map((row) => ({ rowNumber: row.rowNumber, cells: row.cells.map(showCell) })) ?? SAMPLE_ROWS,
    [workbook],
  )
  const columnCount = workbook?.sheet.columnCount ?? SAMPLE_CELLS[0]!.length
  const headerRow = mapping?.headerRow ?? 1
  const amountColumns = new Set(
    mapping
      ? [mapping.columns.amount, mapping.columns.income, mapping.columns.expense]
      : [2, 3],
  )
  const reviewed = useMemo(() => new Map(rows.map((row) => [row.rowNumber, row])), [rows])

  const markOf = (rowNumber: number): Mark => {
    if (saved.has(rowNumber)) return 'saved'
    const row = reviewed.get(rowNumber)
    if (row?.status === 'invalid') return 'invalid'
    return row?.isDuplicate ? 'duplicate' : null
  }

  return (
    <section className="sheet" aria-label="넣은 파일의 내용">
      <h2 className="sheet-tab">
        <i aria-hidden="true" />
        <span className="ellipsis">{(workbook && file?.name) ?? SAMPLE_FILE_NAME}</span>
        {!workbook && <small>예시 파일 내용</small>}
      </h2>
      <div className="sheet-scroll" tabIndex={0} role="group" aria-label="표 내용">
        <table>
          <thead>
            <tr>
              <td />
              {Array.from({ length: columnCount }, (_, index) => (
                <th key={index} scope="col">
                  {columnLetter(index)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => {
              const mark = markOf(row.rowNumber)
              return (
                <tr
                  key={row.rowNumber}
                  data-sheet-row={row.rowNumber}
                  data-mark={mark ?? undefined}
                  data-active={activeRow === row.rowNumber || undefined}
                  className={row.rowNumber === headerRow ? 'is-header' : undefined}
                  onPointerEnter={(event) => event.pointerType === 'mouse' && onActiveRow(row.rowNumber)}
                  onPointerLeave={() => onActiveRow(null)}
                >
                  <th scope="row">
                    {row.rowNumber}
                    {mark && <span className="sr-only"> {MARK_LABEL[mark]}</span>}
                  </th>
                  {Array.from({ length: columnCount }, (_, index) => {
                    const cell = row.cells[index]
                    const alignRight =
                      cell?.isNumber || (amountColumns.has(index) && row.rowNumber > headerRow)
                    return (
                      <td key={index} className={alignRight ? 'is-number' : undefined}>
                        {cell?.text}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {(workbook?.sheet.rows.length ?? 0) > MAX_ROWS && (
        <p className="sheet-more">표에는 앞 {MAX_ROWS}줄만 보여 줘요. 확인은 모든 줄에 해요.</p>
      )}
    </section>
  )
}
