import { Unzip, UnzipInflate, UnzipPassThrough } from 'fflate'
import {
  ENCRYPTED_WORKBOOK_GUIDANCE,
  IMPORT_LIMITS,
  makeImportError,
  type ImportParseError,
} from './types.ts'

export { ENCRYPTED_WORKBOOK_GUIDANCE, makeImportError }

class SecurityAbortError extends Error {
  readonly parseError: ImportParseError

  constructor(parseError: ImportParseError) {
    super(parseError.message)
    this.parseError = parseError
  }
}

const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const
const ZIP_LFH_MAGIC = [0x50, 0x4b, 0x03, 0x04] as const
const ZIP_EMPTY_MAGIC = [0x50, 0x4b, 0x05, 0x06] as const
const ZIP_SPANNED_MAGIC = [0x50, 0x4b, 0x07, 0x08] as const

export function startsWithBytes(bytes: Uint8Array, prefix: readonly number[]): boolean {
  if (bytes.byteLength < prefix.length) return false
  for (let i = 0; i < prefix.length; i++) {
    if (bytes[i] !== prefix[i]) return false
  }
  return true
}

export function isOle2CompoundFile(bytes: Uint8Array): boolean {
  return startsWithBytes(bytes, OLE2_MAGIC)
}

export function isZipSignature(bytes: Uint8Array): boolean {
  return (
    startsWithBytes(bytes, ZIP_LFH_MAGIC) ||
    startsWithBytes(bytes, ZIP_EMPTY_MAGIC) ||
    startsWithBytes(bytes, ZIP_SPANNED_MAGIC)
  )
}

function containsAsciiOrUtf16LeToken(bytes: Uint8Array, token: string): boolean {
  const ascii = new TextEncoder().encode(token)
  const utf16 = new Uint8Array(token.length * 2)
  for (let i = 0; i < token.length; i++) {
    utf16[i * 2] = token.charCodeAt(i)
    utf16[i * 2 + 1] = 0
  }
  return indexOfSubarray(bytes, ascii) !== -1 || indexOfSubarray(bytes, utf16) !== -1
}

function indexOfSubarray(haystack: Uint8Array, needle: Uint8Array): number {
  if (needle.byteLength === 0 || haystack.byteLength < needle.byteLength) return -1
  const first = needle[0]!
  const limit = haystack.byteLength - needle.byteLength
  outer: for (let i = 0; i <= limit; i++) {
    if (haystack[i] !== first) continue
    for (let j = 1; j < needle.byteLength; j++) {
      if (haystack[i + j] !== needle[j]) continue outer
    }
    return i
  }
  return -1
}

/**
 * OLE2 Compound File Binary(D0 CF 11 E0...)가 암호화된 엑셀(EncryptedPackage/EncryptionInfo)인지
 * 아니면 구형 .xls 파일인지 판별한다.
 */
export function classifyOle2File(bytes: Uint8Array): ImportParseError {
  const encryptedMarkers = [
    'EncryptedPackage',
    'EncryptionInfo',
    'DRMContent',
    'VelvetSweatshop',
    '\x06DataSpaces',
  ]
  for (const marker of encryptedMarkers) {
    if (containsAsciiOrUtf16LeToken(bytes, marker)) {
      return makeImportError(
        'encrypted_workbook',
        '암호가 걸린 엑셀 파일은 바로 가져올 수 없어요.',
        ENCRYPTED_WORKBOOK_GUIDANCE,
      )
    }
  }
  return makeImportError(
    'unsupported_file_type',
    '구형 엑셀(.xls) 파일은 지원하지 않아요. .xlsx 또는 .csv 파일로 저장해 주세요.',
  )
}

/**
 * HTML 테이블 위장 파일인지 확인한다 (.xls/.xlsx/.csv로 저장된 웹 화면 내보내기 등).
 */
