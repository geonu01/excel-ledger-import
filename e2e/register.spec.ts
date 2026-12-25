import { expect, test } from '@playwright/test'
import { budget, openCsv, preview, registerAll, runSample, tile } from './helpers.ts'

test('다시 넣은 파일에서 따로 결제했다고 체크한 줄은 단추에 적힌 만큼 등록된다', async ({ page }) => {
  await runSample(page)
  await registerAll(page, 6)
  await page.getByRole('button', { name: /같은 파일 다시/ }).click()
  await page.getByRole('checkbox', { name: /^9행 커피/ }).check()
  await registerAll(page, 1)
  await expect(budget(page)).toHaveText('241,660원 남음')
})

test('같은 파일을 다시 넣으면 모두 빠져 있고, 가계부를 유지한 채 다른 파일을 넣을 수 있다', async ({
  page,
}) => {
  await runSample(page)
  await registerAll(page, 6)
  await page.getByRole('button', { name: /같은 파일 다시/ }).click()
  await expect(tile(page, '등록할 줄')).toContainText('0건')
  await expect(tile(page, '중복·뺀 줄')).toContainText('7건')
  await expect(page.getByText('새로 등록할 거래가 없어요')).toBeVisible()
  await page.getByRole('button', { name: '다른 파일 넣기' }).click()
  await expect(page.getByText('가계부에 적힌 거래 24건')).toBeVisible()
  await page.getByRole('button', { name: '가계부를 처음 상태로 되돌리기' }).click()
  await expect(budget(page)).toHaveText('321,560원 남음')
})

test('오류를 고친 파일을 통째로 다시 넣으면 고친 줄만 등록 대상이다', async ({ page }) => {
  const header = '날짜,내용,출금'
  await page.goto('./')
  await openCsv(page, header, '2026-12-02,연필,1000', '2026-12-03,공책,미정')
  await preview(page)
  await registerAll(page, 1)
  await page.getByRole('button', { name: '다른 파일 넣기' }).click()
  await openCsv(page, header, '2026-12-02,연필,1000', '2026-12-03,공책,3000')
  await preview(page)
  await expect(page.getByRole('checkbox', { name: /연필/ })).not.toBeChecked()
  await expect(page.getByRole('checkbox', { name: /공책/ })).toBeChecked()
  await registerAll(page, 1)
})

test('단추를 두 번 눌러도 한 단계만 가고 한 번만 등록한다', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('button', { name: '예시 파일로 해 보기' }).dblclick()
  await expect(page.locator('[data-review-row]')).toHaveCount(8)
  await page.getByRole('button', { name: '열 다시 맞추기' }).dblclick()
  await expect(page.getByRole('button', { name: '다음: 미리보기' })).toBeVisible()
  await page.getByRole('button', { name: '다음: 미리보기' }).dblclick()
  await page.getByRole('button', { name: '선택한 6건 등록하기' }).dblclick()
  await expect(page.getByText('6건을 등록했어요')).toBeVisible()
  await expect(budget(page)).toHaveText('246,860원 남음')
})

test('요약 칸으로 골라 본 목록에서 체크해도 줄이 사라지지 않는다', async ({ page }) => {
  await runSample(page)
  await tile(page, '중복·뺀 줄').click()
  await expect(page.locator('[data-review-row]')).toHaveCount(1)
  await page.getByRole('checkbox', { name: /^2행 점심/ }).check()
  await expect(page.locator('[data-review-row]')).toHaveCount(1)
  await registerAll(page, 7)
})

test('카드 명세의 이용금액은 지출로 등록된다', async ({ page }) => {
  await page.goto('./')
  await openCsv(page, '이용일,가맹점,이용금액', '2026/12/05,동네 카페,32000.00', '2026-12-6,분식집,"₩4,500"')
  await preview(page)
  await expect(page.locator('[data-review-row="2"]')).toContainText('-32,000원')
  await registerAll(page, 2)
  await expect(budget(page)).toHaveText('285,060원 남음')
})

test('지출인지 수입인지 확실하지 않으면 고르기 전에는 넘어가지 않는다', async ({ page }) => {
  await page.goto('./')
  await openCsv(page, '날짜,내용,금액', '2026-12-05,동네 카페,32000')
  await expect(page.getByText('2행 동네 카페 32,000원')).toBeVisible()
  await preview(page)
  await expect(page.getByRole('alert')).toHaveText('금액이 쓴 돈인지 받은 돈인지 골라 주세요.')
  // 답하지 않은 질문으로 옮겨 가 있어 바로 고를 수 있다.
  await expect(page.getByRole('radio', { name: '쓴 돈 (지출)' })).toBeFocused()
  await expect(page.getByRole('radio', { name: '쓴 돈 (지출)' })).toBeInViewport()
  await page.getByRole('radio', { name: '쓴 돈 (지출)' }).check()
  await preview(page)
  await expect(page.locator('[data-review-row="2"]')).toContainText('-32,000원')
})

