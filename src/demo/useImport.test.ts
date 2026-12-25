import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { utils, write } from 'xlsx'
import { readAmount } from '../import/columns.ts'
import { distinctValues, type ImportField, type TransactionType } from '../import/index.ts'
import { ImportPanel } from './ImportPanel.tsx'
import { isYear, splitByColumn, type Mapping } from './mapping.ts'
import { ACCOUNTS } from './sample.ts'
import { useImport } from './useImport.ts'

/** 브라우저 없이 useImport를 단추 누르듯 부르기 위한 상태 저장소. 화면을 그릴 때는 진짜 React를 쓴다. */
const store = vi.hoisted(() => ({ slots: [] as unknown[], next: 0, active: false }))
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  const slot = <T>(make: () => T): [number, T] => {
    const index = store.next++
    if (!(index in store.slots)) store.slots[index] = make()
    return [index, store.slots[index] as T]
  }
  return {
    ...react,
    useState: (initial: unknown) => {
      if (!store.active) return react.useState(initial)
      const [index, value] = slot(() => (typeof initial === 'function' ? initial() : initial))
      const set = (next: unknown) =>
        void (store.slots[index] = typeof next === 'function' ? next(store.slots[index]) : next)
      return [value, set]
    },
    useRef: (current: unknown) =>
      store.active ? slot(() => ({ current }))[1] : react.useRef(current),
    useMemo: (make: () => unknown, deps: unknown[]) =>
      store.active ? make() : react.useMemo(make, deps),
    useEffect: (run: () => void, deps: unknown[]) => {
      if (!store.active) react.useEffect(run, deps)
    },
  }
})
vi.mock('../import/importClient.ts', async () => {
  const { parseImportFile } = await import('../import/fileParser.ts')
  return { runImportWorkerJob: async (...args: Parameters<typeof parseImportFile>) => parseImportFile(...args) }
})
beforeEach(() => void (store.slots = []))

const useStore = (active: boolean) => void Object.assign(store, { next: 0, active })
function useNow() {
  useStore(true)
  const state = useImport()
  useStore(false)
  return state
}
const now = useNow
const change = (next: Partial<Mapping>) => now().changeMapping(next)
const html = () =>
  renderToStaticMarkup(createElement(ImportPanel, { state: now(), activeRow: null, onActiveRow() {} }))

async function open(data: string | Uint8Array, name = 'a.csv') {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
  await now().openFile(new File([bytes as Uint8Array<ArrayBuffer>], name))
  now().setStep('mapping')
}
async function preview() {
  await now().checkRows()
  expect(now().mappingError).toBe('')
}
const rows = () =>
  now().rows.map((row) =>
    row.status === 'invalid'
      ? `${row.rowNumber} 오류`
      : `${row.rowNumber} ${row.transaction.type} ${row.transaction.amount}`,
  )
