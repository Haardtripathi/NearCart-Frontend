import { useState } from 'react'

import { updateDeliveryDetails } from '@/api/orders'
import type { Order } from '@/types/order'
import { getApiErrorMessage } from '@/utils/api'

const FIELDS = [
  { key: 'deliveryAddressLine1', label: 'Flat, house, street', maxLength: 200 },
  { key: 'deliveryAddressLine2', label: 'Building or area (optional)', maxLength: 200 },
  { key: 'landmark', label: 'Landmark (optional)', maxLength: 200 },
  { key: 'customerPhone', label: 'Phone at the door', maxLength: 20 },
  { key: 'notes', label: 'Note for the driver (optional)', maxLength: 1000 },
] as const

/** Wrong flat, landmark or phone on an order that is already running. The place on the map stays. */
export function EditDeliveryForm({ order, onSaved, onClose }: { order: Order; onSaved: () => Promise<void>; onClose: () => void }) {
  const [values, setValues] = useState({
    deliveryAddressLine1: order.deliveryAddressLine1,
    deliveryAddressLine2: order.deliveryAddressLine2 ?? '',
    landmark: order.landmark ?? '',
    customerPhone: order.customerPhone,
    notes: order.notes ?? '',
  })
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (!values.deliveryAddressLine1.trim()) {
      setError('Write the flat or house and the street.')
      return
    }
    setIsSaving(true)
    setError(null)
    try {
      await updateDeliveryDetails(order.id, values)
      await onSaved()
      onClose()
    } catch (reason) {
      setError(getApiErrorMessage(reason, "This couldn't be saved. Please try again."))
      setIsSaving(false)
    }
  }

  return (
    <form className="space-y-3" onSubmit={(event) => void save(event)}>
      <p>
        The shop{order.driverName ? ' and your driver see' : ' sees'} the change at once. The place on the map stays the
        same. To go somewhere else, please call the shop.
      </p>
      {FIELDS.map((field) => (
        <label key={field.key} className="block space-y-1">
          <span className="font-bold text-ink-700">{field.label}</span>
          <input
            className="w-full rounded-xl border border-ink-100 bg-white px-3 py-2 text-sm text-ink-900 outline-none focus:border-nearkart-300"
            maxLength={field.maxLength}
            onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))}
            type={field.key === 'customerPhone' ? 'tel' : 'text'}
            value={values[field.key]}
          />
        </label>
      ))}
      {error ? <p className="font-semibold text-rose-600" role="alert">{error}</p> : null}
      <div className="flex gap-2">
        <button className="rounded-xl bg-nearkart-600 px-4 py-2 font-bold text-white disabled:opacity-60" disabled={isSaving} type="submit">
          {isSaving ? 'Saving…' : 'Save'}
        </button>
        <button className="rounded-xl border border-ink-100 bg-white px-4 py-2 font-bold text-ink-700" disabled={isSaving} onClick={onClose} type="button">
          Close
        </button>
      </div>
    </form>
  )
}