test("제목이 '수입/지출'인 열은 묻지 않고 구분으로 읽는다", async ({ page }) => {
  await page.goto('./')
  await openCsv(
    page,
    '날짜,수입/지출,내용,금액',
    '2026-12-01,지출,마트,30000',
    '2026-12-02,수입,급여,3000000',
  )
  await expect(page.locator('[data-ask]')).toHaveCount(0)
  await preview(page)
  await expect(page.locator('[data-review-row="2"]')).toContainText('-30,000원')
  await expect(page.locator('[data-review-row="3"]')).toContainText('+3,000,000원')
})

test('지출과 수입이 섞인 열이 따로 있으면 한 가지로 정하지 않고 그 열로 나눌지 묻는다', async ({ page }) => {
  await page.goto('./')
  await openCsv(
    page,
    '날짜,처리,내용,금액',
    '2026-12-01,지출,마트,30000',
    '2026-12-02,수입,급여,3000000',
  )
  const split = page.getByRole('radio', { name: 'B열로 나누기' })
  const sign = page.getByText('모든 줄에 적용돼요.')
  await expect(sign).toHaveCount(0)
  await preview(page)
  await expect(page.getByRole('alert')).toContainText('어느 열로 나눌지 골라 주세요.')
  await expect(split).toBeFocused()
  await page.getByRole('radio', { name: '나누지 않기' }).check()
  await expect(sign).toBeVisible()
  // 고르면 물음이 사라지므로 선택된 상태를 기다리지 않는다.
  await split.click()
  await expect(split).toHaveCount(0)
  await preview(page)
  await expect(page.locator('[data-review-row="2"]')).toContainText('-30,000원')
  await expect(page.locator('[data-review-row="3"]')).toContainText('+3,000,000원')
})

test('답할 물음이 몇 개인지 처음부터 보이고, 답할 때마다 줄어든다', async ({ page }) => {
  await page.goto('./')
  await openCsv(page, '날짜,구분,내용,금액', '12/5,대출금,생활 자금,100000', '12/7,충전,교통카드,20000', '12/8,출금,마트,3000')
  const left = (count: number) => page.getByText(`답할 물음 ${count}개`)
  await expect(left(3)).toBeInViewport()
  await expect(page.locator('[data-ask]')).toHaveCount(3)
  await page.getByLabel('몇 년도 거래인가요?').fill('2026')
  await expect(left(2)).toBeVisible()
  await page.getByLabel('"대출금"의 뜻').selectOption('수입')
  await page.getByLabel('"충전"의 뜻').selectOption('지출')
  await expect(page.locator('[data-ask]')).toHaveCount(0)
  await expect(page.getByText('답할 물음')).toHaveCount(0)
  await preview(page)
  await expect(page.locator('[data-review-row="2"]')).toContainText('+100,000원')
})

test('연도가 없는 날짜는 몇 년도인지 묻는다', async ({ page }) => {
  await page.goto('./')
  await openCsv(page, '날짜,내용,출금', '11/5,동네 카페,32000')
  await preview(page)
  await expect(page.getByRole('alert')).toHaveText('날짜에 연도가 없어요. 몇 년도 거래인지 적어 주세요.')
  await page.getByLabel('몇 년도 거래인가요?').fill('2026')
  await preview(page)
  await expect(page.locator('[data-review-row="2"]')).toContainText('2026-11-05')
})

test('해를 넘긴 것으로 보이는 파일은 모두 같은 해인지 먼저 묻는다', async ({ page }) => {
  await page.goto('./')
  await openCsv(page, '날짜,내용,출금', '11/30,동네 카페,32000', '1/2,분식집,4500')
  await expect(page.getByText('2행 11/30 다음에 3행 1/2')).toBeVisible()
  await preview(page)
  await expect(page.getByRole('alert')).toContainText('모두 같은 해인지 골라 주세요')
  await page.getByRole('radio', { name: '해가 바뀌어요' }).check()
  await preview(page)
  await expect(page.getByRole('alert')).toContainText('해가 바뀌는 파일은 연도가 있어야 해요')
  await page.getByRole('radio', { name: '모두 같은 해' }).check()
  await page.getByLabel('몇 년도 거래인가요?').fill('2026')
  await preview(page)
  await expect(page.locator('[data-review-row="3"]')).toContainText('2026-01-02')
})

test('뜻이 분명하지 않은 구분은 고르기 전에는 넘어가지 않는다', async ({ page }) => {
  await page.goto('./')
  await openCsv(page, '날짜,구분,금액,내용', '2026-12-05,대출금,100000,생활 자금')
  await preview(page)
  await expect(page.getByRole('alert')).toHaveText('구분에 적힌 "대출금"의 뜻을 골라 주세요.')
  await page.getByLabel('"대출금"의 뜻').selectOption('수입')
  await preview(page)
  await expect(page.locator('[data-review-row="2"]')).toContainText('+100,000원')
})