export function looksLikeDisguisedHtmlOrXml(textPrefix: string): boolean {
  const trimmed = textPrefix.replace(/^\uFEFF/, '').trimStart().slice(0, 512)
  return /^<(?:!DOCTYPE\s+html\b|html\b|head\b|body\b|table\b|meta\b|script\b|style\b|\?xml\b)/i.test(
    trimmed,
  )
}

/**
 * ZIP 항목 경로가 안전한 상대 경로인지 확인한다.
 */
export function isUnsafeZipPath(entryName: string): boolean {
  if (entryName.length === 0 || entryName.length > 512) return true
  if (entryName.includes('\0') || entryName.includes('\\')) return true
  if (entryName.startsWith('/') || entryName.includes('//')) return true
  if (/^[a-zA-Z]:/.test(entryName)) return true
  const segments = entryName.split('/')
  for (const seg of segments) {
    if (seg === '..' || seg === '.') return true
  }
  return false
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: false })

function isEncryptedZipFlagOrMethod(flags: number, method: number): boolean {
  // Bit 0: traditional/PKWARE encryption, Bit 6: strong encryption, Method 99: WinZip AE
  return (flags & 0x0001) !== 0 || (flags & 0x0040) !== 0 || method === 99
}

/**
 * ZIP 파일의 첫 Local File Header 및 끝부분 Central Directory를 스캔해
 * 암호화 비트, 경로 탈출, 중복 경로, 항목 수 상한을 사전 확인한다.
 */
function preScanZipHeaders(bytes: Uint8Array): ImportParseError | null {
  if (bytes.byteLength < 30 || !startsWithBytes(bytes, ZIP_LFH_MAGIC)) {
    return makeImportError(
      'unsupported_file_type',
      '유효한 .xlsx(ZIP/OOXML) 파일 구조가 아니에요.',
    )
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const firstFlags = view.getUint16(6, true)
  const firstMethod = view.getUint16(8, true)
  if (isEncryptedZipFlagOrMethod(firstFlags, firstMethod)) {
    return makeImportError(
      'encrypted_workbook',
      '암호가 걸린 압축/엑셀 항목은 가져올 수 없어요.',
      ENCRYPTED_WORKBOOK_GUIDANCE,
    )
  }

  // End of Central Directory (0x06054b50) 탐색 (뒤에서 최대 65557바이트)
  const minEocdOffset = Math.max(0, bytes.byteLength - 65_557)
  let eocdOffset = -1
  for (let i = bytes.byteLength - 22; i >= minEocdOffset; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      eocdOffset = i
      break
    }
  }

  if (eocdOffset === -1) {
    return makeImportError(
      'unsupported_file_type',
      '손상되었거나 지원하지 않는 ZIP 파일 구조예요.',
    )
  }

  const totalCdEntries = view.getUint16(eocdOffset + 10, true)
  const cdSize = view.getUint32(eocdOffset + 12, true)
  const cdOffset = view.getUint32(eocdOffset + 16, true)

  if (totalCdEntries > IMPORT_LIMITS.MAX_ZIP_ENTRIES) {
    return makeImportError(
      'zip_too_many_entries',
      `압축 파일 내부 항목 수가 ${IMPORT_LIMITS.MAX_ZIP_ENTRIES.toLocaleString('en-US')}개 상한을 초과했어요.`,
    )
  }

  if (cdOffset + cdSize > bytes.byteLength) {
    return makeImportError(
      'unsupported_file_type',
      '손상된 ZIP 중앙 디렉터리 구조예요.',
    )
  }

  const seenCdPaths = new Set<string>()
  let cursor = cdOffset
  let cdCount = 0

  while (cursor + 46 <= cdOffset + cdSize && cdCount < totalCdEntries) {
    const sig = view.getUint32(cursor, true)
    if (sig !== 0x02014b50) {
      break
    }
    const flags = view.getUint16(cursor + 8, true)
    const method = view.getUint16(cursor + 10, true)
    if (isEncryptedZipFlagOrMethod(flags, method)) {
      return makeImportError(
        'encrypted_workbook',
        '암호가 걸린 엑셀/ZIP 항목은 가져올 수 없어요.',
        ENCRYPTED_WORKBOOK_GUIDANCE,
      )
    }

    const nameLen = view.getUint16(cursor + 28, true)
    const extraLen = view.getUint16(cursor + 30, true)
    const commentLen = view.getUint16(cursor + 32, true)
    const lfhOffset = view.getUint32(cursor + 42, true)

    if (cursor + 46 + nameLen > bytes.byteLength) {
      return makeImportError('unsupported_file_type', '손상된 ZIP 항목 헤더예요.')
    }

    // 해당 Local File Header의 암호화 플래그도 교차 확인
    if (lfhOffset + 30 <= bytes.byteLength && view.getUint32(lfhOffset, true) === 0x04034b50) {
      const lfhFlags = view.getUint16(lfhOffset + 6, true)
      const lfhMethod = view.getUint16(lfhOffset + 8, true)
      if (isEncryptedZipFlagOrMethod(lfhFlags, lfhMethod)) {
        return makeImportError(
          'encrypted_workbook',
          '암호가 걸린 엑셀/ZIP 항목은 가져올 수 없어요.',
          ENCRYPTED_WORKBOOK_GUIDANCE,
        )
      }
    }

    const entryName = utf8Decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen))
    if (isUnsafeZipPath(entryName)) {
      return makeImportError(
        'zip_path_traversal',
        '압축 파일 내 허용되지 않는 경로(..)가 포함되어 있어요.',
      )
    }

    const lowerName = entryName.toLowerCase()
    if (seenCdPaths.has(lowerName)) {
      return makeImportError(
        'zip_duplicate_entry',
        '압축 파일 내 중복된 항목 경로가 포함되어 있어요.',
      )
    }
    seenCdPaths.add(lowerName)

    cdCount++
    cursor += 46 + nameLen + extraLen + commentLen
  }

  return null
}

