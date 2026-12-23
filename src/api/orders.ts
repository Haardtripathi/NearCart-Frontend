import { httpClient } from '@/api/http'
import type {
  CreateOrderPayload,
  CreateOrderReviewPayload,
  OrderResponse,
  OrderReviewResponse,
} from '@/types/order'

export async function createOrder(payload: CreateOrderPayload) {
  const { data } = await httpClient.post<OrderResponse>('/orders', payload)

  return data
}

export async function getCheckoutRequest(shopId: string, requestId: string) {
  const { data } = await httpClient.get<{ item: OrderResponse['item'] | null }>(
    `/orders/checkout-requests/${encodeURIComponent(shopId)}/${encodeURIComponent(requestId)}`,
  )
  return data
}

export async function getOrderById(orderId: string) {
  const { data } = await httpClient.get<OrderResponse>(`/orders/${orderId}`)

  return data
}

export async function cancelOrder(orderId: string) {
  const { data } = await httpClient.post<OrderResponse>(`/orders/${orderId}/cancel`)

  return data
}

/** The customer's answer to a shop's partial-fulfilment proposal: accept the reduced order, or
 *  decline it (which cancels the order). */
export async function respondToPartialFulfilment(orderId: string, accepted: boolean) {
  const { data } = await httpClient.post<OrderResponse>(`/orders/${orderId}/partial-response`, {
    accepted,
  })

  return data
}

/** Reopens a just-placed order for a moment so the customer can add items; the shop waits. */
export async function startAddingItems(orderId: string) {
  const { data } = await httpClient.post<OrderResponse>(`/orders/${orderId}/add-items/start`)
  return data
}

/** The customer adds nothing after all: the shop stops waiting. */
export async function stopAddingItems(orderId: string) {
  const { data } = await httpClient.post<OrderResponse>(`/orders/${orderId}/add-items/cancel`)
  return data
}

export async function addItemsToOrder(
  orderId: string,
  payload: {
    requestId: string
    items: Array<{ productId: string; variantId: string | null; quantity: number; expectedPrice: number }>
  },
) {
  const { data } = await httpClient.post<OrderResponse>(`/orders/${orderId}/add-items`, payload)
  return data
}

/** Uploads one photo for a photo item and returns its URL. */
async function uploadPhoto(photo: Blob, path: string) {
  const form = new FormData()
  form.append('file', photo, 'item.jpg')
  const { data } = await httpClient.post<{ item: { url: string; previewUrl?: string } }>(path, form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 60_000,
  })
  return data.item
}

export async function uploadOrderPhoto(photo: Blob) {
  return (await uploadPhoto(photo, '/customer/order-photos')).url
}

export async function uploadIssuePhoto(photo: Blob, orderId: string) {
  return uploadPhoto(photo, `/orders/${encodeURIComponent(orderId)}/help/photos`)
}

/** Which priced photo items the customer wants; the others are removed from the order. */
export async function respondToPhotoItems(orderId: string, acceptedItemIds: string[]) {
  const { data } = await httpClient.post<OrderResponse>(`/orders/${orderId}/photo-items/respond`, {
    acceptedItemIds,
  })
  return data
}

export async function submitOrderReview(
  orderId: string,
  payload: CreateOrderReviewPayload,
) {
  const { data } = await httpClient.post<OrderReviewResponse>(
    `/orders/${orderId}/review`,
    payload,
  )

  return data
}
