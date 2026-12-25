import { AlertCircle, AlertTriangle, CheckCircle2, Info, Upload, XCircle } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  columnLetter,
  distinctValues,
  findFirstAmount,
  guessDirectionValues,
  unclearAccounts,
  unclearDirections,
  yearlessDates,
  type ImportField,
  type ImportMapping,
  type ParsedImportCell,
  type ParsedImportRow,
  type ReviewRow,
  type TransactionType,
} from '../import/index.ts'
import { Remaining, monthLabel } from './BudgetCard.tsx'
import { Choice, SelectField } from './fields.tsx'
import { TYPE_LABEL, accountName, describeLedger, signedWon, won } from './format.ts'
import { hasTransfer, isYear, splitByColumn } from './mapping.ts'
import { ACCOUNTS, SAMPLE_FILE_NAME, sampleBytes } from './sample.ts'
import type { ImportState, Step } from './useImport.ts'

const STEPS: ReadonlyArray<{ key: Step; label: string }> = [
  { key: 'file', label: '1. 파일 선택' },
  { key: 'mapping', label: '2. 열 맞추기' },
  { key: 'review', label: '3. 미리보기' },
  { key: 'result', label: '4. 등록 결과' },
]

const FIELD_LABEL: Record<string, string> = {
  date: '날짜',
  amount: '금액',
  direction: '입출금 구분',
  income: '입금',
  expense: '출금',
  description: '내용',
  memo: '메모',
  account: '계좌',
  toAccountId: '받는 계좌',
}

const ACCOUNT_OPTIONS = ACCOUNTS.map(({ id, name }) => ({ value: id, label: name }))
const PAGE_SIZE = 100

type RowEvents = { activeRow: number | null; onActiveRow: (rowNumber: number | null) => void }

