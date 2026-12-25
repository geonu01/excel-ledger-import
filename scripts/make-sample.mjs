// 예시 파일(src/demo/sample.xlsx)을 sample-rows.json에서 다시 만든다. node scripts/make-sample.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import XLSX from 'xlsx'

const root = new URL('../src/demo/', import.meta.url)
const rows = JSON.parse(readFileSync(new URL('sample-rows.json', root), 'utf8'))
const sheet = XLSX.utils.aoa_to_sheet(rows.map((row) => row.map((value) => (value === '' ? null : value))))
for (const [address, cell] of Object.entries(sheet)) {
  if (!address.startsWith('!') && cell.t === 'n') cell.z = '#,##0'
}
sheet['!cols'] = [{ wch: 12 }, { wch: 16 }, { wch: 12 }, { wch: 12 }, { wch: 14 }]
const book = XLSX.utils.book_new()
XLSX.utils.book_append_sheet(book, sheet, '12월')
writeFileSync(new URL('sample.xlsx', root), XLSX.write(book, { type: 'buffer', bookType: 'xlsx', compression: true }))
console.log(`${rows.length - 1}줄을 sample.xlsx에 썼습니다.`)
