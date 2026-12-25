import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { budget, runSample, tile } from './helpers.ts'

/** EUC-KR 글자는 Node로 바로 만들 수 없어 바이트로 적는다. */
const EUC_KR_HEADER = Buffer.from('b3afc2a52cb1ddbed72cb3bbbfeb0a', 'hex') // 날짜,금액,내용
const EUC_KR_SHOP = Buffer.from('bad0bdc4c1fd', 'hex') // 분식집

test('버튼 한 번으로 중복과 오류를 이유와 함께 보여 주고, 등록하면 예산이 바뀐다', async ({ page }) => {
  await runSample(page)
  await expect(tile(page, '중복·뺀 줄')).toContainText('1건')
  await expect(tile(page, '오류 난 줄')).toContainText('1건')
  await expect(page.locator('[data-review-row="2"]')).toContainText('기존 거래: 12월 25일 점심 14,800원')
  await expect(page.locator('[data-review-row="5"]')).toContainText('프린터 용지 줄에 적힌 값: 금액확인')
  await expect(page.getByRole('checkbox', { name: /^2행/ })).not.toBeChecked()

  await expect(budget(page)).toHaveText('321,560원 남음')
  await expect(page.locator('.budget-note')).toHaveText('고른 6건을 등록하면 246,860원 남음')
  await page.getByRole('checkbox', { name: /^9행/ }).uncheck()
  await expect(page.locator('.budget-note')).toHaveText('고른 5건을 등록하면 252,060원 남음')

  await page.getByRole('button', { name: '선택한 5건 등록하기' }).click()
  await expect(page.getByText('5건을 등록했어요')).toBeVisible()
  await expect(budget(page)).toHaveText('252,060원 남음')
})

test('요약 칸을 누르면 그 줄만 모아 본다', async ({ page }) => {
  await runSample(page)
  await tile(page, '오류 난 줄').click()
  await expect(page.locator('[data-review-row]')).toHaveCount(1)
  await tile(page, '오류 난 줄').click()
  await expect(page.locator('[data-review-row]')).toHaveCount(8)
})

test('내 CSV 파일: 한국어 엑셀 글자, 점으로 적은 날짜, 빈 줄이 있어도 읽는다', async ({ page }) => {
  await page.goto('./')
  await page.locator('input[type=file]').setInputFiles({
    name: '내역.csv',
    mimeType: 'text/csv',
    buffer: Buffer.concat([
      EUC_KR_HEADER,
      Buffer.from('2026.11.03,-4500,'),
      EUC_KR_SHOP,
      Buffer.from('\n\n2026.11.31,-1000,'),
      EUC_KR_SHOP,
      Buffer.from('\n'),
    ]),
  })
  await expect(page.getByText('한국어 엑셀에서 저장한 CSV(EUC-KR)로 보고 다시 읽었어요.')).toBeVisible()
  await page.getByRole('button', { name: '다음: 열 맞추기' }).click()
  await page.getByRole('button', { name: '다음: 미리보기' }).click()
  await expect(page.locator('[data-review-row="2"]')).toContainText('분식집')
  await expect(page.locator('[data-review-row="4"]')).toContainText('달력에 없는 날짜예요')
  await page.getByRole('button', { name: '선택한 1건 등록하기' }).click()
  await expect(budget(page)).toHaveText('1,995,500원 남음')
})

test('예시 파일을 내려받아 다시 끌어다 놓을 수 있다', async ({ page }) => {
  await page.goto('./')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '예시 파일 내려받기' }).click(),
  ])
  expect(download.suggestedFilename()).toBe('12월 거래내역.xlsx')
  const base64 = (await readFile(await download.path())).toString('base64')

  const transfer = await page.evaluateHandle((content) => {
    const bytes = Uint8Array.from(atob(content), (char) => char.charCodeAt(0))
    const data = new DataTransfer()
    data.items.add(new File([bytes], '내려받은 파일.xlsx'))
    return data
  }, base64)
  await page.locator('.drop').dispatchEvent('drop', { dataTransfer: transfer })
  await page.getByRole('button', { name: '다음: 열 맞추기' }).click()
  await page.getByRole('button', { name: '다음: 미리보기' }).click()
  await expect(page.getByRole('button', { name: '선택한 6건 등록하기' })).toBeVisible()
})

test('읽을 수 없는 파일은 이유를 알려 준다', async ({ page }) => {
  await page.goto('./')
  const input = page.locator('input[type=file]')
  await input.setInputFiles({ name: '빈파일.csv', mimeType: 'text/csv', buffer: Buffer.alloc(0) })
  await expect(page.getByRole('alert')).toContainText('빈 파일은 가져올 수 없어요')
  await input.setInputFiles({ name: '큰파일.xlsx', mimeType: '', buffer: Buffer.alloc(5 * 1024 * 1024 + 1) })
  await expect(page.getByRole('alert')).toContainText('파일이 5MB보다 커서 읽을 수 없어요')
  await input.setInputFiles({ name: '문서.pdf', mimeType: '', buffer: Buffer.from('%PDF-') })
  await expect(page.getByRole('alert')).toContainText('.xlsx 또는 .csv 파일만')
})

