import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import './styles.css'

// 글꼴을 처음에 모두 받아 둔다. 파일을 고른 뒤에는 이 사이트와도 아무 자료를 주고받지 않는다.
for (const weight of [400, 600, 700]) void document.fonts.load(`${weight} 1em Pretendard`, '가')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