export function ImportPanel({ state, ...events }: { state: ImportState } & RowEvents) {
  const { step } = state
  const heading = useRef<HTMLHeadingElement>(null)
  const previousStep = useRef(step)

  useEffect(() => {
    if (previousStep.current === step) return
    previousStep.current = step
    // 단계가 바뀌면 화면 낭독기와 휴대폰 화면이 새 내용의 처음으로 가게 한다.
    heading.current?.focus({ preventScroll: true })
    const panel = heading.current?.closest('.panel')
    if (panel && panel.getBoundingClientRect().top < 0) panel.scrollIntoView({ block: 'start' })
    else if (window.matchMedia('(max-width: 999px)').matches)
      panel?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [step])

  return (
    <section
      className="panel"
      aria-labelledby="panel-title"
      onClickCapture={(event) => {
        // 더블클릭하면 두 번째 클릭이 바뀐 화면의 다른 단추를 누른다. 단추에서는 첫 클릭만 받는다.
        if (event.detail > 1 && (event.target as Element).closest('button')) event.stopPropagation()
      }}
    >
      <header className="panel-head">
        <h2 id="panel-title" ref={heading} tabIndex={-1}>
          엑셀·CSV 파일 가져오기
        </h2>
        <p>파일은 이 브라우저 안에서만 읽고 밖으로 보내지 않아요.</p>
      </header>
      <ol className="steps" aria-label="가져오기 진행 단계">
        {STEPS.map(({ key, label }) => (
          <li key={key} aria-current={key === step ? 'step' : undefined}>
            {label}
          </li>
        ))}
      </ol>
      {step === 'file' && <FileStep state={state} />}
      {step === 'mapping' && <MappingStep state={state} />}
      {step === 'review' && <ReviewStep state={state} {...events} />}
      {step === 'result' && <ResultStep state={state} />}
    </section>
  )
}

function Notice({ tone, children }: { tone: 'error' | 'info'; children: ReactNode }) {
  const Icon = tone === 'error' ? AlertCircle : Info
  return (
    <div className="notice" data-tone={tone} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon size={18} aria-hidden="true" />
      <div>{children}</div>
    </div>
  )
}

function downloadSample() {
  const url = URL.createObjectURL(new Blob([sampleBytes() as Uint8Array<ArrayBuffer>]))
  const link = document.createElement('a')
  link.href = url
  link.download = SAMPLE_FILE_NAME
  link.click()
  URL.revokeObjectURL(url)
}

function FileStep({ state }: { state: ImportState }) {
  const { workbook, mapping, error, busy, file } = state
  const inputId = useId()
  const [dragging, setDragging] = useState(false)

  const choose = (files: FileList | null) => {
    const selected = files?.[0]
    if (selected) void state.openFile(selected)
  }

  return (
    <>
      <div className="panel-body">
        {!workbook && (
          <div className="try">
            <button
              type="button"
              className="button primary large"
              disabled={busy}
              onClick={() => void state.runSample()}
            >
              예시 파일로 해 보기
            </button>
            <p>
              8줄짜리 가짜 거래내역이에요.{' '}
              <button type="button" className="text-button" onClick={downloadSample}>
                예시 파일 내려받기
              </button>
            </p>
          </div>
        )}

        <div
          className="drop"
          data-dragging={dragging || undefined}
          data-small={workbook ? true : undefined}
          onDragOver={(event) => {
            event.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault()
            setDragging(false)
            choose(event.dataTransfer.files)
          }}
        >
          <input
            id={inputId}
            type="file"
            className="sr-only"
            accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(event) => {
              choose(event.target.files)
              event.target.value = ''
            }}
          />
          <label htmlFor={inputId}>
            <Upload size={22} aria-hidden="true" />
            <strong>{workbook ? '다른 파일 선택' : '내 엑셀이나 CSV 파일 선택'}</strong>
            <span>끌어다 놓아도 돼요. 5MB, 10,000줄까지 읽어요.</span>
          </label>
        </div>

        {!workbook && !error && !busy && (
          <div className="shape">
            <h3>이런 파일이면 돼요</h3>
            <ul>
              <li>날짜, 내용, 금액이 열로 나뉜 표</li>
              <li>입금과 출금이 한 열에 있어도, 두 열로 나뉘어 있어도 돼요</li>
              <li>암호를 건 파일은 암호를 풀고 저장한 뒤 넣어 주세요</li>
            </ul>
          </div>
        )}

        {busy && (
          <p className="notice" role="status">
            파일을 읽고 있어요…
          </p>
        )}

        {error && (
          <Notice tone="error">
            <strong>{error.message}</strong>
            {file && <p>고른 파일: {file.name}</p>}
            {error.guidance && <p>{error.guidance}</p>}
            {error.code === 'encoding_error' && (
              <button
                type="button"
                className="button secondary"
                onClick={() => void state.reopen({ encoding: 'euc-kr' })}
              >
                EUC-KR로 다시 읽기
              </button>
            )}
          </Notice>
        )}

        {workbook?.encodingFallback && (
          <Notice tone="info">한국어 엑셀에서 저장한 CSV(EUC-KR)로 보고 다시 읽었어요.</Notice>
        )}

        {workbook && mapping && (
          <div className="group">
            <p className="file-name">
              <CheckCircle2 size={18} aria-hidden="true" />
              <span className="ellipsis">{file?.name}</span>
              <small>{workbook.sheet.rowCount.toLocaleString('en-US')}줄</small>
            </p>
            {workbook.fileKind === 'csv' && (
              <Choice
                label="CSV 글자 형식"
                value={workbook.encodingUsed}
                options={[
                  { value: 'utf-8', label: 'UTF-8' },
                  { value: 'euc-kr', label: 'EUC-KR (한국어 엑셀)' },
                ]}
                onChange={(encoding) => void state.reopen({ encoding })}
              />
            )}
            {workbook.sheetNames.length > 1 && (
              <SelectField
                label="가져올 시트"
                value={workbook.selectedSheetName}
                options={workbook.sheetNames.map((name) => ({ value: name, label: name }))}
                onChange={(sheetName) => void state.reopen({ sheetName })}
              />
            )}
            <SelectField
              label="제목이 적힌 줄"
              value={String(mapping.headerRow)}
              options={workbook.sheet.rows.slice(0, 15).map((row) => ({
                value: String(row.rowNumber),
                label: `${row.rowNumber}행 (${row.cells
                  .map((cell) => cell.text.trim())
                  .filter(Boolean)
                  .slice(0, 4)
                  .join(' | ')
                  .slice(0, 36)})`,
              }))}
              hint="이 줄의 다음 줄부터 거래로 읽어요."
              onChange={(value) => state.changeHeaderRow(Number(value))}
            />
          </div>
        )}
      </div>
      {workbook && (
        <footer className="panel-foot">
          <button type="button" className="button secondary" onClick={state.clearFile}>
            취소
          </button>
          <button
            type="button"
            className="button primary"
            disabled={busy}
            onClick={() => state.setStep('mapping')}
          >
            다음: 열 맞추기
          </button>
        </footer>
      )}
    </>
  )
}