test('파일을 고른 뒤에는 네트워크 요청이 하나도 없다', async ({ page }) => {
  const workers: string[] = []
  page.on('worker', (worker) => workers.push(worker.url()))
  await page.goto('./', { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)

  const requests: string[] = []
  page.on('request', (request) => requests.push(request.url()))
  await page.locator('input[type=file]').setInputFiles({
    name: '비밀.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('날짜,금액,내용\n2026-12-01,-1000,비밀 거래\n'),
  })
  await page.getByRole('button', { name: '다음: 열 맞추기' }).click()
  await page.getByRole('button', { name: '다음: 미리보기' }).click()
  await page.getByRole('button', { name: '선택한 1건 등록하기' }).click()
  await expect(page.getByText('1건을 등록했어요')).toBeVisible()
  await page.waitForLoadState('networkidle')

  expect(requests.filter((url) => !url.startsWith('blob:'))).toEqual([])
  expect(workers.length).toBeGreaterThan(0)
  expect(workers.every((url) => url.startsWith('blob:'))).toBe(true)
})

/** 화면과 워커에서 바깥 서버로 보낼 수 있는 방법을 모두 써 본다. */
async function tryToSend(page: Page, outside: string) {
  return page.evaluate(async (url) => {
    const settle = (promise: Promise<unknown>) => promise.then(() => '보냄', () => '막힘')
    const byFetch = await settle(fetch(url + 'fetch', { method: 'POST', mode: 'no-cors', body: 'x' }))
    navigator.sendBeacon(url + 'beacon', 'x')
    new Image().src = url + 'image'
    try {
      new WebSocket(url.replace('http', 'ws') + 'socket')
    } catch {
      // 정책에 막히면 만드는 순간 오류가 날 수 있다.
    }
    const form = document.createElement('form')
    form.action = url + 'form'
    form.method = 'post'
    form.target = 'nowhere'
    document.body.append(form)
    form.submit()

    const code = `fetch(${JSON.stringify(url + 'worker')}, { mode: 'no-cors' }).then(() => postMessage('보냄'), () => postMessage('막힘'))`
    const worker = new Worker(URL.createObjectURL(new Blob([code])))
    const byWorker = await new Promise((resolve) => {
      worker.onmessage = (event) => resolve(event.data)
    })
    await new Promise((resolve) => setTimeout(resolve, 500))
    return { byFetch, byWorker }
  }, outside)
}

test('화면과 워커 어느 쪽에서도 바깥 서버로 보낼 수 없다', async ({ page, context }) => {
  const arrived = new Set<string>()
  const server = createServer((request, response) => {
    arrived.add(request.url!.slice(1))
    response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>outside</title>')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const outside = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`

  try {
    await page.goto('./', { waitUntil: 'networkidle' })
    expect(await tryToSend(page, outside)).toEqual({ byFetch: '막힘', byWorker: '막힘' })
    expect([...arrived]).toEqual([])

    // 보안 정책이 없는 화면에서는 같은 방법이 모두 도착해야 위 결과를 믿을 수 있다.
    const control = await context.newPage()
    await control.goto(outside)
    arrived.clear()
    expect(await tryToSend(control, outside)).toEqual({ byFetch: '보냄', byWorker: '보냄' })
    for (const way of ['fetch', 'beacon', 'image', 'form', 'worker']) expect([...arrived]).toContain(way)
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

test('키보드만으로 끝까지 쓸 수 있다', async ({ page }) => {
  await page.goto('./')
  const focused = () =>
    page.evaluate(() => {
      const element = document.activeElement as HTMLElement
      return (element.getAttribute('aria-label') ?? element.textContent ?? '').trim()
    })
  const tabTo = async (name: RegExp) => {
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab')
      if (name.test(await focused())) return
    }
    throw new Error(`Tab으로 ${name}에 닿지 못했습니다.`)
  }
  await tabTo(/^예시 파일로 해 보기/)
  await page.keyboard.press('Enter')
  await expect(page.locator('#panel-title')).toBeFocused()
  await tabTo(/^2행 점심/)
  await page.keyboard.press('Space')
  await tabTo(/^선택한 7건 등록하기/)
  await page.keyboard.press('Enter')
  await expect(page.getByText('7건을 등록했어요')).toBeVisible()
  await expect(budget(page)).toHaveText('232,060원 남음')
  await tabTo(/^가계부에 적힌 거래 25건/)
  await page.keyboard.press('Enter')
  await expect(page.getByText('새로 등록').first()).toBeVisible()
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`접근성 검사, 가로 넘침, 양옆 여백 (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    const check = async (step: string) => {
      const { violations } = await new AxeBuilder({ page }).analyze()
      expect(violations.map((item) => `${step}: ${item.id} ${item.nodes[0]?.html}`)).toEqual([])
      for (const width of [320, page.viewportSize()!.width]) {
        await page.setViewportSize({ width, height: 844 })
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        )
        expect(overflow, `${step} ${width}px`).toBeLessThanOrEqual(0)
        for (const part of ['.panel', '.sheet', '.bottom p']) {
          const box = (await page.locator(part).boundingBox())!
          expect(box.x, `${step} ${width}px ${part} 왼쪽 여백`).toBeGreaterThanOrEqual(16)
          expect(width - box.x - box.width, `${step} ${width}px ${part} 오른쪽 여백`).toBeGreaterThanOrEqual(16)
        }
      }
    }
    const { width } = page.viewportSize()!
    const restore = () => page.setViewportSize({ width, height: 844 })

    await page.goto('./')
    await check('파일 선택')
    await restore()
    await page.getByRole('button', { name: '예시 파일로 해 보기' }).click()
    await page.getByRole('button', { name: '열 다시 맞추기' }).click()
    await check('열 맞추기')
    await restore()
    await page.getByRole('button', { name: '다음: 미리보기' }).click()
    await check('미리보기')
    await restore()
    await page.getByRole('button', { name: '선택한 6건 등록하기' }).click()
    await check('등록 결과')
  })
}
