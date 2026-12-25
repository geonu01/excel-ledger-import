import { expect, it } from 'vitest'
import { mapSheetRows } from '../import/index.ts'
import { parseImportFile } from '../import/fileParser.ts'
import type { ParsedImportWorkbook, TransactionType } from '../import/index.ts'
import { applyChange, guessMapping, openQuestions, splitByColumn, type Mapping } from './mapping.ts'

function open(...lines: string[]): ParsedImportWorkbook {
  const result = parseImportFile(new TextEncoder().encode(lines.join('\n')), { fileName: 'a.csv' })
  if (!result.ok) throw new Error(result.error.message)
  return result.data
}
const typesOf = ({ sheet }: ParsedImportWorkbook, mapping: Mapping) =>
  mapSheetRows(sheet, mapping, { defaultAccountId: 'cash' }).map((row) =>
    row.status === 'ready' ? row.transaction.type : '오류',
  )

const MIXED = '지출과 수입이 섞인 것 같아요. 어느 열로 나눌지 골라 주세요.'
const SIGN = '금액이 쓴 돈인지 받은 돈인지 골라 주세요.'
const BLANK = '구분이 빈칸인 줄의 뜻을 골라 주세요.'
const meaning = (word: string) => `구분에 적힌 "${word}"의 뜻을 골라 주세요.`

/** 열마다 마트(지출), 급여(수입), 약국(지출) 줄에 적힌 말이다. */
const WORDS = {
  '지출·수입': ['지출', '수입', '지출'],
  '지로·펌뱅킹': ['지로출금', '펌뱅킹입금', '자동출금'],
  '수입만 표시': ['', '수입', ''],
  '지출만 표시': ['지출', '', '지출'],
  '승인·취소': ['승인', '취소', '승인'],
  대출금: ['출금', '대출금', '출금'],
  분류: ['식비', '급여', '의료'],
} as const
const TITLES = ['수입/지출', '입·출금 구분', '구분', '거래구분', '상태', '처리', '']
const AMOUNTS = ['금액', '이용금액', '결제금액', '지출（원）']
const TRUTH: TransactionType[] = ['expense', 'income', 'expense']

/** 구분 열을 쓰겠다고 하고 말의 뜻을 사실대로 고른다. 한 가지 답을 모든 줄에 적용하는 물음은 나오면 안 된다. */
function answerTruthfully({ sheet }: ParsedImportWorkbook, words: readonly string[]): Mapping {
  let mapping = guessMapping({ sheet } as ParsedImportWorkbook)
  for (let question; (question = openQuestions(sheet, mapping)[0]); ) {
    const row = words.findIndex((word) => question === (word ? meaning(word) : BLANK))
    if (question !== MIXED && row < 0) throw new Error(question)
    mapping = applyChange(
      sheet,
      mapping,
      question === MIXED
        ? splitByColumn(mapping, 1)
        : { directionValues: { ...mapping.directionValues, [words[row]!]: TRUTH[row]! } },
    )
  }
  return mapping
}

it.each(Object.entries(WORDS))('구분이 %s인 파일은 제목이 무엇이든 수입과 지출이 바뀌지 않는다', (_, words) => {
  for (const title of TITLES)
    for (const amount of AMOUNTS) {
      const book = open(
        `날짜,${title},가맹점,${amount}`,
        `2026-12-01,${words[0]},마트,30000`,
        `2026-12-02,${words[1]},급여,3000000`,
        `2026-12-03,${words[2]},약국,8000`,
      )
      const mapping = answerTruthfully(book, words)
      expect(typesOf(book, mapping), `${title} / ${amount}`).toEqual(TRUTH)
    }
})

it('구분이 지출인데 부호가 다른 지출과 반대인 줄은 오류로 알린다', () => {
  const book = open(
    '날짜,구분,내용,금액',
    ...['지출,마트,-30000', '지출,환불,5000', '수입,급여,3000000'].map((rest) => `2026-12-01,${rest}`),
  )
  expect(typesOf(book, guessMapping(book))).toEqual(['expense', '오류', 'income'])
})

it('나누지 않겠다고 하면 한 가지로 정하는 물음으로 이어진다', () => {
  const book = open('날짜,처리,내용,금액', '2026-12-01,지출,마트,30000', '2026-12-02,수입,급여,3000000')
  const guessed = guessMapping(book)
  expect(openQuestions(book.sheet, guessed)).toEqual([MIXED])
  const ignored = applyChange(book.sheet, guessed, { ignoredDirection: 1 })
  expect(openQuestions(book.sheet, ignored)).toEqual([SIGN])
  const answered = applyChange(book.sheet, ignored, { expenseSign: 'positive' })
  expect(openQuestions(book.sheet, answered)).toEqual([])
  expect(typesOf(book, answered)).toEqual(['expense', 'expense'])
})

it('쓴 돈이라고 답했는데 다른 열에 모두 입금으로 적혀 있으면 다시 묻는다', () => {
  const book = open('날짜,처리,내용,금액', '2026-12-01,입금,가,30000', '2026-12-02,입금,나,5000')
  const guessed = guessMapping(book)
  expect(openQuestions(book.sheet, guessed)).toEqual([SIGN])
  const wrong = applyChange(book.sheet, guessed, { expenseSign: 'positive' })
  expect(openQuestions(book.sheet, wrong)).toEqual([MIXED])
  const right = applyChange(book.sheet, guessed, { expenseSign: 'negative' })
  expect(openQuestions(book.sheet, right)).toEqual([])
})

it('나누기로 한 열이 내용으로 잡혀 있었으면 내용 열을 다시 묻는다', () => {
  const book = open('날짜,내용,상세,금액', '2026-12-01,지출,마트,30000', '2026-12-02,수입,급여,3000000')
  const guessed = guessMapping(book)
  const split = applyChange(book.sheet, guessed, splitByColumn(guessed, 1))
  expect(openQuestions(book.sheet, split)).toEqual(['내용 열을 선택해 주세요.'])
})

it('물음이 여럿이면 화면에 놓인 순서대로 모두 센다', () => {
  const book = open('날짜,제목,구분,금액', '12/28,가,대출금,1000', '2/3,나,이체,2000')
  const mapping = guessMapping(book)
  expect(openQuestions(book.sheet, mapping)).toEqual([
    '날짜에 연도가 없는데 해를 넘긴 것 같아요. 모두 같은 해인지 골라 주세요.',
    meaning('대출금'),
    '내용 열을 선택해 주세요.',
    '이체한 돈을 받은 계좌를 골라 주세요.',
  ])
})