function MappingStep({ state }: { state: ImportState }) {
  const { workbook, mapping, mappingError, questions, busy } = state
  const body = useRef<HTMLDivElement>(null)
  // 답하지 않은 질문이 화면 밖에 있으면 오류 문구만 보이므로 그 칸으로 옮겨 간다.
  useEffect(() => {
    if (mappingError)
      body.current
        ?.querySelector<HTMLElement>('[data-ask] :is(input, select), select:invalid')
        ?.focus()
  }, [mappingError])
  const columnOptions = useMemo(() => {
    if (!workbook || !mapping) return []
    const header = workbook.sheet.rows.find((row) => row.rowNumber === mapping.headerRow)
    const sample = workbook.sheet.rows.find((row) => row.rowNumber > mapping.headerRow)
    return Array.from({ length: workbook.sheet.columnCount }, (_, index) => {
      const title = header?.cells[index]?.text.trim()
      const example = (sample?.cells[index]?.display ?? sample?.cells[index]?.text ?? '').trim()
      return {
        value: String(index),
        label: `${columnLetter(index)}열: ${title || example.slice(0, 20) || '(빈 열)'}`,
      }
    })
  }, [workbook, mapping])
  if (!workbook || !mapping) return null

  const column = (field: ImportField, label: string, required = false, unread = false) => (
    <SelectField
      label={label}
      required={required}
      ask={(required && mapping.columns[field] === undefined) || unread}
      value={String(mapping.columns[field] ?? '')}
      placeholder={required ? '열 선택' : '선택 안 함'}
      options={columnOptions}
      onChange={(value) => {
        const columns = { ...mapping.columns }
        if (value === '') delete columns[field]
        else columns[field] = Number(value)
        state.changeMapping({ columns })
      }}
    />
  )
  const yearless = yearlessDates(workbook.sheet, mapping.headerRow, mapping.columns.date)
  const firstAmount = findFirstAmount(workbook.sheet, mapping.headerRow, mapping.columns.amount)
  const exampleLine = (row: ParsedImportRow, last: number | string) =>
    [
      `${row.rowNumber}행`,
      row.cells[mapping.columns.description ?? -1]?.text.trim(),
      typeof last === 'string' ? last : row.cells[last]?.text.trim() || '(빈칸)',
    ]
      .filter(Boolean)
      .join('  ')
  const amountExample = firstAmount && {
    isMinus: firstAmount.value < 0,
    text: exampleLine(firstAmount.row, won(firstAmount.value)),
  }
  const directions = distinctValues(workbook.sheet, mapping.headerRow, mapping.columns.direction)
  const unclear = unclearDirections(workbook.sheet, mapping)
  if (unclear.includes('') || mapping.directionValues['']) directions.push('')
  const knownWords = guessDirectionValues(directions)
  const unused = state.unusedDirection
  const asksColumn = unused !== undefined && unused.column !== mapping.ignoredDirection
  const noAmount = mapping.amountMode === 'signed' && !firstAmount
  const noSide = mapping.columns.income === undefined && mapping.columns.expense === undefined
  const accountNames = distinctValues(workbook.sheet, mapping.headerRow, mapping.columns.account)
  const unclearNames = unclearAccounts(workbook.sheet, mapping)
  if (unclearNames.includes('') || mapping.accountNames['']) accountNames.push('')

  return (
    <>
      <div className="panel-body" ref={body}>
        {mappingError && <Notice tone="error">{mappingError}</Notice>}
        <div className={yearless.found ? 'pair' : undefined}>
          {column('date', '날짜 열', true)}
          {yearless.found && (!yearless.crossesYear || mapping.sameYear) && (
            <div className="field" data-ask={!isYear(mapping.baseYear) || undefined}>
              <label htmlFor="base-year">몇 년도 거래인가요?</label>
              <input
                id="base-year"
                type="number"
                inputMode="numeric"
                min={2000}
                max={2100}
                aria-describedby="base-year-hint"
                value={mapping.baseYear ?? ''}
                onChange={(event) =>
                  state.changeMapping({
                    baseYear: event.target.value === '' ? undefined : Number(event.target.value),
                  })
                }
              />
              <p id="base-year-hint" className="hint">
                연도가 없는 모든 줄에 똑같이 붙여요. 2026처럼 적어 주세요.
              </p>
            </div>
          )}
        </div>
        {yearless.crossesYear && (
          <Choice
            label="날짜에 연도가 없어요. 모두 같은 해의 거래인가요?"
            example={yearless.example}
            ask={!mapping.sameYear}
            value={mapping.sameYear === undefined ? undefined : mapping.sameYear ? 'same' : 'crosses'}
            options={[
              { value: 'same', label: '모두 같은 해' },
              { value: 'crosses', label: '해가 바뀌어요' },
            ]}
            onChange={(answer) => state.changeMapping({ sameYear: answer === 'same' })}
          />
        )}
        <Choice
          label="금액이 적힌 방식"
          value={mapping.amountMode}
          options={[
            { value: 'signed', label: '금액 한 열' },
            { value: 'direction', label: '구분 + 금액' },
            { value: 'separate_columns', label: '입금·출금 두 열' },
          ]}
          onChange={(amountMode) => state.changeMapping({ amountMode })}
        />
        {mapping.amountMode === 'separate_columns' ? (
          <div className="pair">
            {column('expense', '출금(지출) 열', false, noSide)}
            {column('income', '입금(수입) 열')}
          </div>
        ) : (
          <div className="pair">
            {column('amount', '금액 열', true, noAmount)}
            {mapping.amountMode === 'direction' && column('direction', '입출금 구분 열', true)}
          </div>
        )}
        {unused && (
          <Choice
            label={`지출과 수입이 섞인 것 같아요. ${columnLetter(unused.column)}열로 나눌까요?`}
            example={unused.examples.map((row) => exampleLine(row, unused.column)).join('\n')}
            ask={asksColumn}
            value={asksColumn ? undefined : 'ignore'}
            options={[
              { value: 'use', label: `${columnLetter(unused.column)}열로 나누기` },
              { value: 'ignore', label: '나누지 않기' },
            ]}
            onChange={(answer) =>
              state.changeMapping(
                answer === 'use'
                  ? splitByColumn(mapping, unused.column)
                  : { ignoredDirection: unused.column },
              )
            }
          />
        )}
        {mapping.amountMode === 'signed' && amountExample && (mapping.expenseSign || !asksColumn) && (
          <Choice
            label="이 줄은 쓴 돈인가요, 받은 돈인가요?"
            example={amountExample.text}
            hint="모든 줄에 적용돼요. 부호가 반대인 줄만 반대로 등록해요."
            ask={!mapping.expenseSign}
            value={
              mapping.expenseSign &&
              ((mapping.expenseSign === 'negative') === amountExample.isMinus ? 'expense' : 'income')
            }
            options={[
              { value: 'expense', label: '쓴 돈 (지출)' },
              { value: 'income', label: '받은 돈 (수입)' },
            ]}
            onChange={(type) =>
              state.changeMapping({
                expenseSign: (type === 'expense') === amountExample.isMinus ? 'negative' : 'positive',
              })
            }
          />
        )}
        {mapping.amountMode === 'direction' && directions.length > 0 && (
          <div className="pair group">
            {directions.map((value) => (
              <SelectField
                key={value}
                label={value ? `"${value}"의 뜻` : '빈칸의 뜻'}
                ask={unclear.includes(value)}
                value={mapping.directionValues[value] ?? ''}
                placeholder="선택"
                {...(knownWords[value] ? {} : { hint: '이렇게 적힌 모든 줄에 적용돼요.' })}
                options={Object.entries(TYPE_LABEL).map(([type, label]) => ({ value: type, label }))}
                onChange={(type) =>
                  state.changeMapping({
                    directionValues: {
                      ...mapping.directionValues,
                      [value]: type as TransactionType,
                    },
                  })
                }
              />
            ))}
          </div>
        )}
        <div className="pair">
          {column('description', '내용 열', true)}
          {column('memo', '메모 열')}
        </div>
        <div className="pair">
          {column('account', '계좌 열')}
          {mapping.columns.account === undefined && (
            <SelectField
              label="등록할 계좌"
              value={mapping.accountId}
              options={ACCOUNT_OPTIONS}
              hint="모든 줄을 이 계좌에 등록해요."
              onChange={(accountId) => state.changeMapping({ accountId })}
            />
          )}
        </div>
        {accountNames.length > 0 && (
          <div className="pair group">
            {accountNames.map((name) => (
              <SelectField
                key={name}
                label={name ? `"${name}" 거래를 넣을 계좌` : '계좌가 빈칸인 거래를 넣을 계좌'}
                ask={unclearNames.includes(name)}
                value={mapping.accountNames[name] ?? ''}
                placeholder="계좌 선택"
                options={ACCOUNT_OPTIONS}
                onChange={(accountId) =>
                  state.changeMapping({
                    accountNames: { ...mapping.accountNames, [name]: accountId },
                  })
                }
              />
            ))}
          </div>
        )}
        {hasTransfer(workbook.sheet, mapping) && (
          <SelectField
            label="이체한 돈을 받은 계좌"
            hint="이체로 등록하는 모든 줄에 적용돼요."
            required
            ask={!mapping.toAccountId}
            value={mapping.toAccountId}
            placeholder="계좌 선택"
            options={ACCOUNT_OPTIONS}
            onChange={(toAccountId) => state.changeMapping({ toAccountId })}
          />
        )}
      </div>
      <footer className="panel-foot">
        <button
          type="button"
          className="button secondary"
          disabled={busy}
          onClick={() => state.setStep('file')}
        >
          이전
        </button>
        <p className="left" role="status">
          {questions.length > 0 && `답할 물음 ${questions.length}개`}
        </p>
        <button
          type="button"
          className="button primary"
          disabled={busy}
          onClick={() => void state.checkRows()}
        >
          다음: 미리보기
        </button>
      </footer>
    </>
  )
}

