/** "Order for later": one-hour windows, always on the full hour. Shops and customers are in India. */

export interface DeliverySlot {
  from: string
  until: string
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function dayText(iso: string, now = new Date()): string {
  const date = new Date(iso)
  const midnight = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime()
  const days = Math.round((midnight(date) - midnight(now)) / 86_400_000)
  if (days === 0) return 'today'
  if (days === 1) return 'tomorrow'
  return `${DAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}`
}

function clock(iso: string): [string, string] {
  const date = new Date(iso)
  const minutes = date.getMinutes()
  return [`${date.getHours() % 12 || 12}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''}`, date.getHours() < 12 ? 'AM' : 'PM']
}

/** "8–9 AM", "11 AM–12 PM" */
export function hoursText({ from, until }: DeliverySlot): string {
  const [start, startHalf] = clock(from)
  const [end, endHalf] = clock(until)
  return `${start}${startHalf === endHalf ? '' : ` ${startHalf}`}–${end} ${endHalf}`
}

/** "tomorrow, 8–9 AM". Null = as soon as possible. */
export function windowText(order: { deliverFrom?: string | null; deliverUntil?: string | null }): string | null {
  if (!order.deliverFrom || !order.deliverUntil) return null
  return `${dayText(order.deliverFrom)}, ${hoursText({ from: order.deliverFrom, until: order.deliverUntil })}`
}

/** "9 PM" today, "tomorrow 12:53 AM": after "until". */
export function untilText(iso: string): string {
  const day = dayText(iso)
  return [day === 'today' ? '' : day, ...clock(iso)].filter(Boolean).join(' ')
}

/** "tomorrow from 9 AM" */
export function fromText(iso: string): string {
  return `${dayText(iso)} from ${clock(iso).join(' ')}`
}

/** The hours every shop of the basket can do. */
export function commonSlots(lists: DeliverySlot[][]): DeliverySlot[] {
  const [first = [], ...rest] = lists
  return first.filter((slot) => rest.every((list) => list.some((other) => other.from === slot.from)))
}

export const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
