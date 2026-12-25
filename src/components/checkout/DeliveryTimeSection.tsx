import { OptionChips } from '@/components/checkout/OptionChips'
import { capitalize, dayText, hoursText, type DeliverySlot } from '@/utils/deliveryWindow'

interface DeliveryTimeSectionProps {
  slots: DeliverySlot[]
  /** The start of the chosen hour. Null = as soon as possible. */
  value: string | null
  onChange: (from: string | null) => void
  /** Why it can't come right away; null when it can. */
  notNow: string | null
  disabled: boolean
}

/** Right away, or one of the hours all shops of the basket can do. */
export function DeliveryTimeSection({ slots, value, onChange, notNow, disabled }: DeliveryTimeSectionProps) {
  const days = [...new Set(slots.map((slot) => dayText(slot.from)))]
  const chosen = slots.find((slot) => slot.from === value)
  const day = chosen ? dayText(chosen.from) : days[0]
  const later = notNow !== null || value !== null

  return (
    <div className="space-y-6">
      {notNow ? (
        <p className="rounded-2xl bg-amber-50 p-4 text-sm font-medium leading-relaxed text-amber-900" role="alert">
          {notNow}
        </p>
      ) : (
        <OptionChips
          disabled={disabled}
          label="Delivery"
          onChange={(choice) => onChange(choice === 'NOW' ? null : (value ?? slots[0]?.from ?? null))}
          options={[
            { value: 'NOW', label: 'As soon as possible' },
            { value: 'LATER', label: 'Choose a time' },
          ]}
          value={later ? 'LATER' : 'NOW'}
        />
      )}
      {later && slots.length > 0 ? (
        <>
          {days.length > 1 ? (
            <OptionChips
              disabled={disabled}
              label="Day"
              onChange={(name) => onChange(slots.find((slot) => dayText(slot.from) === name)?.from ?? null)}
              options={days.map((name) => ({ value: name, label: capitalize(name) }))}
              value={day ?? null}
            />
          ) : null}
          <OptionChips
            disabled={disabled}
            label={days.length > 1 ? 'Time' : `Time, ${day}`}
            onChange={onChange}
            options={slots
              .filter((slot) => dayText(slot.from) === day)
              .map((slot) => ({ value: slot.from, label: hoursText(slot) }))}
            value={chosen?.from ?? null}
          />
        </>
      ) : null}
    </div>
  )
}
