import { isAxiosError } from 'axios'

import { httpClient } from '@/api/http'
import type {
  CreateOrderPayload,
  CreateOrderReviewPayload,
  OrderResponse,
  OrderReviewResponse,
} from '@/types/order'

async function createOrder(payload: CreateOrderPayload) {
  const { data } = await httpClient.post<OrderResponse>('/orders', payload)

  return data
}

export async function getCheckoutRequest(shopId: string, requestId: string) {
  const { data } = await httpClient.get<{ item: OrderResponse['item'] | null }>(
    `/orders/checkout-requests/${encodeURIComponent(shopId)}/${encodeURIComponent(requestId)}`,
  )
  return data
}

// Three looks, long enough apart for a slow server to finish.
const CHECK_AFTER_MS = [1_000, 2_500, 4_000]

/** No answer came back, so nobody here knows if the order was placed. */
export class OrderAnswerLostError extends Error {
  constructor() {
    super("The connection dropped, so we can't tell yet if your order went through. Check your internet and press the button again. You won't get it twice.")
  }
}

/**
 * Places the order. When the answer gets lost on the way (weak signal, a slow server) it looks up
 * whether the order went in, instead of telling the customer that it failed.
 */
export async function placeOrder(payload: CreateOrderPayload & { checkoutRequestId: string }): Promise<{ item: OrderResponse['item'] }> {
  try {
    return await createOrder(payload)
  } catch (error) {
    if (!isAxiosError(error)) throw error
    const { response } = error
    if (response && response.status < 502 && response.data?.details?.code !== 'CHECKOUT_IN_PROGRESS') throw error

    for (const wait of CHECK_AFTER_MS) {
      await new Promise((resolve) => setTimeout(resolve, wait))
      const { item } = await getCheckoutRequest(payload.shopId, payload.checkoutRequestId).catch(() => ({ item: null }))
      if (item) return { item }
    }
    throw response ? error : new OrderAnswerLostError()
  }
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
export async function respondToPartialFulfilment(orderId: string, accepted: boolean, replacementIds: string[]) {
  const { data } = await httpClient.post<OrderResponse>(`/orders/${orderId}/partial-response`, {
    accepted,
    replacementIds,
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

/** A wrong flat, phone or note on a running order. */
export async function updateDeliveryDetails(
  orderId: string,
  payload: {
    deliveryAddressLine1: string
    deliveryAddressLine2: string
    landmark: string
    customerPhone: string
    notes: string
  },
) {
  const { data } = await httpClient.patch<OrderResponse>(`/orders/${orderId}/delivery-details`, payload)
  return data
}

/** "Don't send this driver again", changed after the review. */
export async function setAvoidDriver(orderId: string, avoid: boolean) {
  await httpClient.put(`/orders/${orderId}/avoid-driver`, { avoid })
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
