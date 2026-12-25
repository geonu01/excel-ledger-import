import { expect, it } from 'vitest'
import { budgetStatus, guessColumns, mapSheetRows, registerRows, reviewRows } from '../import/index.ts'
import { parseImportFile } from '../import/fileParser.ts'
import {
  MONTHLY_BUDGET,
  SAMPLE_CELLS,
  SAMPLE_FILE_NAME,
  SAMPLE_LEDGER,
  SAMPLE_MONTH,
  sampleBytes,
} from './sample.ts'

function openSample() {
  const result = parseImportFile(sampleBytes(), { fileName: SAMPLE_FILE_NAME })
  if (!result.ok) throw new Error(result.error.message)
  return result.data.sheet
}

it('화면에 미리 보여 주는 표와 예시 파일의 내용이 같다', () => {
  expect(openSample().rows.map((row) => row.cells.map((cell) => cell.display ?? cell.text))).toEqual(
    SAMPLE_CELLS,
  )
})

it('8줄에서 중복 1건과 오류 1건을 거르고, 6건을 등록하면 예산이 74,700원 줄어든다', async () => {
  const sheet = openSample()
  const mapped = mapSheetRows(
    sheet,
    {
      ...guessColumns(sheet, 1),
      headerRow: 1,
      directionValues: {},
      accountNames: {},
    },
    { defaultAccountId: 'cash' },
  )
  const rows = await reviewRows(mapped, SAMPLE_LEDGER)
  expect(rows.filter((row) => row.status !== 'ready').map((row) => [row.rowNumber, row.status])).toEqual([
    [2, 'excluded'],
    [5, 'invalid'],
  ])

  const { ledger } = registerRows(SAMPLE_LEDGER, rows)
  const remaining = (list: typeof ledger) => budgetStatus(list, SAMPLE_MONTH, MONTHLY_BUDGET).remaining
  expect(remaining(SAMPLE_LEDGER)).toBe(321_560)
  expect(remaining(ledger)).toBe(246_860)

  const again = await reviewRows(mapped, ledger)
  expect(again.filter((row) => row.status === 'ready')).toHaveLength(0)
})
