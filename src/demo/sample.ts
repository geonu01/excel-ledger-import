import type { LedgerTransaction, TransactionType, Won } from '../import/index.ts'
import sampleFile from './sample.xlsx?inline'
import sampleRows from './sample-rows.json'

export const SAMPLE_FILE_NAME = '12월 거래내역.xlsx'
export const SAMPLE_MONTH = '2026-12'
export const MONTHLY_BUDGET: Won = 2_000_000

/** 파일을 열기 전에도 왼쪽 표에 예시 내용을 보여 준다. sample.xlsx와 같은지는 테스트가 확인한다. */
export const SAMPLE_CELLS: string[][] = sampleRows.map((row) =>
  row.map((value) => (typeof value === 'number' ? value.toLocaleString('en-US') : value)),
)

/** 예시 파일은 화면 코드 안에 들어 있어 따로 내려받지 않는다. */
export function sampleBytes(): Uint8Array {
  return Uint8Array.from(atob(sampleFile.slice(sampleFile.indexOf(',') + 1)), (char) =>
    char.charCodeAt(0),
  )
}

export const ACCOUNTS = [
  { id: 'cash', name: '현금' },
  { id: 'living', name: '생활비 통장' },
  { id: 'card', name: '카드' },
] as const

type Entry = [date: string, description: string, amount: Won, account: string, type?: TransactionType]

/** 가계부에 이미 적혀 있는 가짜 거래. 12월 지출 합계는 1,678,440원이다. */
const ENTRIES: Entry[] = [
  ['25', '점심', 14_800, 'cash'],
  ['25', '동네 마트', 32_400, 'cash'],
  ['25', '버스', 1_500, 'card'],
  ['24', '저녁 외식', 58_000, 'card'],
  ['23', '장보기', 87_600, 'card'],
  ['22', '인터넷 요금', 33_000, 'living'],
  ['20', '월급', 3_200_000, 'living', 'income'],
  ['20', '관리비', 186_000, 'living'],
  ['19', '병원', 24_500, 'card'],
  ['18', '책 구입', 42_000, 'card'],
  ['16', '배달 음식', 31_900, 'card'],
  ['14', '장보기', 104_200, 'card'],
  ['12', '휴대폰 요금', 59_000, 'living'],
  ['11', '영화', 30_000, 'card'],
  ['10', '겨울 외투', 189_000, 'card'],
  ['08', '주말 외식', 96_000, 'card'],
  ['06', '가스 요금', 38_540, 'living'],
  ['05', '월세', 650_000, 'living'],
]

export const SAMPLE_LEDGER: LedgerTransaction[] = ENTRIES.map(
  ([day, description, amount, accountId, type = 'expense'], index) => ({
    id: `sample-${index + 1}`,
    type,
    amount,
    occurredOn: `${SAMPLE_MONTH}-${day}`,
    accountId,
    toAccountId: null,
    description,
    memo: '',
    createdAt: `${SAMPLE_MONTH}-${day}T03:00:00.000Z`,
    deletedAt: null,
  }),
)