test('카드 취소는 수입으로 등록되고 쓴 돈이 줄지 않는다고 알린다', async ({ page }) => {
  await page.goto('./')
  await openCsv(
    page,
    '이용일,가맹점,이용금액',
    '2026-12-05,동네 카페,32000',
    '2026-12-06,분식집,4500',
    '2026-12-07,동네 카페,-32000',
  )
  await preview(page)
  await expect(page.getByText('취소·환불 1건은 수입으로 등록해요. 쓴 돈은 줄지 않아요.')).toBeVisible()
  await registerAll(page, 3)
  await expect(budget(page)).toHaveText('285,060원 남음')
})

test('이체는 받은 계좌를 고르기 전에는 넘어가지 않는다', async ({ page }) => {
  await page.goto('./')
  await openCsv(page, '날짜,구분,금액,내용', '2026-12-05,이체,100000,카드 대금')
  await preview(page)
  await expect(page.getByRole('alert')).toHaveText('이체한 돈을 받은 계좌를 골라 주세요.')
  await page.getByLabel('이체한 돈을 받은 계좌').selectOption('카드')
  await preview(page)
  await expect(page.locator('[data-review-row="2"]')).toContainText('현금 → 카드')
})

test('모든 줄이 오류면 오류 때문이라고 알린다', async ({ page }) => {
  await page.goto('./')
  await openCsv(page, '날짜,내용,출금', '미정,동네 카페,32000')
  await preview(page)
  await expect(page.getByText('모든 줄에 오류가 있어 등록할 수 없어요')).toBeVisible()
  await expect(page.locator('[data-review-row="2"]')).toContainText('2026-12-05처럼 적어 주세요')
})

test('여러 달이 섞인 파일은 다른 달 지출이 따로 빠진다고 알린다', async ({ page }) => {
  await page.goto('./')
  await openCsv(page, '날짜,내용,출금', '2026-11-28,연필,1000', '2026-12-03,공책,3000')
  await preview(page)
  await expect(page.locator('.budget-note').first()).toHaveText('고른 2건을 등록하면 318,560원 남음')
  await expect(page.getByText('다른 달 지출 1건은 그 달 예산에서 빠져요.')).toBeVisible()
  await registerAll(page, 2)
})

test('중복 안내는 지금 체크 상태와 맞는 말을 한다', async ({ page }) => {
  await runSample(page)
  const lunch = page.locator('[data-review-row="2"]')
  await expect(lunch).toContainText('선택 해제됨')
  await expect(lunch).toContainText('따로 결제한 거래라면 체크해서 등록하세요')
  await page.getByRole('checkbox', { name: /^2행 점심/ }).check()
  await expect(lunch).not.toContainText('선택 해제됨')

  // 계좌만 다르면 처음부터 체크되어 있다.
  await page.goto('./')
  await openCsv(page, '날짜,내용,출금,계좌', '2026-12-25,점심,14800,카드')
  await preview(page)
  await expect(page.getByRole('checkbox', { name: /^2행 점심/ })).toBeChecked()
  await expect(lunch).toContainText('같은 거래라면 체크를 풀어 주세요')
})

test('열로 나누겠다고 답해도 읽고 있던 결제금액이 이용금액으로 바뀌지 않는다', async ({ page }) => {
  await page.goto('./')
  await openCsv(
    page,
    '결제일시,가맹점,이용금액,할인금액,결제금액,상태',
    '2026-12-01 10:00,마트,30000,1000,29000,결제완료',
    '2026-12-02 10:00,옷가게,20000,2000,18000,결제취소',
  )
  await page.getByRole('radio', { name: 'F열로 나누기' }).click()
  await expect(page.getByLabel('금액 열', { exact: true })).toHaveValue('4')
  await page.getByLabel('"결제완료"의 뜻').selectOption('지출')
  await page.getByLabel('"결제취소"의 뜻').selectOption('수입')
  await preview(page)
  await expect(page.locator('[data-review-row="2"]')).toContainText('-29,000원')
  await expect(page.locator('[data-review-row="3"]')).toContainText('+18,000원')
  await registerAll(page, 2)
})

test('직접 뺀 줄과 일부러 체크한 중복 줄은 열을 다시 맞추고 와도 그대로다', async ({ page }) => {
  await page.goto('./')
  await openCsv(
    page,
    '날짜,내용,금액,비고',
    '2026-12-25,점심,-14800,따로 결제',
    '2026-12-26,커피,-3000,',
    '2026-12-27,빵,-2000,',
  )
  await preview(page)
  const lunch = page.getByRole('checkbox', { name: /^2행 점심/ })
  const coffee = page.getByRole('checkbox', { name: /^3행 커피/ })
  await lunch.check()
  await coffee.uncheck()
  await page.getByRole('button', { name: '열 다시 맞추기' }).click()
  await page.getByLabel('메모 열').selectOption('')
  await preview(page)
  await expect(page.locator('[data-review-row="2"]')).not.toContainText('메모')
  await expect(lunch).toBeChecked()
  await expect(coffee).not.toBeChecked()
  await registerAll(page, 2)
  await expect(page.locator('.saved-list')).not.toContainText('커피')
})
