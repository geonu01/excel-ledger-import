import { ChevronDown } from 'lucide-react'
import { describeLedger, signedWon, won } from './format.ts'
import { SAMPLE_LEDGER } from './sample.ts'
import type { ImportState } from './useImport.ts'

const LEVEL_LABEL = { ok: '양호', warning: '주의', exceeded: '초과' } as const
const SAMPLE_IDS = new Set(SAMPLE_LEDGER.map((tx) => tx.id))

export const monthLabel = (month: string) => `${Number(month.slice(5))}월`

export function Remaining({ amount }: { amount: number }) {
  return (
    <>
      {won(Math.abs(amount))} {amount < 0 ? '초과' : '남음'}
    </>
  )
}

export function BudgetCard({ state }: { state: ImportState }) {
  const { budget, planned, month, ledger, rows, step, saved, mapping } = state
  const width = (spent: number) => `${Math.min(100, Math.floor((spent * 100) / budget.amount))}%`
  const readyCount = rows.filter((row) => row.status === 'ready').length
  // 고른 지출이 다른 달에도 있으면 이 달 예산만으로는 덜 빠진 것처럼 보인다.
  const otherMonths = rows.filter(
    (row) =>
      row.status !== 'invalid' &&
      (step === 'result' ? saved.has(row.rowNumber) : row.status === 'ready') &&
      row.transaction.type === 'expense' &&
      !row.transaction.occurredOn.startsWith(month),
  ).length
  // 쓴 돈만 적는 명세에서 음수로 적힌 취소는 수입이 된다. 예산이 그대로인 이유를 알려 준다.
  const refunds =
    mapping?.amountMode === 'signed' && mapping.expenseSign === 'positive'
      ? rows.filter(
          (row) =>
            row.status !== 'invalid' &&
            (step === 'result' ? saved.has(row.rowNumber) : row.status === 'ready') &&
            row.transaction.type === 'income',
        ).length
      : 0
  const changes = planned !== null && planned.spent !== budget.spent
  const recent = [...ledger].reverse().sort((a, b) => (a.occurredOn < b.occurredOn ? 1 : -1))

  return (
    <section className="budget" aria-labelledby="budget-title">
      <div className="budget-head">
        <h2 id="budget-title">{monthLabel(month)} 예산</h2>
        <span className="badge" data-level={budget.level}>
          {LEVEL_LABEL[budget.level]} · {budget.percent}%
        </span>
      </div>
      <p className="budget-amount" data-over={budget.remaining < 0 || undefined}>
        <Remaining amount={budget.remaining} />
      </p>
      <div
        className="bar"
        data-level={budget.level}
        role="progressbar"
        aria-label={`${monthLabel(month)} 예산 사용률`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(100, budget.percent ?? 0)}
      >
        {changes && <i className="bar-planned" style={{ width: width(planned.spent) }} />}
        <i style={{ width: width(budget.spent) }} />
      </div>
      <p className="budget-note">
        {step === 'review' && changes ? (
          <>
            고른 {readyCount}건을 등록하면{' '}
            <strong>
              <Remaining amount={planned.remaining} />
            </strong>
          </>
        ) : (
          <>
            {won(budget.amount)} 중 {won(budget.spent)}을 썼어요
          </>
        )}
      </p>
      {otherMonths > 0 && (
        <p className="budget-note">
          다른 달 지출 {otherMonths.toLocaleString('en-US')}건은 그 달 예산에서 빠져요.
        </p>
      )}
      {refunds > 0 && (
        <p className="budget-note">
          취소·환불 {refunds.toLocaleString('en-US')}건은 수입으로 등록해요. 쓴 돈은 줄지 않아요.
        </p>
      )}
      {state.ledgerChanged && (
        <button type="button" className="text-button" onClick={state.startOver}>
          가계부를 처음 상태로 되돌리기
        </button>
      )}
      <details>
        <summary>
          가계부에 적힌 거래 {ledger.length.toLocaleString('en-US')}건
          <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <ul tabIndex={0} aria-label="가계부에 적힌 거래">
          {recent.map((tx) => (
            <li key={tx.id}>
              <span>
                {describeLedger(tx).split(` ${won(tx.amount)}`)[0]}
                {!SAMPLE_IDS.has(tx.id) && <em>새로 등록</em>}
              </span>
              <span>{signedWon(tx)}</span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  )
}
