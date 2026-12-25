interface OptionChipsProps<T extends string | number | null> {
  label: string
  options: Array<{ value: T; label: string }>
  value: T | null
  onChange: (value: T) => void
  hint?: string
  disabled?: boolean
}

/** One choice out of a few short ones. */
export function OptionChips<T extends string | number | null>({
  label,
  options,
  value,
  onChange,
  hint,
  disabled = false,
}: OptionChipsProps<T>) {
  return (
    <div aria-label={label} className="space-y-2" role="radiogroup">
      <p className="text-xs font-bold text-ink-500">{label}</p>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => {
          const selected = option.value === value
          return (
            <button
              key={String(option.value)}
              aria-checked={selected}
              className={`rounded-full border-2 px-4 py-2 text-sm font-bold transition disabled:cursor-not-allowed disabled:opacity-60 ${
                selected
                  ? 'border-nearkart-500 bg-nearkart-50 text-nearkart-700'
                  : 'border-ink-100 bg-white text-ink-700 hover:border-ink-200 hover:bg-ink-50/50'
              }`}
              disabled={disabled}
              onClick={() => onChange(option.value)}
              role="radio"
              type="button"
            >
              {option.label}
            </button>
          )
        })}
      </div>
      {hint ? <p className="text-xs font-medium leading-relaxed text-ink-500">{hint}</p> : null}
    </div>
  )
}
