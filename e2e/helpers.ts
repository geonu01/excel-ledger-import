import { expect, type Page } from '@playwright/test'

export const tile = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(name) })
export const budget = (page: Page) => page.locator('.budget-amount')

export async function runSample(page: Page) {
  await page.goto('./')
  await page.getByRole('button', { name: '예시 파일로 해 보기' }).click()
  await expect(page.getByRole('button', { name: '선택한 6건 등록하기' })).toBeVisible()
}

/** CSV를 고르고 열 맞추기 단계까지 간다. */
export async function openCsv(page: Page, ...lines: string[]) {
  await page.locator('input[type=file]').setInputFiles({
    name: '내역.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(lines.join('\n')),
  })
  await page.getByRole('button', { name: '다음: 열 맞추기' }).click()
}

export const preview = (page: Page) => page.getByRole('button', { name: '다음: 미리보기' }).click()

/** 단추에 적힌 건수를 읽고 누른 뒤, 등록된 건수와 가계부 거래 수가 그만큼인지 본다. */
export async function registerAll(page: Page, count: number) {
  const ledger = async () =>
    Number((await page.locator('.budget summary').innerText()).replace(/\D/g, ''))
  const before = await ledger()
  await page.getByRole('button', { name: `선택한 ${count}건 등록하기` }).click()
  await expect(page.getByText(`${count}건을 등록했어요`)).toBeVisible()
  expect(await ledger()).toBe(before + count)
}
