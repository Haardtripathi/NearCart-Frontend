import { httpClient } from '@/api/http'

/** What can be asked about an order, and the customer's reports. The server decides all of it. */
export interface OrderHelp {
  answers: Array<{ id: string; title: string; text: string; chat: 'SHOP' | 'DRIVER' | null }>
  topics: HelpTopic[]
  /** What can still be reported; `quantity` = how many are left to report. */
  items: HelpItem[]
  cases: OrderCase[]
}
export interface HelpTopic {
  kind: string
  title: string
  question: string
  textRequired: boolean
  pickItems: boolean
  goesTo: 'SHOP' | 'NEARCART'
}
export interface HelpItem {
  id: string
  name: string
  quantity: number
  unitPrice: number
}
export interface OrderCase {
  id: string
  title: string
  status: 'WAITING_SHOP' | 'WAITING_ADMIN' | 'WAITING_CUSTOMER' | 'CLOSED'
  items: HelpItem[]
  description: string | null
  photos: string[]
  createdAt: string
  shopAnswerBy: string | null
  decision: { paybackAmount: number; note: string | null; by: 'SHOP' | 'ADMIN'; payer: 'SHOP' | 'NEARCART' } | null
  events: Array<{
    id: string
    side: 'CUSTOMER' | 'SHOP' | 'ADMIN' | 'SYSTEM'
    type: 'MESSAGE' | 'PAYBACK' | 'NO_PAYBACK' | 'TO_ADMIN' | 'CONFIRMED' | 'CLOSED'
    text: string | null
    amount: number | null
    createdAt: string
  }>
  actions: { message: boolean; accept: boolean; toAdmin: boolean }
  order: { shopName: string }
}

export const newHelpId = () => `h_${crypto.getRandomValues(new Uint32Array(4)).join('_')}`

export async function getOrderHelp(orderId: string) {
  return (await httpClient.get<OrderHelp>(`/orders/${orderId}/help`)).data
}

/** `clientRequestId` stays the same when the same report is sent again, so it can't arrive twice. */
export async function openOrderCase(
  orderId: string,
  body: { clientRequestId: string; kind: string; items: Array<{ id: string; quantity: number }>; text: string; photos: string[] },
) {
  return (await httpClient.post<{ item: OrderCase }>(`/orders/${orderId}/help/cases`, body)).data.item
}

export async function actOnOrderCase(
  orderId: string,
  caseId: string,
  action: 'messages' | 'accept' | 'ask-nearcart',
  body: object = {},
) {
  return (await httpClient.post<{ item: OrderCase }>(`/orders/${orderId}/help/cases/${caseId}/${action}`, body)).data.item
}
