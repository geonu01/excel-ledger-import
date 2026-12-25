import { describe, expect, it, vi } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import * as XLSXNs from 'xlsx/dist/xlsx.mini.min.js'
import { parseImportFile } from './fileParser.ts'
import {
  IMPORT_LIMITS,
  mapSheetRows,
  runImportWorkerJob,
  type ImportMapping,
  type WorkerLike,
} from './index.ts'

const XLSX = (XLSXNs as unknown as { default?: typeof XLSXNs }).default ?? XLSXNs

function createMinimalOoxmlEntries(overrides?: {
  contentTypesXml?: string
  workbookXml?: string
  workbookRelsXml?: string
  sheetXml?: string
  extraEntries?: Record<string, Uint8Array>
}): Record<string, Uint8Array> {
  const contentTypesXml =
    overrides?.contentTypesXml ??
    `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`

  const workbookXml =
    overrides?.workbookXml ??
    `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="거래내역" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`

  const workbookRelsXml =
    overrides?.workbookRelsXml ??
    `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`

  const sheetXml =
    overrides?.sheetXml ??
    `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="inlineStr"><is><t>날짜</t></is></c>
      <c r="B1" t="inlineStr"><is><t>금액</t></is></c>
      <c r="C1" t="inlineStr"><is><t>내용</t></is></c>
    </row>
    <row r="2">
      <c r="A2"><v>46344</v></c>
      <c r="B2"><v>-15000</v></c>
      <c r="C2" t="inlineStr"><is><t>동네 카페</t></is></c>
    </row>
  </sheetData>
</worksheet>`

  return {
    '[Content_Types].xml': strToU8(contentTypesXml),
    '_rels/.rels': strToU8(rootRelsXml),
    'xl/workbook.xml': strToU8(workbookXml),
    'xl/_rels/workbook.xml.rels': strToU8(workbookRelsXml),
    'xl/worksheets/sheet1.xml': strToU8(sheetXml),
    ...(overrides?.extraEntries ?? {}),
  }
}

function buildXlsxBytes(
  aoa: unknown[][],
  options?: { sheetName?: string; date1904?: boolean },
): Uint8Array {
  const wb = XLSX.utils.book_new()
  if (options?.date1904) {
    wb.Workbook = { WBProps: { date1904: true } }
  }
  const ws = XLSX.utils.aoa_to_sheet(aoa)
  XLSX.utils.book_append_sheet(wb, ws, options?.sheetName ?? '거래내역')
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
  return new Uint8Array(out)
}

/**
 * EUC-KR 샘플 바이트 생성 ("날짜,금액,내용\r\n2026-11-18,-12000,분식집\r\n")
 * EUC-KR 코드포인트:
 * 날(B3AF) 짜(C2A5) ,(2C) 금(B1DD) 액(BED7) ,(2C) 내(B3BB) 용(BFEB) \r\n
 * 2026-11-18,-12000, 분(BAD0) 식(BDC4) 집(C1FD) \r\n
 */
function buildEucKrCsvSample(): Uint8Array {
  const header = [0xb3, 0xaf, 0xc2, 0xa5, 0x2c, 0xb1, 0xdd, 0xbe, 0xd7, 0x2c, 0xb3, 0xbb, 0xbf, 0xeb, 0x0d, 0x0a]
  const asciiPrefix = Array.from(strToU8('2026-11-18,-12000,'))
  const storeName = [0xba, 0xd0, 0xbd, 0xc4, 0xc1, 0xfd, 0x0d, 0x0a]
  return new Uint8Array([...header, ...asciiPrefix, ...storeName])
}