function ReviewStep({ state, activeRow, onActiveRow }: { state: ImportState } & RowEvents) {
  const { rows } = state
  // 고른 순간의 줄을 기억한다. 체크를 바꾸자마자 그 줄이 목록에서 사라지지 않게 한다.
  const [filter, setFilter] = useState<{ status: ReviewRow['status']; rows: Set<number> } | null>(
    null,
  )
  const [limit, setLimit] = useState(PAGE_SIZE)
  const count = (status: ReviewRow['status']) => rows.filter((row) => row.status === status).length
  const tiles = [
    { status: 'ready', label: '등록할 줄', count: count('ready') },
    { status: 'excluded', label: '중복·뺀 줄', count: count('excluded') },
    { status: 'invalid', label: '오류 난 줄', count: count('invalid') },
  ] as const
  const filtered = filter ? rows.filter((row) => filter.rows.has(row.rowNumber)) : rows
  const sourceRows = useMemo(
    () => new Map(state.workbook?.sheet.rows.map((row) => [row.rowNumber, row.cells])),
    [state.workbook],
  )
  const allInvalid = rows.every((row) => row.status === 'invalid')
  const nothingNew =
    tiles[0].count === 0 && rows.every((row) => row.status === 'invalid' || row.isDuplicate)

  return (
    <>
      <div className="panel-body is-review">
        <p className="sr-only" role="status">
          {rows.length}줄을 확인했어요. 등록할 줄 {tiles[0].count}건, 제외한 줄 {tiles[1].count}건,
          오류 {tiles[2].count}건이에요.
        </p>
        <div className="tiles" role="group" aria-label="눌러서 골라 보기">
          {tiles.map((tile) => (
            <button
              key={tile.status}
              type="button"
              data-status={tile.status}
              aria-pressed={filter?.status === tile.status}
              onClick={() => {
                setFilter(
                  filter?.status === tile.status
                    ? null
                    : {
                        status: tile.status,
                        rows: new Set(
                          rows.flatMap((row) => (row.status === tile.status ? [row.rowNumber] : [])),
                        ),
                      },
                )
                setLimit(PAGE_SIZE)
              }}
            >
              <span>{tile.label}</span>
              <strong>{tile.count.toLocaleString('en-US')}건</strong>
            </button>
          ))}
        </div>
        {nothingNew && (
          <p className="nothing-new">
            {allInvalid
              ? '모든 줄에 오류가 있어 등록할 수 없어요. 열을 다시 맞추거나 엑셀에서 고쳐 주세요.'
              : '새로 등록할 거래가 없어요. 이미 가계부에 있는 줄은 빼 두었어요.'}
          </p>
        )}
        <ul className="review-list" aria-label="가져오기 행 목록" tabIndex={0}>
          {filtered.slice(0, limit).map((row) => (
            <li
              key={row.rowNumber}
              data-review-row={row.rowNumber}
              data-status={row.status}
              data-active={activeRow === row.rowNumber || undefined}
              onPointerEnter={(event) => event.pointerType === 'mouse' && onActiveRow(row.rowNumber)}
              onPointerLeave={() => onActiveRow(null)}
            >
              {row.status === 'invalid' ? (
                <InvalidRow
                  rowNumber={row.rowNumber}
                  fields={row.fields}
                  cells={sourceRows.get(row.rowNumber)}
                  columns={state.mapping?.columns}
                />
              ) : (
                <CheckableRow row={row} onToggle={state.toggleRow} />
              )}
            </li>
          ))}
          {filtered.length === 0 && <li className="empty">여기에 해당하는 줄이 없어요.</li>}
          {filtered.length > limit && (
            <li className="more">
              <button
                type="button"
                className="button secondary"
                onClick={() => setLimit(limit + PAGE_SIZE)}
              >
                {PAGE_SIZE}줄 더 보기 ({(filtered.length - limit).toLocaleString('en-US')}줄 남음)
              </button>
            </li>
          )}
        </ul>
      </div>
      <footer className="panel-foot">
        <button type="button" className="button secondary" onClick={() => state.setStep('mapping')}>
          열 다시 맞추기
        </button>
        {nothingNew ? (
          <button type="button" className="button primary" onClick={state.clearFile}>
            다른 파일 넣기
          </button>
        ) : (
          <button
            type="button"
            className="button primary"
            disabled={tiles[0].count === 0}
            onClick={state.register}
          >
            선택한 {tiles[0].count.toLocaleString('en-US')}건 등록하기
          </button>
        )}
      </footer>
    </>
  )
}