function concatUint8Arrays(chunks: readonly Uint8Array[], totalLength: number): Uint8Array {
  if (chunks.length === 1) return chunks[0]!
  const out = new Uint8Array(totalLength)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

function countRegexMatches(text: string, regex: RegExp): number {
  let count = 0
  regex.lastIndex = 0
  while (regex.exec(text) !== null) {
    count++
  }
  return count
}

export interface XlsxZipScanSummary {
  entryCount: number
  totalUncompressedBytes: number
  xmlCellTagCount: number
  date1904FromXml: boolean
}

export type XlsxZipScanResult =
  | { ok: true; summary: XlsxZipScanSummary }
  | { ok: false; error: ImportParseError }

/**
 * fflate.Unzip을 사용해 1KiB 단위로 스트리밍 해제하면서:
 * - 항목 수(1,000개), 실제 총 해제량(25MiB), 단일 XML(10MiB), 제한 시간(10초)
 * - 경로 탈출(..), 중복 경로, 매크로(vbaProject.bin), 외부 링크(externalLinks), DTD/ENTITY(<!DOCTYPE, <!ENTITY)
 * - 시트 수(20개), 워크시트 XML 내 셀(<c>) 수(200,000개), 유효 OOXML 구조([Content_Types].xml, xl/workbook.xml)
 * 를 사전 검증한다.
 */
export function inspectAndScanXlsxZip(
  bytes: Uint8Array,
  checkDeadline: () => void,
): XlsxZipScanResult {
  const headerError = preScanZipHeaders(bytes)
  if (headerError) {
    return { ok: false, error: headerError }
  }

  let entryCount = 0
  let totalUncompressedBytes = 0
  let xmlCellTagCount = 0
  let hasContentTypes = false
  let hasWorkbookXml = false
  let date1904FromXml = false
  const seenPaths = new Set<string>()

  const unzipper = new Unzip((file) => {
    checkDeadline()
    entryCount++
    if (entryCount > IMPORT_LIMITS.MAX_ZIP_ENTRIES) {
      throw new SecurityAbortError(
        makeImportError(
          'zip_too_many_entries',
          `압축 파일 내부 항목 수가 ${IMPORT_LIMITS.MAX_ZIP_ENTRIES.toLocaleString('en-US')}개 상한을 초과했어요.`,
        ),
      )
    }

    const rawName = file.name
    if (isUnsafeZipPath(rawName)) {
      throw new SecurityAbortError(
        makeImportError(
          'zip_path_traversal',
          '압축 파일 내 허용되지 않는 경로(..)가 포함되어 있어요.',
        ),
      )
    }

    const lowerName = rawName.toLowerCase()
    if (seenPaths.has(lowerName)) {
      throw new SecurityAbortError(
        makeImportError(
          'zip_duplicate_entry',
          '압축 파일 내 중복된 항목 경로가 포함되어 있어요.',
        ),
      )
    }
    seenPaths.add(lowerName)

    if (
      lowerName.endsWith('vbaproject.bin') ||
      lowerName.includes('/vbaproject') ||
      lowerName.startsWith('xl/macrosheets/') ||
      lowerName.includes('vbadata.xml')
    ) {
      throw new SecurityAbortError(
        makeImportError(
          'macro_not_allowed',
          '매크로(vbaProject.bin)가 포함된 엑셀 파일은 가져올 수 없어요.',
        ),
      )
    }

    if (lowerName.includes('externallink')) {
      throw new SecurityAbortError(
        makeImportError(
          'external_links_not_allowed',
          '외부 참조 링크(externalLinks)가 포함된 엑셀 파일은 가져올 수 없어요.',
        ),
      )
    }

    if (
      lowerName === 'xl/workbook.bin' ||
      (lowerName.startsWith('xl/worksheets/') && lowerName.endsWith('.bin'))
    ) {
      throw new SecurityAbortError(
        makeImportError(
          'unsupported_file_type',
          '바이너리 엑셀(.xlsb) 형식은 지원하지 않아요.',
        ),
      )
    }

    const isXmlOrRels = lowerName.endsWith('.xml') || lowerName.endsWith('.rels')
    const xmlChunks: Uint8Array[] = []
    let entryUncompressedBytes = 0

    file.ondata = (err, chunk, final) => {
      if (err instanceof SecurityAbortError) {
        throw err
      }
      if (err instanceof Error && err.message === 'parse_timeout') {
        throw err
      }
      checkDeadline()
      if (err) {
        throw new SecurityAbortError(
          makeImportError(
            'unsupported_file_type',
            '압축 해제 중 손상된 데이터가 감지되었어요.',
          ),
        )
      }

      entryUncompressedBytes += chunk.byteLength
      totalUncompressedBytes += chunk.byteLength

      if (totalUncompressedBytes > IMPORT_LIMITS.MAX_TOTAL_UNCOMPRESSED_BYTES) {
        throw new SecurityAbortError(
          makeImportError(
            'zip_uncompressed_limit_exceeded',
            '압축을 푼 크기가 25MB를 넘어서 읽을 수 없어요.',
          ),
        )
      }

      if (isXmlOrRels && entryUncompressedBytes > IMPORT_LIMITS.MAX_SINGLE_XML_BYTES) {
        throw new SecurityAbortError(
          makeImportError(
            'xml_entry_too_large',
            '파일 안의 시트 하나가 10MB를 넘어서 읽을 수 없어요.',
          ),
        )
      }

      if (isXmlOrRels && chunk.byteLength > 0) {
        xmlChunks.push(chunk)
      }

      if (final && isXmlOrRels) {
        const xmlBytes = concatUint8Arrays(xmlChunks, entryUncompressedBytes)
        const xmlText = utf8Decoder.decode(xmlBytes)

        if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xmlText)) {
          throw new SecurityAbortError(
            makeImportError(
              'xml_dtd_not_allowed',
              'XML DTD 또는 ENTITY 선언이 포함된 파일은 가져올 수 없어요.',
            ),
          )
        }

        if (lowerName === '[content_types].xml') {
          hasContentTypes = true
          if (
            /<Override\b[^>]*ContentType\s*=\s*["'][^"']*(?:sheet\.macroEnabled|sheet\.binary\.macroEnabled)/i.test(
              xmlText,
            )
          ) {
            throw new SecurityAbortError(
              makeImportError(
                'unsupported_file_type',
                '.xlsm 또는 .xlsb 형식은 지원하지 않아요.',
              ),
            )
          }
          if (/<Override\b[^>]*vbaProject/i.test(xmlText)) {
            throw new SecurityAbortError(
              makeImportError(
                'macro_not_allowed',
                '매크로가 포함된 파일은 가져올 수 없어요.',
              ),
            )
          }
          if (/<Override\b[^>]*externalLink/i.test(xmlText)) {
            throw new SecurityAbortError(
              makeImportError(
                'external_links_not_allowed',
                '외부 링크가 포함된 파일은 가져올 수 없어요.',
              ),
            )
          }
        } else if (lowerName === 'xl/workbook.xml') {
          hasWorkbookXml = true
          if (/<(?:\w+:)?externalReferences?\b/i.test(xmlText)) {
            throw new SecurityAbortError(
              makeImportError(
                'external_links_not_allowed',
                '외부 참조 링크가 포함된 파일은 가져올 수 없어요.',
              ),
            )
          }
          const sheetCount = countRegexMatches(xmlText, /<(?:\w+:)?sheet(?=[\s/>])/g)
          if (sheetCount > IMPORT_LIMITS.MAX_SHEETS) {
            throw new SecurityAbortError(
              makeImportError(
                'too_many_sheets',
                `시트 수가 ${IMPORT_LIMITS.MAX_SHEETS}개 상한을 초과했어요.`,
              ),
            )
          }
          if (/\bdate1904\s*=\s*["'](?:1|true)["']/i.test(xmlText)) {
            date1904FromXml = true
          }
        } else if (lowerName.endsWith('.rels')) {
          if (/relationships\/externalLink/i.test(xmlText)) {
            throw new SecurityAbortError(
              makeImportError(
                'external_links_not_allowed',
                '외부 참조 링크가 포함된 파일은 가져올 수 없어요.',
              ),
            )
          }
          if (/relationships\/vbaProject/i.test(xmlText)) {
            throw new SecurityAbortError(
              makeImportError(
                'macro_not_allowed',
                '매크로가 포함된 파일은 가져올 수 없어요.',
              ),
            )
          }
        } else if (lowerName.startsWith('xl/worksheets/') && lowerName.endsWith('.xml')) {
          xmlCellTagCount += countRegexMatches(xmlText, /<(?:\w+:)?c(?=[\s/>])/g)
          if (xmlCellTagCount > IMPORT_LIMITS.MAX_TOTAL_CELLS) {
            throw new SecurityAbortError(
              makeImportError(
                'too_many_cells',
                `전체 셀 수가 ${IMPORT_LIMITS.MAX_TOTAL_CELLS.toLocaleString('en-US')}개 상한을 초과했어요.`,
              ),
            )
          }
        }
      }
    }

    file.start()
  })

  unzipper.register(UnzipPassThrough)
  unzipper.register(UnzipInflate)

  try {
    const chunkSize = 1024
    for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
      checkDeadline()
      const end = Math.min(offset + chunkSize, bytes.byteLength)
      unzipper.push(bytes.subarray(offset, end), end >= bytes.byteLength)
    }
  } catch (error: unknown) {
    if (error instanceof SecurityAbortError) {
      return { ok: false, error: error.parseError }
    }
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
        '유효한 .xlsx 압축 파일 구조가 아니에요.',
      ),
    }
  }

  if (!hasContentTypes || !hasWorkbookXml) {
    return {
      ok: false,
      error: makeImportError(
        'unsupported_file_type',
        '유효한 .xlsx 통합문서 구조([Content_Types].xml, xl/workbook.xml)가 없는 ZIP 파일이에요.',
      ),
    }
  }

  return {
    ok: true,
    summary: {
      entryCount,
      totalUncompressedBytes,
      xmlCellTagCount,
      date1904FromXml,
    },
  }
}
