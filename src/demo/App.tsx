import { useEffect, useMemo, useRef, useState } from 'react'
import { BudgetCard } from './BudgetCard.tsx'
import { ImportPanel } from './ImportPanel.tsx'
import { SheetView } from './SheetView.tsx'
import { Wires, type Wire } from './Wires.tsx'
import { useImport } from './useImport.ts'

/** 이보다 많으면 선이 서로 겹쳐 읽을 수 없어, 가리킨 줄만 잇는다. */
const MAX_WIRES = 6

export function App() {
  const state = useImport()
  const { rows, step } = state
  const [activeRow, setActiveRow] = useState<number | null>(null)
  const stage = useRef<HTMLDivElement>(null)

  // 파일을 놓을 자리 밖에 떨어뜨려도 브라우저가 그 파일을 열며 화면을 떠나지 않게 한다.
  useEffect(() => {
    const ignore = (event: DragEvent) => event.preventDefault()
    window.addEventListener('dragover', ignore)
    window.addEventListener('drop', ignore)
    return () => {
      window.removeEventListener('dragover', ignore)
      window.removeEventListener('drop', ignore)
    }
  }, [])

  const wires = useMemo<Wire[]>(() => {
    if (step !== 'review') return []
    const flagged = rows.flatMap((row): Wire[] =>
      row.status === 'invalid'
        ? [{ rowNumber: row.rowNumber, kind: 'invalid' }]
        : row.isDuplicate
          ? [{ rowNumber: row.rowNumber, kind: 'duplicate' }]
          : [],
    )
    return flagged.length <= MAX_WIRES
      ? flagged
      : flagged.filter((wire) => wire.rowNumber === activeRow)
  }, [rows, step, activeRow])

  return (
    <>
      <header className="top">
        <span className="brand">
          <AppMark />
          가계부
        </span>
        <a href="https://github.com/geonu01/excel-ledger-import">소스 코드</a>
      </header>
      <main>
        <div className="stage" ref={stage}>
          <div className="intro">
            <h1>
              거래내역 엑셀에서 중복된 줄과 <br />
              잘못 적힌 줄을 걸러 냅니다
            </h1>
            <p>확인한 줄만 등록되고 남은 예산이 바로 바뀝니다.</p>
          </div>
          <ImportPanel state={state} activeRow={activeRow} onActiveRow={setActiveRow} />
          <div className="source">
            <SheetView state={state} activeRow={activeRow} onActiveRow={setActiveRow} />
            <BudgetCard state={state} />
          </div>
          <Wires stage={stage} wires={wires} />
        </div>
        <section className="rules" aria-labelledby="rules-title">
          <h2 id="rules-title">걸러 내는 기준</h2>
          <dl>
            <div>
              <dt>중복</dt>
              <dd>
                날짜, 금액, 내용, 계좌가 가계부에 이미 있는 거래와 같은 줄. 빈칸 개수나 영문
                대소문자만 다르면 같은 내용으로 봅니다.
              </dd>
            </div>
            <div>
              <dt>오류</dt>
              <dd>
                날짜가 없거나 달력에 없는 날짜, 금액 칸의 글자, 1원보다 작은 금액, $나 USD가 함께
                적힌 금액, 입금과 출금이 함께 적힌 줄, 수식이 든 칸.
              </dd>
            </div>
            <div>
              <dt>알아보지 못하는 것</dt>
              <dd>
                '화폐' 열이나 엑셀 서식으로만 표시한 외화, '취소여부'나 '취소일자' 열로만 표시한 취소.
                적힌 숫자 그대로 원화 거래로 읽으니 미리보기에서 체크를 풀어 주세요.
              </dd>
            </div>
            <div>
              <dt>읽지 않는 파일</dt>
              <dd>
                암호가 걸린 파일, 매크로나 외부 링크가 든 파일, 5MB나 10,000줄이 넘는 파일. 이유를
                화면에 알려 줍니다.
              </dd>
            </div>
          </dl>
        </section>
      </main>
      <footer className="bottom">
        <p>
          개인 프로젝트로 만든 가계부 앱에서 엑셀 가져오기만 떼어 낸 데모입니다. 이름과 금액은 모두
          가짜이고, 새로 고치면 처음 상태로 돌아갑니다. <a href="./licenses.txt">오픈소스 라이선스</a>
        </p>
      </footer>
    </>
  )
}

function AppMark() {
  return (
    <svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true" className="mark">
      <rect width="24" height="24" rx="6" />
      <g transform="translate(3 3) scale(.75)">
        <rect x="4.5" y="4.5" width="3" height="15" rx="1.5" fill="#fff" />
        <path
          fillRule="evenodd"
          d="M11.25 4.5h6a2.25 2.25 0 0 1 2.25 2.25v10.5a2.25 2.25 0 0 1-2.25 2.25h-6A2.25 2.25 0 0 1 9 17.25V6.75a2.25 2.25 0 0 1 2.25-2.25Zm0 9V15h6v-1.5h-6Z"
          fill="#fff"
        />
        <path d="M13.5 4.5h3v6L15 9l-1.5 1.5v-6Z" fill="#60a5fa" />
      </g>
    </svg>
  )
}
