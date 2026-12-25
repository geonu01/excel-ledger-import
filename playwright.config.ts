import { defineConfig } from '@playwright/test'

const port = 4179
// GitHub Pages와 같은 하위 경로에서 빌드 결과를 연다. 먼저 npm run build가 필요하다.
const baseURL = `http://127.0.0.1:${port}/excel-ledger-import/`

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  workers: 4,
  reporter: 'list',
  use: { baseURL, locale: 'ko-KR', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
    {
      name: 'mobile',
      use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    },
  ],
  webServer: {
    command: `npx vite preview --base /excel-ledger-import/ --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: false,
  },
})
