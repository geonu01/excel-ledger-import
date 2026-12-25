import { formatWon, type LedgerTransaction, type TransactionInput } from '../import/index.ts'
import { ACCOUNTS } from './sample.ts'

export const won = (amount: number) => `${formatWon(amount)}원`

export function signedWon({ type, amount }: Pick<TransactionInput, 'type' | 'amount'>): string {
  return `${type === 'expense' ? '-' : type === 'income' ? '+' : ''}${won(amount)}`
}

export const TYPE_LABEL = { expense: '지출', income: '수입', transfer: '이체' } as const

export const accountName = (id: string | null | undefined) =>
  ACCOUNTS.find((account) => account.id === id)?.name ?? '계좌'

export const monthDay = (date: string) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일`

export const describeLedger = (tx: LedgerTransaction) =>
  `${monthDay(tx.occurredOn)} ${tx.description || '(내용 없음)'} ${won(tx.amount)} · ${accountName(tx.accountId)}${
    tx.deletedAt ? ' (지운 거래)' : ''
  }`
