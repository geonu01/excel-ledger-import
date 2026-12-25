import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

/**
 * GitHub Pages는 응답 헤더를 정할 수 없어 보안 정책을 HTML에 넣는다.
 * connect-src 'none'이 fetch·WebSocket·sendBeacon을 모두 막으므로 고른 파일의 내용을 보낼 길이 없다.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data:",
  'worker-src blob:',
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ')

export default defineConfig({
  // 상대 경로라 https://<계정>.github.io/<저장소>/ 같은 하위 경로에서도 그대로 열린다.
  base: './',
  assetsInclude: ['**/*.xlsx'],
  plugins: [
    react(),
    {
      name: 'content-security-policy',
      apply: 'build',
      transformIndexHtml: () => [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: CONTENT_SECURITY_POLICY },
          injectTo: 'head-prepend',
        },
      ],
    },
  ],
  worker: { format: 'es' },
  // 엑셀 해석기를 담은 워커가 화면 코드 안에 들어 있어 기본 기준(500kB)을 조금 넘는다.
  build: { chunkSizeWarningLimit: 700 },
  server: { host: '127.0.0.1' },
  preview: { host: '127.0.0.1' },
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
})
