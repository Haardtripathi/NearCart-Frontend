import { useDeliveryCoordinates } from '@/hooks/useDeliveryCoordinates'
import { useServiceNotices } from '@/hooks/useServiceNotices'
import { untilText } from '@/utils/deliveryWindow'

/** Messages from NearCart for the place the customer orders to: heavy rain, a curfew. */
export function NoticeBanner() {
  const { coordinates } = useDeliveryCoordinates({ enableDeviceLocation: false })
  const notices = useServiceNotices(coordinates?.latitude, coordinates?.longitude)
  if (notices.length === 0) return null

  return (
    <div className="space-y-2 pb-6 print:hidden">
      {notices.map((notice) => (
        <section
          key={notice.id}
          className={`rounded-2xl border p-4 text-sm ${
            notice.pausesOrders ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-sky-200 bg-sky-50 text-sky-900'
          }`}
          role="alert"
        >
          <p className="font-bold">{notice.title}</p>
          <p className="mt-1">
            {notice.message}
            {notice.pausesOrders ? ` No deliveries until ${untilText(notice.endsAt)}. You can still order for later.` : ''}
          </p>
        </section>
      ))}
    </div>
  )
}
