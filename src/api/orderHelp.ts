import { httpClient } from '@/api/http'

/** What can be asked about an order, and the customer's reports. The server decides all of it. */
export interface OrderHelp {
  availability?: 'SYNCING' | 'UNAVAILABLE'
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
export interface BagDetails {
  received: number
  seal: 'INTACT' | 'OPEN' | 'DAMAGED' | 'UNKNOWN'
}

export interface OrderCase {
  bagDetails?: BagDetails | null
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

export interface HelpDraftSummary { id: string; kind: string }
type HelpDraftPrompt = 'SELECT_ITEMS' | 'CONFIRM_BAG_COUNT' | 'ADD_DESCRIPTION' | 'ADD_EVIDENCE' | 'REVIEW_CASE'
type SelectedItems = Array<{ id: string; quantity: number }>
export type HelpDraftAnswer = SelectedItems | BagDetails | string | string[] | null

export interface HelpDraft extends HelpDraftSummary {
  photoPreviews: Array<{ url: string; previewUrl?: string }>
  available: boolean
  caseRevision: number
  submissionPending: boolean
  submissionToSupport: boolean
  submittedCaseId: string | null
  prompt: { promptId: HelpDraftPrompt; title: string; required: boolean; allowedOptions?: HelpItem[] } | null
  transcript: Array<
    | { promptId: 'SELECT_ITEMS'; answer: SelectedItems }
    | { promptId: 'CONFIRM_BAG_COUNT'; answer: BagDetails | null }
    | { promptId: 'ADD_DESCRIPTION'; answer: string }
    | { promptId: 'ADD_EVIDENCE'; answer: string[] }
  >
}

const drafts = (orderId: string) => `/orders/${encodeURIComponent(orderId)}/help/drafts`
const draftPath = (orderId: string, id: string) => `${drafts(orderId)}/${encodeURIComponent(id)}`

export async function listHelpDrafts(orderId: string) {
  return (await httpClient.get<{ items: HelpDraftSummary[] }>(drafts(orderId))).data.items
}

export async function startHelpDraft(orderId: string, kind: string) {
  return (await httpClient.post<{ item: HelpDraft }>(drafts(orderId), { kind })).data.item
}

export async function getHelpDraft(orderId: string, id: string) {
  return (await httpClient.get<{ item: HelpDraft }>(draftPath(orderId, id))).data.item
}

export async function answerHelpDraft(orderId: string, id: string, input: {
  promptId: Exclude<HelpDraftPrompt, 'REVIEW_CASE'>; answer: HelpDraftAnswer; expectedCaseRevision: number; requestId: string
}) {
  return (await httpClient.post<{ item: HelpDraft }>(`${draftPath(orderId, id)}/answers`, input)).data.item
}

export async function submitHelpDraft(orderId: string, id: string, expectedCaseRevision: number, requestSupport = false) {
  return (await httpClient.post<{ caseId: string }>(`${draftPath(orderId, id)}/submit`, { expectedCaseRevision, requestSupport })).data.caseId
}

export async function discardHelpDraft(orderId: string, id: string, expectedCaseRevision: number) {
  await httpClient.delete(draftPath(orderId, id), { data: { expectedCaseRevision } })
}

export async function getOrderHelp(orderId: string) {
  return (await httpClient.get<OrderHelp>(`/orders/${orderId}/help`)).data
}

/** `clientRequestId` stays the same when the same report is sent again, so it can't arrive twice. */
export async function openOrderCase(
  orderId: string,
  body: { clientRequestId: string; kind: string; items: Array<{ id: string; quantity: number }>; text: string; photos: string[]; bagDetails?: BagDetails },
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