describe('파일 파서 — 정상 xlsx / CSV 파싱', () => {
  it('정상 xlsx 파일(1900 및 1904 날짜 체계)을 파싱하고 시트·셀 메타데이터를 반환한다', () => {
    const bytes = buildXlsxBytes(
      [
        ['날짜', '금액', '내용', '메모'],
        [46344, -15000, '동네 카페 2호점', '아메리카노'],
        ['2026-11-19', 50000, '환급금', ''],
      ],
      { sheetName: '11월내역', date1904: false },
    )

    const result = parseImportFile(bytes, { fileName: 'statement.xlsx' })
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.data.fileKind).toBe('xlsx')
    expect(result.data.sheetNames).toEqual(['11월내역'])
    expect(result.data.selectedSheetName).toBe('11월내역')
    expect(result.data.date1904).toBe(false)
    expect(result.data.sheet.rowCount).toBe(3)
    expect(result.data.sheet.columnCount).toBe(4)
    expect(result.data.sheet.rows[1]?.cells[0]?.rawValue).toBe(46344)
    expect(result.data.sheet.rows[1]?.cells[1]?.rawValue).toBe(-15000)
    expect(result.data.sheet.rows[1]?.cells[2]?.text).toBe('동네 카페 2호점')

    // 1904 체계 통합문서 확인
    const entries1904 = createMinimalOoxmlEntries({
      workbookXml: `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <workbookPr date1904="1"/>
  <sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets>
</workbook>`,
    })
    const res1904 = parseImportFile(zipSync(entries1904), { fileName: 'mac1904.xlsx' })
    expect(res1904.ok).toBe(true)
    if (res1904.ok) {
      expect(res1904.data.date1904).toBe(true)
    }
  })

  it('UTF-8(BOM 포함)·따옴표 내 개행·수식 시작 문자(=,+,-,@)가 있는 CSV를 수식 실행 없이 순수 텍스트로 읽는다', () => {
    const csvText =
      '\uFEFF날짜,금액,내용,메모\r\n' +
      '2026-11-18,"-15,000","동네 카페\n2호점","=SUM(A1:A2)"\r\n' +
      '2026-11-19,"+30,000","@마트 ""특가""","+포인트적립"\r\n'

    const res = parseImportFile(strToU8(csvText), { fileName: 'export.csv' })
    expect(res.ok).toBe(true)
    if (!res.ok) return

    expect(res.data.fileKind).toBe('csv')
    expect(res.data.encodingUsed).toBe('utf-8')
    expect(res.data.sheet.rowCount).toBe(3)

    const row2 = res.data.sheet.rows[1]!
    expect(row2.cells[0]?.text).toBe('2026-11-18')
    expect(row2.cells[1]?.text).toBe('-15,000')
    expect(row2.cells[1]?.startsWithFormulaTrigger).toBe(true)
    expect(row2.cells[1]?.hasFormula).toBe(false)
    expect(row2.cells[2]?.text).toBe('동네 카페\n2호점')
    expect(row2.cells[3]?.text).toBe('=SUM(A1:A2)')
    expect(row2.cells[3]?.startsWithFormulaTrigger).toBe(true)
    expect(row2.cells[3]?.hasFormula).toBe(false)

    const row3 = res.data.sheet.rows[2]!
    expect(row3.cells[2]?.text).toBe('@마트 "특가"')
    expect(row3.cells[2]?.startsWithFormulaTrigger).toBe(true)
    expect(row3.cells[3]?.text).toBe('+포인트적립')
    expect(row3.cells[3]?.startsWithFormulaTrigger).toBe(true)
  })

  it('CSV 중간에 빈 줄이 있어도 행 번호가 파일의 줄 번호와 같다', () => {
    const res = parseImportFile(
      strToU8('날짜;금액;내용\n2026-12-01;-1000;첫 줄\n\n;;\n2026-12-02;-2000;다섯째 줄\n'),
      { fileName: 'blank.csv' },
    )
    if (!res.ok) throw new Error(res.error.message)
    expect(res.data.delimiter).toBe(';')
    expect(res.data.sheet.rows.map((row) => [row.rowNumber, row.cells[2]?.text])).toEqual([
      [1, '내용'],
      [2, '첫 줄'],
      [5, '다섯째 줄'],
    ])
  })

  it('EUC-KR CSV를 기본 UTF-8로 읽으면 인코딩 오류를 감지하고, 명시적 euc-kr 선택 또는 fallbackToEucKr로 정확히 디코딩한다', () => {
    const eucKrBytes = buildEucKrCsvSample()

    // 기본(UTF-8 엄격 모드): 디코딩 오류 감지
    const utf8Attempt = parseImportFile(eucKrBytes, {
      fileName: 'euckr.csv',
      encoding: 'utf-8',
    })
    expect(utf8Attempt.ok).toBe(false)
    if (!utf8Attempt.ok) {
      expect(utf8Attempt.error.code).toBe('encoding_error')
    }

    // 사용자 명시적 euc-kr 선택
    const explicitEucKr = parseImportFile(eucKrBytes, {
      fileName: 'euckr.csv',
      encoding: 'euc-kr',
    })
    expect(explicitEucKr.ok).toBe(true)
    if (explicitEucKr.ok) {
      expect(explicitEucKr.data.encodingUsed).toBe('euc-kr')
      expect(explicitEucKr.data.sheet.rows[0]?.cells.map((c) => c.text)).toEqual([
        '날짜',
        '금액',
        '내용',
      ])
      expect(explicitEucKr.data.sheet.rows[1]?.cells.map((c) => c.text)).toEqual([
        '2026-11-18',
        '-12000',
        '분식집',
      ])
    }

    // 디코딩 오류 감지 시 자동 EUC-KR 폴백 옵션
    const fallbackRes = parseImportFile(eucKrBytes, {
      fileName: 'euckr.csv',
      encoding: 'utf-8',
      fallbackToEucKr: true,
    })
    expect(fallbackRes.ok).toBe(true)
    if (fallbackRes.ok) {
      expect(fallbackRes.data.encodingUsed).toBe('euc-kr')
      expect(fallbackRes.data.encodingFallback).toBe(true)
      expect(fallbackRes.data.sheet.rows[1]?.cells[2]?.text).toBe('분식집')
    }
  })
})

