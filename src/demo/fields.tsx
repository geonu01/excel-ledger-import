import { ChevronDown } from 'lucide-react'
import { useId } from 'react'

interface Option {
  value: string
  label: string
}

export function SelectField({
  label,
  value,
  options,
  onChange,
  placeholder,
  hint,
  required = false,
  ask = false,
}: {
  label: string
  value: string
  options: readonly Option[]
  onChange: (value: string) => void
  placeholder?: string
  hint?: string
  required?: boolean
  /** 답이 꼭 필요한 질문을 눈에 띄게 한다 */
  ask?: boolean
}) {
  const id = useId()
  return (
    <div className="field" data-ask={ask || undefined}>
      <label htmlFor={id}>{label}</label>
      <div className="select">
        <select
          id={id}
          value={value}
          required={required}
          aria-describedby={hint ? `${id}-hint` : undefined}
          onChange={(event) => onChange(event.target.value)}
        >
          {placeholder !== undefined && (
            <option value="" disabled={required}>
              {placeholder}
            </option>
          )}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <ChevronDown size={16} aria-hidden="true" />
      </div>
      {hint && (
        <p id={`${id}-hint`} className="hint">
          {hint}
        </p>
      )}
    </div>
  )
}

export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
  example,
  hint,
  ask = false,
}: {
  label: string
  /** 아직 답하지 않았으면 undefined */
  value: T | undefined
  options: ReadonlyArray<{ value: T; label: string }>
  onChange: (value: T) => void
  /** 질문이 가리키는 파일 속 한 줄 */
  example?: string | undefined
  hint?: string
  /** 답이 꼭 필요한 질문을 눈에 띄게 한다 */
  ask?: boolean
}) {
  const name = useId()
  return (
    <fieldset
      className="field choice"
      data-ask={ask || undefined}
      aria-describedby={hint ? `${name}-hint` : undefined}
    >
      <legend>{label}</legend>
      {example && <p className="example">{example}</p>}
      {hint && (
        <p id={`${name}-hint`} className="hint">
          {hint}
        </p>
      )}
      <div>
        {options.map((option) => (
          <label key={option.value}>
            <input
              type="radio"
              name={name}
              checked={option.value === value}
              onChange={() => onChange(option.value)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