function InvalidRow({
  rowNumber,
  fields,
  cells,
  columns,
}: {
  rowNumber: number
  fields: Record<string, string>
  cells: ParsedImportCell[] | undefined
  columns: ImportMapping['columns'] | undefined
}) {
  const written = (field: string) => {
    const index = columns?.[field as ImportField]
    return index === undefined ? '' : (cells?.[index]?.text.trim() ?? '')
  }
  const fullDescription = written('description')
  const description =
    fullDescription.length > 16 ? `${fullDescription.slice(0, 16)}…` : fullDescription
  return (
    <>
      <p className="invalid-title anchor">
        <XCircle size={17} aria-hidden="true" />
        {rowNumber}행 · 오류로 등록 제외
      </p>
      <dl>
        {Object.entries(fields).map(([field, message]) => (
          <div key={field}>
            <dt>{FIELD_LABEL[field] ?? field}</dt>
            <dd>
              {message}
              {written(field) && (
                <span>
                  {description && field !== 'description' && `${description} 줄에 `}적힌 값:{' '}
                  {written(field)}
                </span>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </>
  )
}

function CheckableRow({
  row,
  onToggle,
}: {
  row: Exclude<ReviewRow, { status: 'invalid' }>
  onToggle: (rowNumber: number, include: boolean) => void
}) {
  const tx = row.transaction
  return (
    <>
      <label className="row anchor">
        <input
          type="checkbox"
          checked={row.status === 'ready'}
          aria-label={`${row.rowNumber}행 ${tx.description || '(내용 없음)'} ${won(tx.amount)} 등록에 포함`}
          onChange={(event) => onToggle(row.rowNumber, event.target.checked)}
        />
        <span className="row-meta">
          <b>{row.rowNumber}행</b> {tx.occurredOn} <i>{TYPE_LABEL[tx.type]}</i>{' '}
          {tx.type === 'transfer'
            ? `${accountName(tx.accountId)} → ${accountName(tx.toAccountId)}`
            : `${accountName(tx.accountId)} · 미분류`}
        </span>
        <span className="row-title">
          {tx.description || '(내용 없음)'}
          {tx.memo && <small>메모: {tx.memo}</small>}
        </span>
        <span className="row-amount">{signedWon(tx)}</span>
      </label>
      {row.candidates.length > 0 && (
        <div className="duplicate">
          <p>
            <AlertTriangle size={15} aria-hidden="true" />
            기존 거래와 중복 가능성{row.candidates.length > 1 && ` (${row.candidates.length}건)`}
            {row.isDuplicate && row.status === 'excluded' && ' · 선택 해제됨'}
          </p>
          <ul>
            {row.candidates.slice(0, 3).map((candidate) => (
              <li key={candidate.id}>기존 거래: {describeLedger(candidate)}</li>
            ))}
          </ul>
          <p>
            {row.isDuplicate
              ? '따로 결제한 거래라면 체크해서 등록하세요.'
              : '계좌나 종류가 달라 등록할 줄에 넣었어요. 같은 거래라면 체크를 풀어 주세요.'}
          </p>
        </div>
      )}
      {row.sameAsRow !== undefined && !row.isDuplicate && (
        <p className="same-row">
          <Info size={14} aria-hidden="true" />
          {row.sameAsRow}행과 똑같은 줄이에요. 두 번 결제한 게 아니라면 체크를 풀어 주세요.
        </p>
      )}
    </>
  )
}

function ResultStep({ state }: { state: ImportState }) {
  const { rows, budget, previousRemaining, month } = state
  const saved = rows.flatMap((row) =>
    row.status !== 'invalid' && state.saved.has(row.rowNumber) ? [row] : [],
  )
  const excluded = rows.filter((row) => row.status === 'excluded')
  const invalid = rows.filter((row) => row.status === 'invalid')
  return (
    <>
      <div className="panel-body">
        <div className="done" role="status">
          <CheckCircle2 size={26} aria-hidden="true" />
          <p>{saved.length.toLocaleString('en-US')}건을 등록했어요</p>
        </div>
        {previousRemaining !== null && previousRemaining !== budget.remaining && (
          <dl className="change">
            <div>
              <dt>등록 전 {monthLabel(month)} 예산</dt>
              <dd>
                <Remaining amount={previousRemaining} />
              </dd>
            </div>
            <div>
              <dt>지금</dt>
              <dd>
                <Remaining amount={budget.remaining} />
              </dd>
            </div>
          </dl>
        )}
        <ul className="summary">
          {excluded.length > 0 && (
            <li>
              <b>등록하지 않은 줄 {excluded.length.toLocaleString('en-US')}건</b>
              이미 있는 거래이거나 직접 뺀 줄이에요.
            </li>
          )}
          {invalid.length > 0 && (
            <li>
              <b>오류 {invalid.length.toLocaleString('en-US')}건</b>
              엑셀에서 고친 뒤 '다른 파일 넣기'로 통째로 다시 넣으세요. 이미 등록한 줄은 빼 두어요.
            </li>
          )}
        </ul>
        {saved.length > 0 && (
          <ul className="saved-list" aria-label="등록한 거래" tabIndex={0}>
            {saved.slice(0, PAGE_SIZE).map((row) => (
              <li key={row.rowNumber}>
                <span>
                  <small>{row.rowNumber}행</small> {row.transaction.description || '(내용 없음)'}
                </span>
                <span>{signedWon(row.transaction)}</span>
              </li>
            ))}
            {saved.length > PAGE_SIZE && (
              <li>
                <span>그 밖에 {(saved.length - PAGE_SIZE).toLocaleString('en-US')}건</span>
              </li>
            )}
          </ul>
        )}
      </div>
      <footer className="panel-foot">
        <button
          type="button"
          className="button secondary"
          onClick={() => void state.checkSameFileAgain()}
        >
          같은 파일 다시 넣기
        </button>
        <button type="button" className="button primary" onClick={state.clearFile}>
          다른 파일 넣기
        </button>
      </footer>
    </>
  )
}