describe('파일·압축·구조·셀 보안 경계거부 검증', () => {
  it('빈 파일과 5MiB 초과 파일을 거부한다', () => {
    const emptyRes = parseImportFile(new Uint8Array(0), { fileName: 'empty.csv' })
    expect(emptyRes.ok).toBe(false)
    if (!emptyRes.ok) expect(emptyRes.error.code).toBe('file_empty')

    const tooLarge = new Uint8Array(IMPORT_LIMITS.MAX_FILE_BYTES + 1)
    const largeRes = parseImportFile(tooLarge, { fileName: 'huge.xlsx' })
    expect(largeRes.ok).toBe(false)
    if (!largeRes.ok) expect(largeRes.error.code).toBe('file_too_large')
  })

  it('위장 파일(.xls, .xlsm, .xlsb, 임의 zip, HTML 위장)을 모두 거부한다', () => {
    // 1. 구형 OLE2 .xls (암호화 아님)
    const ole2PlainXls = new Uint8Array([
      0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1,
      ...strToU8('WorkbookPlainBiff8Data'),
    ])
    const xlsRes = parseImportFile(ole2PlainXls, { fileName: 'disguised.xlsx' })
    expect(xlsRes.ok).toBe(false)
    if (!xlsRes.ok) expect(xlsRes.error.code).toBe('unsupported_file_type')

    // 2. HTML 테이블을 .xlsx 및 .csv로 위장한 파일
    const htmlBytes = strToU8(
      '<!DOCTYPE html><html><body><table><tr><td>2026-11-18</td></tr></table></body></html>',
    )
    const htmlAsXlsx = parseImportFile(htmlBytes, { fileName: 'web_export.xlsx' })
    expect(htmlAsXlsx.ok).toBe(false)
    if (!htmlAsXlsx.ok) expect(htmlAsXlsx.error.code).toBe('unsupported_file_type')

    const htmlAsCsv = parseImportFile(htmlBytes, { fileName: 'web_export.csv' })
    expect(htmlAsCsv.ok).toBe(false)
    if (!htmlAsCsv.ok) expect(htmlAsCsv.error.code).toBe('unsupported_file_type')

    // 3. 임의 ZIP 파일 (OOXML workbook 구조 없음)
    const randomZip = zipSync({ 'hello.txt': strToU8('just a zip file') })
    const zipRes = parseImportFile(randomZip, { fileName: 'archive.xlsx' })
    expect(zipRes.ok).toBe(false)
    if (!zipRes.ok) expect(zipRes.error.code).toBe('unsupported_file_type')

    // 4. .xlsb 바이너리 통합문서 위장
    const xlsbZip = zipSync({
      '[Content_Types].xml': strToU8('<Types></Types>'),
      'xl/workbook.bin': new Uint8Array([1, 2, 3, 4]),
    })
    const xlsbRes = parseImportFile(xlsbZip, { fileName: 'binary.xlsx' })
    expect(xlsbRes.ok).toBe(false)
    if (!xlsbRes.ok) expect(xlsbRes.error.code).toBe('unsupported_file_type')

    // 5. .xlsm 확장자 거부
    const xlsmRes = parseImportFile(buildXlsxBytes([['a']]), { fileName: 'macro.xlsm' })
    expect(xlsmRes.ok).toBe(false)
    if (!xlsmRes.ok) expect(xlsmRes.error.code).toBe('unsupported_file_type')
  })

  it('암호 걸린 엑셀(OLE2 EncryptedPackage 및 암호화 ZIP 항목)을 감지해 PC 엑셀 무암호 저장 안내 코드(encrypted_workbook)를 반환한다', () => {
    // 1. OOXML 암호화 파일(OLE2 CFB 안에 EncryptedPackage + EncryptionInfo)
    const utf16EncryptedPackage = new Uint8Array(
      Array.from('EncryptedPackage').flatMap((ch) => [ch.charCodeAt(0), 0]),
    )
    const encryptedCfb = new Uint8Array([
      0xd0,
      0xcf,
      0x11,
      0xe0,
      0xa1,
      0xb1,
      0x1a,
      0xe1,
      ...new Uint8Array(32),
      ...utf16EncryptedPackage,
    ])
    const cfbRes = parseImportFile(encryptedCfb, { fileName: 'locked.xlsx' })
    expect(cfbRes.ok).toBe(false)
    if (!cfbRes.ok) {
      expect(cfbRes.error.code).toBe('encrypted_workbook')
      expect(cfbRes.error.guidance).toContain('PC 엑셀')
    }

    // 2. PKZIP general purpose bit flag bit 0(암호화 비트)가 켜진 ZIP 항목
    const normalZip = zipSync(createMinimalOoxmlEntries())
    const encryptedZip = new Uint8Array(normalZip)
    // Local file header offset 6..7 = flags (bit 0 = 1)
    encryptedZip[6] = (encryptedZip[6] ?? 0) | 0x01
    const zipEncRes = parseImportFile(encryptedZip, { fileName: 'encrypted_zip.xlsx' })
    expect(zipEncRes.ok).toBe(false)
    if (!zipEncRes.ok) {
      expect(zipEncRes.error.code).toBe('encrypted_workbook')
    }
  })

  it('ZIP 경로 탈출(..), 중복 경로, 항목 1,000개 초과를 거부한다', () => {
    // 1. 경로 탈출 (..)
    const traversalZip = zipSync({
      ...createMinimalOoxmlEntries(),
      'xl/../../evil.xml': strToU8('<evil/>'),
    })
    const travRes = parseImportFile(traversalZip, { fileName: 'traversal.xlsx' })
    expect(travRes.ok).toBe(false)
    if (!travRes.ok) expect(travRes.error.code).toBe('zip_path_traversal')

    // 2. 대소문자 정규화 중복 경로
    const dupZip = zipSync({
      ...createMinimalOoxmlEntries(),
      'XL/WORKBOOK.XML': strToU8('<workbook/>'),
    })
    const dupRes = parseImportFile(dupZip, { fileName: 'dup.xlsx' })
    expect(dupRes.ok).toBe(false)
    if (!dupRes.ok) expect(dupRes.error.code).toBe('zip_duplicate_entry')

    // 3. ZIP 항목 1,000개 초과
    const manyEntries: Record<string, Uint8Array> = createMinimalOoxmlEntries()
    for (let i = 0; i < IMPORT_LIMITS.MAX_ZIP_ENTRIES; i++) {
      manyEntries[`xl/media/item_${i}.txt`] = new Uint8Array([65])
    }
    const manyZip = zipSync(manyEntries)
    const manyRes = parseImportFile(manyZip, { fileName: 'many.xlsx' })
    expect(manyRes.ok).toBe(false)
    if (!manyRes.ok) expect(manyRes.error.code).toBe('zip_too_many_entries')
  })

  it('압축폭탄: 스트리밍 실제 총 해제량 25MiB 초과와 단일 XML 10MiB 초과를 해제 도중 즉시 차단한다', () => {
    // 1. 단일 XML 10MiB 초과 (10MiB + 64KiB 0바이트/공백 압축 -> 파일 크기는 수십 KiB에 불과)
    const elevenMiBXml = new Uint8Array(IMPORT_LIMITS.MAX_SINGLE_XML_BYTES + 65_536)
    elevenMiBXml.fill(0x20) // 공백 문자
    const singleXmlBomb = zipSync({
      ...createMinimalOoxmlEntries(),
      'xl/worksheets/sheet2.xml': [elevenMiBXml, { level: 9 }],
    })
    expect(singleXmlBomb.byteLength).toBeLessThan(IMPORT_LIMITS.MAX_FILE_BYTES)

    const xmlBombRes = parseImportFile(singleXmlBomb, { fileName: 'xml_bomb.xlsx' })
    expect(xmlBombRes.ok).toBe(false)
    if (!xmlBombRes.ok) {
      expect(xmlBombRes.error.code).toBe('xml_entry_too_large')
    }

    // 2. 총 해제량 25MiB 초과 (각 9MiB 비-XML 미디어 항목 3개 = 27MiB > 25MiB)
    const nineMiB = new Uint8Array(9 * 1024 * 1024)
    const totalZipBomb = zipSync({
      ...createMinimalOoxmlEntries(),
      'xl/media/blob1.bin': [nineMiB, { level: 9 }],
      'xl/media/blob2.bin': [nineMiB, { level: 9 }],
      'xl/media/blob3.bin': [nineMiB, { level: 9 }],
    })
    expect(totalZipBomb.byteLength).toBeLessThan(IMPORT_LIMITS.MAX_FILE_BYTES)

    const totalBombRes = parseImportFile(totalZipBomb, { fileName: 'zip_bomb.xlsx' })
    expect(totalBombRes.ok).toBe(false)
    if (!totalBombRes.ok) {
      expect(totalBombRes.error.code).toBe('zip_uncompressed_limit_exceeded')
    }
  })

  it('매크로(vbaProject.bin), 외부 링크(externalLinks), XML DTD/ENTITY(<!DOCTYPE, <!ENTITY)를 거부한다', () => {
    // 1. 매크로 포함
    const macroZip = zipSync({
      ...createMinimalOoxmlEntries(),
      'xl/vbaProject.bin': new Uint8Array([1, 2, 3, 4]),
    })
    const macroRes = parseImportFile(macroZip, { fileName: 'macro_inside.xlsx' })
    expect(macroRes.ok).toBe(false)
    if (!macroRes.ok) expect(macroRes.error.code).toBe('macro_not_allowed')

    // 2. 외부 링크 포함
    const extLinkZip = zipSync({
      ...createMinimalOoxmlEntries(),
      'xl/externalLinks/externalLink1.xml': strToU8('<externalLink/>'),
    })
    const extRes = parseImportFile(extLinkZip, { fileName: 'ext.xlsx' })
    expect(extRes.ok).toBe(false)
    if (!extRes.ok) expect(extRes.error.code).toBe('external_links_not_allowed')

    // 3. XML DTD / ENTITY 포함 (XXE / Billion Laughs 방어)
    const dtdZip = zipSync(
      createMinimalOoxmlEntries({
        workbookXml: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE workbook [<!ENTITY xxe "secret">]>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets>
</workbook>`,
      }),
    )
    const dtdRes = parseImportFile(dtdZip, { fileName: 'xxe.xlsx' })
    expect(dtdRes.ok).toBe(false)
    if (!dtdRes.ok) expect(dtdRes.error.code).toBe('xml_dtd_not_allowed')
  })

  it('시트 20개 초과, 전체 셀 200,000개 초과, 선택 시트 10,000행·50열 초과, 셀 문자열 2,000자 초과를 거부한다', () => {
    // 1. 시트 21개
    const sheetTags = Array.from(
      { length: 21 },
      (_, idx) => `<sheet name="S${idx + 1}" sheetId="${idx + 1}" r:id="rId1"/>`,
    ).join('')
    const tooManySheetsZip = zipSync(
      createMinimalOoxmlEntries({
        workbookXml: `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${sheetTags}</sheets>
</workbook>`,
      }),
    )
    const sheetsRes = parseImportFile(tooManySheetsZip, { fileName: 'sheets21.xlsx' })
    expect(sheetsRes.ok).toBe(false)
    if (!sheetsRes.ok) expect(sheetsRes.error.code).toBe('too_many_sheets')

    // 2. 선택 시트 10,001행 초과 (xlsx dimension 또는 마지막 행 좌표)
    const tooManyRowsZip = zipSync(
      createMinimalOoxmlEntries({
        sheetXml: `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <dimension ref="A1:B10001"/>
  <sheetData>
    <row r="10001"><c r="A10001"><v>1</v></c></row>
  </sheetData>
</worksheet>`,
      }),
    )
    const rowsRes = parseImportFile(tooManyRowsZip, { fileName: 'rows.xlsx' })
    expect(rowsRes.ok).toBe(false)
    if (!rowsRes.ok) expect(rowsRes.error.code).toBe('too_many_rows')

    // 3. 선택 시트 51열 초과 (AZ = 52번째 열)
    const tooManyColsZip = zipSync(
      createMinimalOoxmlEntries({
        sheetXml: `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="AZ1"><v>1</v></c></row>
  </sheetData>
</worksheet>`,
      }),
    )
    const colsRes = parseImportFile(tooManyColsZip, { fileName: 'cols.xlsx' })
    expect(colsRes.ok).toBe(false)
    if (!colsRes.ok) expect(colsRes.error.code).toBe('too_many_columns')

    // 4. 통합문서 전체 셀 200,000개 초과 (여러 시트 합산 범위가 200,000셀 초과)
    const wbManyCells = XLSX.utils.book_new()
    for (let i = 1; i <= 5; i++) {
      // 각 시트 5,000행 x 10열 = 50,000셀 -> 5개 시트 합계 250,000셀 > 200,000셀
      const ws = {
        '!ref': 'A1:J5000',
        A1: { t: 'n', v: 1 },
        J5000: { t: 'n', v: 1 },
      }
      XLSX.utils.book_append_sheet(wbManyCells, ws, `S${i}`)
    }
    const manyCellsBytes = new Uint8Array(
      XLSX.write(wbManyCells, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer,
    )
    const cellsRes = parseImportFile(manyCellsBytes, { fileName: 'cells.xlsx' })
    expect(cellsRes.ok).toBe(false)
    if (!cellsRes.ok) expect(cellsRes.error.code).toBe('too_many_cells')

    // 5. 셀 문자열 2,000자 초과
    const longCellBytes = buildXlsxBytes([['날짜', '내용'], ['2026-11-18', '가'.repeat(2001)]])
    const longCellRes = parseImportFile(longCellBytes, { fileName: 'long_cell.xlsx' })
    expect(longCellRes.ok).toBe(false)
    if (!longCellRes.ok) expect(longCellRes.error.code).toBe('cell_too_long')

    // 6. CSV 51열 초과 및 2,001자 셀 거부
    const csv51Cols = Array.from({ length: 51 }, (_, i) => `c${i}`).join(',')
    const csvColsRes = parseImportFile(strToU8(csv51Cols), { fileName: 'cols51.csv' })
    expect(csvColsRes.ok).toBe(false)
    if (!csvColsRes.ok) expect(csvColsRes.error.code).toBe('too_many_columns')
  })
})

describe('수식 셀 감지·1900-02-29 거부·행 매핑 검증', () => {
  it('매핑 대상 열에 수식 셀(f 속성)이 있으면 캐시 값이 있어도 invalid로 거부하고, 비매핑 열의 수식은 무시한다', () => {
    const wb = XLSX.utils.book_new()
    const ws = {
      '!ref': 'A1:D4',
      A1: { t: 's', v: '날짜' },
      B1: { t: 's', v: '금액' },
      C1: { t: 's', v: '내용' },
      D1: { t: 's', v: '비고수식' },
      // 2행: 정상 데이터 + 비매핑 D열에만 수식 존재 -> ready여야 함
      A2: { t: 'n', v: 46344 },
      B2: { t: 'n', v: -12000 },
      C2: { t: 's', v: '점심식사' },
      D2: { t: 'n', f: 'B2*2', v: -24000 },
      // 3행: 매핑 대상인 B열(금액)에 수식 + 캐시 값 존재 -> invalid여야 함
      A3: { t: 'n', v: 46344 },
      B3: { t: 'n', f: 'SUM(B2:B2)', v: -12000 },
      C3: { t: 's', v: '합계행' },
      // 4행: 존재하지 않는 1900-02-29 (serial 60) -> invalid여야 함
      A4: { t: 'n', v: 60 },
      B4: { t: 'n', v: -5000 },
      C4: { t: 's', v: '잘못된날짜' },
    }
    XLSX.utils.book_append_sheet(wb, ws, '거래내역')
    const bytes = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer)

    const parsed = parseImportFile(bytes, { fileName: 'formulas.xlsx' })
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return

    // 파서 단계에서 수식 메타 확인
    expect(parsed.data.sheet.rows[1]?.cells[3]?.hasFormula).toBe(true)
    expect(parsed.data.sheet.rows[1]?.cells[3]?.formula).toBe('B2*2')
    expect(parsed.data.sheet.rows[2]?.cells[1]?.hasFormula).toBe(true)
    expect(parsed.data.sheet.rows[2]?.cells[1]?.rawValue).toBe(-12000)

    const mapping: ImportMapping = {
      headerRow: 1,
      columns: { date: 0, amount: 1, description: 2 },
      amountMode: 'signed',
      expenseSign: 'negative',
      directionValues: {},
      accountNames: {},
    }

    const statuses = mapSheetRows(parsed.data.sheet, mapping, {
      defaultAccountId: 'acc-1',
      date1904: parsed.data.date1904,
      allowExcelSerial: true,
    })

    expect(statuses).toHaveLength(3)
    // 2행: 비매핑 D열에만 수식이 있으므로 정상 ready
    expect(statuses[0]).toEqual({
      status: 'ready',
      rowNumber: 2,
      transaction: {
        type: 'expense',
        amount: 12000,
        occurredOn: '2026-11-18',
        accountId: 'acc-1',
        description: '점심식사',
        memo: '',
      },
    })

    // 3행: 매핑된 금액 열에 수식(f)이 있으므로 캐시 값(-12000)이 있어도 invalid
    expect(statuses[1]?.status).toBe('invalid')
    if (statuses[1]?.status === 'invalid') {
      expect(statuses[1].rowNumber).toBe(3)
      expect(statuses[1].fields.amount).toContain('수식')
    }

    // 4행: 1900-02-29(serial 60) 거부
    expect(statuses[2]?.status).toBe('invalid')
    if (statuses[2]?.status === 'invalid') {
      expect(statuses[2].rowNumber).toBe(4)
      expect(statuses[2].fields.date).toContain('1900-02-29')
    }
  })

  it('내용 100자 초과·메모 500자 초과를 조용히 자르지 않고 invalid 행 오류로 표시한다', () => {
    const csv = `날짜,금액,내용,메모\n2026-11-18,-5000,${'가'.repeat(101)},${'나'.repeat(501)}`
    const parsed = parseImportFile(strToU8(csv), { fileName: 'long_fields.csv' })
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return

    const mapping: ImportMapping = {
      headerRow: 1,
      columns: { date: 0, amount: 1, description: 2, memo: 3 },
      amountMode: 'signed',
      expenseSign: 'negative',
      directionValues: {},
      accountNames: {},
    }

    const statuses = mapSheetRows(parsed.data.sheet, mapping, {
      defaultAccountId: 'acc-1',
    })
    expect(statuses).toHaveLength(1)
    expect(statuses[0]?.status).toBe('invalid')
    if (statuses[0]?.status === 'invalid') {
      expect(statuses[0].fields.description).toBeDefined()
      expect(statuses[0].fields.memo).toBeDefined()
    }
  })
})

describe('Web Worker 실행 및 10초 제한 시간 초과 시 terminate 검증', () => {
  it('파싱 제한 시간(timeoutMs) 초과 시 Worker.terminate()를 호출하고 parse_timeout을 반환한다', async () => {
    const terminateSpy = vi.fn()
    const hungWorker: WorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage() {
        // 응답하지 않는 지연/무한루프 Worker 시뮬레이션
      },
      terminate: terminateSpy,
    }

    const result = await runImportWorkerJob(new Uint8Array([1, 2, 3]), {
      timeoutMs: 25,
      createWorker: () => hungWorker,
    })

    expect(terminateSpy).toHaveBeenCalledTimes(1)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe('parse_timeout')
      expect(result.terminated).toBe(true)
    }
  })

  it('Worker가 정상 응답하면 결과를 반환하고 Worker를 정리(terminate)한다', async () => {
    const terminateSpy = vi.fn()
    const csvBytes = strToU8('날짜,금액,내용\n2026-11-18,-3000,편의점\n')

    const mockWorker: WorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage(msg) {
        const res = parseImportFile(msg.bytes, msg.options)
        queueMicrotask(() => {
          this.onmessage?.({
            data: { requestId: msg.requestId, result: res },
          } as MessageEvent)
        })
      },
      terminate: terminateSpy,
    }

    const result = await runImportWorkerJob(csvBytes, {
      fileName: 'ok.csv',
      createWorker: () => mockWorker,
    })

    expect(terminateSpy).toHaveBeenCalledTimes(1)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data.sheet.rowCount).toBe(2)
    }
  })

})
