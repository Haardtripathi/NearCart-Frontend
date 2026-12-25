import type { Order } from '@/types/order'

const DELAY_REASONS: Record<string, string> = {
  TRAFFIC: 'heavy traffic',
  RAIN: 'rain',
  VEHICLE: 'a vehicle problem',
  SHOP: 'a long wait at a shop',
}

export interface RoadNote {
  kind: 'atDoor' | 'late' | 'shopClosed' | 'packing'
  title: string
  text: string
}

/** What the driver last reported, as one short note for the customer. Null = nothing to say. */
export function describeRoad(order: Pick<Order, 'road' | 'driverName' | 'shopName'>, cashToPay: string | null): RoadNote | null {
  const road = order.road
  if (!road) return null
  const driver = order.driverName ?? 'Your driver'
  if (road.atDoorSince) {
    return {
      kind: 'atDoor',
      title: `${driver} is at your door`,
      text: cashToPay ? `Please keep ${cashToPay} ready and take your order.` : 'Please take your order. There is nothing to pay.',
    }
  }
  if (road.shopClosed) {
    return {
      kind: 'shopClosed',
      title: 'The shop was closed',
      text: `The driver couldn't collect your order. We've told ${order.shopName}. You can wait, or cancel for free below.`,
    }
  }
  if (road.delay?.reason === 'PACKING') {
    const until = new Date(road.delay.until).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase()
    return { kind: 'packing', title: 'The shop needs a little longer', text: `${order.shopName} is busy. Your order should be packed by about ${until}.` }
  }
  if (road.delay) {
    const why = DELAY_REASONS[road.delay.reason]
    return { kind: 'late', title: `About ${road.delay.minutes} minutes late`, text: `${driver} told us${why ? ` it's because of ${why}` : ' it will take longer'}. Your order is still coming.` }
  }
  if (road.late) {
    return { kind: 'late', title: 'This is taking longer than usual', text: `We've asked ${driver} what happened. You can also call.` }
  }
  return null
}

/** Opens the customer's own UPI app with everything filled in. */
export function upiPayLink(pay: { upiId: string; payeeName: string; amount: number }, orderNumber: string): string {
  const query = [
    ['pa', pay.upiId],
    ['pn', pay.payeeName],
    ['am', pay.amount.toFixed(2)],
    ['cu', 'INR'],
    ['tn', `NearCart ${orderNumber}`],
  ]
  return `upi://pay?${query.map(([key, value]) => `${key}=${encodeURIComponent(value!)}`).join('&')}`
}
