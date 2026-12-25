import type { Order } from '@/types/order'
import { formatCurrency } from '@/utils/formatCurrency'
import { describeRoad, upiPayLink } from '@/utils/orderRoad'

/** What the driver reported: at the door, running late, or the shop was closed. */
export function RoadNotice({ order }: { order: Order }) {
  const owes = order.paymentMethod === 'COD' && order.paymentStatus !== 'PAID'
  const note = describeRoad(order, owes ? formatCurrency(order.sameTrip?.cashToPay ?? order.totalAmount) : null)
  if (!note) return null

  const atDoor = note.kind === 'atDoor'
  const pay = order.road?.payByUpi ?? null
  return (
    <div
      aria-live="polite"
      className={`rounded-2xl border p-5 ${atDoor ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'}`}
    >
      <p className="text-lg font-bold text-ink-900">{note.title}</p>
      <p className="mt-1 text-sm text-ink-600">{note.text}</p>
      {pay ? (
        // A UPI link opens an app on this device: only phones have one.
        <div className="mt-4 md:hidden">
          <a className="flex h-12 items-center justify-center rounded-xl bg-nearkart-600 px-5 text-sm font-bold text-white" href={upiPayLink(pay, order.orderNumber)}>
            Pay {formatCurrency(pay.amount)} by UPI
          </a>
          <p className="mt-2 text-center text-xs text-ink-500">Take your order first, then pay {pay.payeeName}. Cash is fine too.</p>
        </div>
      ) : null}
    </div>
  )
}
