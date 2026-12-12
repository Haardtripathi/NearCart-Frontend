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