/** 화면에 체크된 줄 */
const checked = () =>
  [...html().matchAll(/<input[^>]*type="checkbox"[^>]*>/g)].flatMap(([tag]) =>
    /checked/.test(tag) ? [Number(/aria-label="(\d+)행/.exec(tag)![1])] : [],
  )
/** 단추의 건수, 체크 표시, 실제로 등록한 줄이 같은지 보며 등록한다. */
function register() {
  const marked = checked()
  expect(html()).toContain(`선택한 ${marked.length}건 등록하기`)
  const before = now().ledger.length
  now().register()
  expect([...now().saved]).toEqual(marked)
  expect(now().ledger.length).toBe(before + marked.length)
  return marked
}

const PAYMENT = `결제일시,가맹점,이용금액,할인금액,결제금액,상태
2026-12-01 10:00,마트,30000,1000,29000,결제완료
2026-12-02 10:00,옷가게,20000,2000,18000,결제취소`
const answerStatus = () =>
  change({
    directionValues: { ...now().mapping!.directionValues, 결제완료: 'expense', 결제취소: 'income' },
  })

it('열로 나누겠다고 답해도 읽고 있던 금액 열은 바뀌지 않는다', async () => {
  await open(PAYMENT)
  change(splitByColumn(now().mapping!, now().unusedDirection!.column))
  answerStatus()
  await preview()
  expect(rows()).toEqual(['2 expense 29000', '3 income 18000'])
})

it('금액이 적힌 방식만 바꿔도 읽고 있던 금액 열은 바뀌지 않는다', async () => {
  await open(PAYMENT)
  change({ amountMode: 'direction' })
  expect(now().mapping!.columns.amount).toBe(4)
  change({ columns: { ...now().mapping!.columns, amount: 3 } })
  // 두 열 방식에 잠깐 다녀와도 직접 고른 열을 읽는다.
  change({ amountMode: 'separate_columns' })
  change({ amountMode: 'signed' })
  expect(now().mapping!.columns.amount).toBe(3)
})

const TWO = '날짜,내용,금액\n2026-12-01,점심,-8000\n2026-12-02,커피,-3000'

it('직접 뺀 줄은 열을 다시 맞추고 와도 빠져 있다', async () => {
  await open(TWO)
  await preview()
  now().toggleRow(2, false)
  now().setStep('mapping')
  change({ accountId: 'card' })
  await preview()
  expect(checked()).toEqual([3])
  now().setStep('mapping')
  await preview()
  expect(register()).toEqual([3])
})

it('일부러 체크한 중복 줄도 그대로이고, 등록한 뒤 같은 파일을 다시 넣으면 처음부터 본다', async () => {
  await open('날짜,내용,금액\n2026-12-25,점심,-14800\n2026-12-26,커피,-3000')
  await preview()
  expect(checked()).toEqual([3])
  now().toggleRow(2, true)
  now().setStep('mapping')
  await preview()
  expect(register()).toEqual([2, 3])
  await now().checkSameFileAgain()
  expect(checked()).toEqual([])
})

it('처음 상태로 되돌린 체크는 직접 바꾼 것으로 보지 않는다', async () => {
  await open('날짜,내용,금액\n2026-12-25,점심,-14800')
  change({ accountId: 'card' })
  await preview()
  now().toggleRow(2, false)
  now().toggleRow(2, true)
  now().setStep('mapping')
  // 이 계좌에는 같은 거래가 이미 있다.
  change({ accountId: 'cash' })
  await preview()
  expect(checked()).toEqual([])
})

it('돌아온 뒤 오류가 된 줄은 체크할 수 없고, 오류가 풀리면 고른 대로 돌아온다', async () => {
  await open('날짜,내용,출금,비고\n2026-12-25,점심,14800,\n2026-12-26,커피,3000,3000')
  await preview()
  now().toggleRow(2, true)
  now().setStep('mapping')
  const columns = now().mapping!.columns
  change({ columns: { ...columns, expense: 3 } })
  await preview()
  now().toggleRow(2, true)
  expect(rows()).toEqual(['2 오류', '3 expense 3000'])
  expect(checked()).toEqual([3])
  now().setStep('mapping')
  change({ columns })
  await preview()
  expect(register()).toEqual([2, 3])
})

it('다른 시트나 다른 파일을 고르면 체크를 처음부터 다시 한다', async () => {
  const book = utils.book_new()
  for (const name of ['가', '나'])
    utils.book_append_sheet(
      book,
      utils.aoa_to_sheet([['날짜', '내용', '금액'], ['2026-12-01', name, -8000], ['2026-12-02', name, -3000]]),
      name,
    )
  await open(new Uint8Array(write(book, { type: 'array', bookType: 'xlsx' })), 'a.xlsx')
  await preview()
  now().toggleRow(2, false)
  await now().reopen({ sheetName: '나' })
  await preview()
  expect(checked()).toEqual([2, 3])
  now().toggleRow(2, false)
  await open(TWO)
  await preview()
  expect(checked()).toEqual([2, 3])
})

it('계좌를 골라야 하는 이름은 물음으로 세고, 고르기 전에는 넘어가지 않는다', async () => {
  await open(
    '이용일,카드번호,가맹점,이용금액\n2026-12-01,1234,점심,8000\n2026-12-02,,커피,3000\n2026-12-03,현금,빵,2000\n,합계,,13000',
  )
  expect(now().questions).toEqual([
    `"1234" 거래를 넣을 계좌를 골라 주세요. 나눌 필요가 없으면 계좌 열을 '선택 안 함'으로 바꾸세요.`,
    `계좌가 빈칸인 거래를 넣을 계좌를 골라 주세요. 나눌 필요가 없으면 계좌 열을 '선택 안 함'으로 바꾸세요.`,
  ])
  expect(html().match(/data-ask/g)).toHaveLength(2)
  await now().checkRows()
  expect(now().step).toBe('mapping')
  change({ accountNames: { ...now().mapping!.accountNames, 1234: 'card', '': 'living' } })
  await preview()
  expect(rows()).toEqual(['2 expense 8000', '3 expense 3000', '4 expense 2000', '5 오류'])
})

it('연도가 없어서 묻는다는 이유를 물음에 적는다', async () => {
  await open('날짜,내용,출금\n11/30,카페,32000\n1/2,분식집,4500')
  expect(html()).toContain('날짜에 연도가 없어요. 모두 같은 해의 거래인가요?')
})

/** 물음이 여럿 나오는 파일. 정답이 아니라, 답하지 않은 것이 그대로인지를 본다. */
const FILES = {
  '결제 명세': PAYMENT,
  '할부와 비고': `이용일,가맹점,이용금액,할부개월,결제금액,비고
2026-12-01,가전,1200000,12,100000,
2026-12-02,옷,50000,,50000,취소
2026-12-03,약국,8000,,8000,`,
  '연도 없는 장부': `날짜,구분,내용,금액,메모
11/30,출금,마트,30000,가
1/2,대출금,생활 자금,1000000,나
1/3,,약국,8000,다
1/4,이체,저축,50000,라`,
  '카드번호와 외화': `이용일,결제일,카드번호,가맹점,이용금액(US$),이용금액(원),상태
2026-12-01,2027-01-14,1234,SHOP,30,43200,정상
2026-12-02,2027-01-14,,마트,20,28000,취소
2026-12-25,2027-01-14,현금,점심,10,14800,정상`,
  '입금·출금 두 열': `날짜,적요,출금액,입금액,잔액,계좌
2026-12-01,마트,3000,,97000,카드
2026-12-02,급여,,2500000,2597000,급여 통장
2026-12-25,점심,14800,,2582200,현금`,
  '구분이 둘': `날짜,구분,유형,내용,금액,이용금액
2026-12-01,승인,지출,마트,30000,31000
2026-12-02,취소,수입,급여,-20000,21000
2026-12-25,승인,지출,점심,14800,14800`,
}

const SEEDS = 10
/** 같은 씨앗이면 같은 순서가 나온다. */
function randomFrom(seed: number) {
  let state = seed
  return (count: number) => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0
    return ((state ^ (state >>> 13)) >>> 0) % count
  }
}

interface Move {
  name: string
  /** 이 답이 풀어 주는 물음 */
  answers: RegExp
  /** 이 답이 바꿔도 되는 것. 적히지 않은 것이 바뀌면 안 된다. */
  may: readonly string[]
  to: Partial<Mapping>
}

/** 지금 화면에서 고를 수 있는 답 */
function moves(random: (count: number) => number): Move[] {
  const { workbook, unusedDirection } = now()
  const mapping = now().mapping!
  const { columns, amountMode, headerRow } = mapping
  const { sheet } = workbook!
  const anyColumn = () => random(sheet.columnCount)
  const anyAccount = () => ACCOUNTS[random(ACCOUNTS.length)]!.id
  const separate = amountMode === 'separate_columns'
  const pick = (field: ImportField, answers: RegExp, may: string[] = []): Move => ({
    name: `${field} 열`,
    answers,
    may: [field, ...may],
    to: { columns: { ...columns, [field]: anyColumn() } },
  })
  const list: Move[] = [
    pick('date', /날짜 열/, ['baseYear', 'sameYear']),
    pick('description', /내용 열/),
    pick('memo', /없음/),
    pick('account', /없음/, ['accountNames']),
    ...(separate
      ? [pick('expense', /출금 열/, ['돈']), pick('income', /입금 열/, ['돈'])]
      : [pick('amount', /금액 열/, ['돈', 'expenseSign'])]),
    ...(amountMode === 'direction' ? [pick('direction', /구분 열/, ['directionValues'])] : []),
    { name: '연도', answers: /몇 년도/, may: ['baseYear'], to: { baseYear: 2020 + random(6) } },
    { name: '같은 해', answers: /같은 해|해가 바뀌는/, may: ['sameYear'], to: { sameYear: random(4) > 0 } },
    { name: '계좌', answers: /없음/, may: ['accountId'], to: { accountId: anyAccount() } },
    { name: '받은 계좌', answers: /받은 계좌/, may: ['toAccountId'], to: { toAccountId: anyAccount() } },
    {
      name: '쓴 돈',
      answers: /쓴 돈인지/,
      may: ['expenseSign'],
      to: { expenseSign: random(2) ? 'positive' : 'negative' },
    },
  ]
  if (columns.account !== undefined) {
    const { account, ...rest } = columns
    list.push({ name: '계좌 열 비움', answers: /없음/, may: ['account', 'accountNames'], to: { columns: rest } })
    for (const name of [...distinctValues(sheet, headerRow, account), ''])
      list.push({
        name: `"${name}" 계좌`,
        answers: name ? new RegExp(`"${name}" 거래`) : /계좌가 빈칸/,
        may: ['accountNames'],
        to: { accountNames: { ...mapping.accountNames, [name]: anyAccount() } },
      })
  }
  for (const mode of ['signed', 'direction', 'separate_columns'] as const)
    if (mode !== amountMode)
      list.push({ name: mode, answers: /없음/, may: ['amountMode', 'expenseSign'], to: { amountMode: mode } })
  if (amountMode === 'direction')
    for (const word of [...distinctValues(sheet, headerRow, columns.direction), ''])
      list.push({
        name: `"${word}" 뜻`,
        answers: word ? new RegExp(`"${word}"의 뜻`) : /구분이 빈칸/,
        may: ['directionValues'],
        to: {
          directionValues: {
            ...mapping.directionValues,
            [word]: (['expense', 'income', 'transfer'] as TransactionType[])[random(3)]!,
          },
        },
      })
  if (unusedDirection) {
    const { column } = unusedDirection
    const taken = (['description', 'memo'] as const).filter((field) => columns[field] === column)
    list.push(
      {
        name: '열로 나누기',
        answers: /어느 열로/,
        may: ['amountMode', 'direction', 'directionValues', 'expenseSign', ...taken],
        to: splitByColumn(mapping, column),
      },
      { name: '나누지 않기', answers: /어느 열로/, may: ['ignoredDirection'], to: { ignoredDirection: column } },
    )
  }
  return list
}

/** 지금 금액을 읽는 열 */
const moneyColumns = ({ amountMode, columns }: Mapping) =>
  (amountMode === 'separate_columns' ? [columns.expense, columns.income] : [columns.amount]).filter(
    (column) => column !== undefined,
  )

/** 답을 바꾸면 안 되는 것까지 바뀌었는지 비교할 값 */
function answersOf(mapping: Mapping) {
  const { columns, ...rest } = mapping
  const { date, description, memo, account, direction } = columns
  return { ...rest, date, description, memo, account, direction }
}

it.each(Object.entries(FILES))(
  '%s: 어떤 순서로 답하고 미리보기를 오가도 묻지 않은 것은 바뀌지 않고, 고른 줄만 등록된다',
  async (_, csv) => {
    let previews = 0
    let returns = 0
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      store.slots = []
      const random = randomFrom(seed * 7919)
      await open(csv)
      const chosen = new Map<number, boolean>()
      const path: string[] = [`씨앗 ${seed}`]
      for (let turn = 0; turn < 40; turn += 1) {
        const { questions, mapping: before } = now()
        const where = () => path.join(' → ')
        expect(html().match(/data-ask/g)?.length ?? 0, where()).toBe(questions.length)

        const all = moves(random)
        const useful = all.filter(({ answers }) => questions[0] && answers.test(questions[0]))
        if (questions.length > 0 || random(3) === 0) {
          const from = useful.length > 0 && random(5) > 0 ? useful : all
          const move = from[random(from.length)]!
          path.push(move.name)
          change(move.to)
          const after = now().mapping!
          const others = (mapping: Mapping) =>
            Object.fromEntries(Object.entries(answersOf(mapping)).filter(([key]) => !move.may.includes(key)))
          expect(others(after), where()).toEqual(others(before!))
          if (!move.may.includes('돈')) {
            const [was, is] = [moneyColumns(before!), moneyColumns(after)]
            // 한 열에서 두 열로 바꾸면 새로 물을 수 있다. 그 밖에는 읽던 열이 그대로여야 한다.
            if (was.length === 1 && is.length === 1) expect(is, where()).toEqual(was)
            else if (was.length === 1 && is.length === 0) expect(now().questions.join(), where()).toMatch(/입금 열/)
          }
          continue
        }

        await now().checkRows()
        if (now().step !== 'review') continue
        previews += 1
        path.push('미리보기')
        const defaults = new Map(
          now().rows.flatMap((row) => (row.status === 'invalid' ? [] : [[row.rowNumber, !row.isDuplicate]])),
        )
        const expected = () =>
          [...defaults].flatMap(([row, ready]) => ((chosen.get(row) ?? ready) ? [row] : []))
        expect(checked(), where()).toEqual(expected())

        const mapping = now().mapping!
        const { sheet } = now().workbook!
        for (const row of now().rows) {
          const cells = sheet.rows.find(({ rowNumber }) => rowNumber === row.rowNumber)!.cells
          const amounts = moneyColumns(mapping).map((column) => Math.abs(readAmount(cells[column])))
          if (row.status === 'invalid') {
            // 계좌나 구분을 정하지 않은 것이 유일한 오류라면 미리 물었어야 한다.
            const unasked = Object.values(row.fields).every((message) => /정하지 않|계좌 이름이 비어/.test(message))
            expect(unasked, `${where()}: ${row.rowNumber}행`).toBe(false)
          } else {
            expect(amounts, where()).toContain(row.transaction.amount)
            if (!/^\d{4}/.test(cells[mapping.columns.date!]!.text)) expect(isYear(mapping.baseYear)).toBe(true)
          }
        }

        for (const row of defaults.keys()) {
          if (random(3) > 0) continue
          const include = !expected().includes(row)
          path.push(`${row}행 ${include ? '체크' : '뺌'}`)
          now().toggleRow(row, include)
          if (include === defaults.get(row)) chosen.delete(row)
          else chosen.set(row, include)
        }
        expect(checked(), where()).toEqual(expected())
        if (random(4) === 0) {
          if (checked().length > 0) register()
          break
        }
        returns += 1
        path.push('열 다시 맞추기')
        now().setStep('mapping')
      }
    }
    // 미리보기까지 가지 못한 검사는 아무것도 확인하지 않은 것이다.
    expect(previews).toBeGreaterThan(SEEDS)
    expect(returns).toBeGreaterThan(SEEDS / 2)
  },
  30_000,
)
