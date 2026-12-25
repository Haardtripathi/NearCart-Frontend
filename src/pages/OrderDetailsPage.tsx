import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'

import { cancelOrder, getOrderById, respondToPartialFulfilment } from '@/api/orders'
import { validateCart } from '@/api/shops'
import { PageHeader } from '@/components/PageHeader'
import { StatusPill } from '@/components/StatusPill'
import { AddItemsCard } from '@/components/order/AddItems'
import { EditDeliveryForm } from '@/components/order/EditDeliveryForm'
import { OrderChats } from '@/components/order/OrderChats'
import { OrderHelp } from '@/components/order/OrderHelp'
import { PartialProposalCard } from '@/components/order/PartialProposalCard'
import { PrintedBill } from '@/components/order/PrintedBill'
import { RoadNotice } from '@/components/order/RoadNotice'
import { OrderStatusTimeline } from '@/components/order/OrderStatusTimeline'
import { PhotoPricesCard, PhotoThumbnails } from '@/components/photo/PhotoPricesCard'
import { OrderReviewForm, SubmittedOrderReview } from '@/components/order/OrderReviewForm'
import { useCartStore } from '@/store/cartStore'
import type { Order, OrderReviewSummary } from '@/types/order'
import { getApiErrorMessage } from '@/utils/api'
import { windowText } from '@/utils/deliveryWindow'
import { formatCurrency } from '@/utils/formatCurrency'
import { formatDateTime } from '@/utils/formatDateTime'
import { ORDER_STATUS_LABELS, ORDER_STATUS_TONES } from '@/utils/orderStatus'
import { formatWeatherSurchargeLabel } from '@/utils/weatherSurcharge'

// Mirrors the backend's `TERMINAL_ORDER_STATUSES` (`orders.service.ts`) — once an order reaches
// one of these, nothing about it changes server-side anymore, so polling for updates is pointless.
const TERMINAL_ORDER_STATUSES = new Set<Order['status']>(['DELIVERED', 'REJECTED', 'CANCELLED'])

const PRE_PICKUP_STATUSES = new Set<Order['status']>(['ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP'])

/**
 * "Finding a driver…" while an offer is out but unanswered — the backend names the offered driver
 * straight away, and showing that name read as "X is coming" even when X then declined. Only once
 * the driver accepts (`driverAcceptedAt`) do we say who is on the way. Null when there's nothing
 * to say (no driver step yet, already picked up, or an older backend without the field).
 */
function describeDriverStatus(order: Order): { text: string; waiting: boolean } | null {
  if (order.status === 'OUT_FOR_DELIVERY') {
    return order.driverName ? { text: `${order.driverName} is on the way to you`, waiting: false } : null
  }
  if (!PRE_PICKUP_STATUSES.has(order.status) || order.driverAcceptedAt === undefined) {
    return null
  }
  if (order.driverName && order.driverAcceptedAt) {
    return { text: `${order.driverName} is on the way to pick up your order`, waiting: false }
  }
  if (order.driverName || order.status === 'READY_FOR_PICKUP') {
    return { text: 'Finding a driver…', waiting: true }
  }
  return null
}

/** Why the items may differ from what was ordered, or what happens if one is missing. */
function itemsNote(order: Order): string | null {
  const proposal = order.partialFulfilment
  if (proposal?.state === 'AWAITING_CUSTOMER') return "This is what you ordered. The shop's new list is in the request above."
  if (proposal?.state === 'ACCEPTED') {
    return order.ifMissing === 'SEND_REST'
      ? 'Not everything was in the shop. As you asked, it sends the rest.'
      : 'Changed by the shop, approved by you.'
  }
  return order.ifMissing === 'SEND_REST' && order.status === 'PENDING_CONFIRMATION'
    ? 'If something is missing, the shop sends the rest.'
    : null
}

// How often to silently re-check order status while this page is open and the order is still
// active. 18s: frequent enough to feel close to live for a customer watching their order, not so
// frequent it meaningfully increases backend load for a single open tab.
const ORDER_POLL_INTERVAL_MS = 18_000

export function OrderDetailsPage() {
  const { orderId = '' } = useParams()
  return <OrderDetails key={orderId} orderId={orderId} />
}

function OrderDetails({ orderId }: { orderId: string }) {
  const navigate = useNavigate()
  const cartsByShop = useCartStore((state) => state.carts)
  const replaceShopCart = useCartStore((state) => state.replaceShopCart)
  const [chatWith, setChatWith] = useState<{ side: 'SHOP' | 'DRIVER' } | null>(null)
  const [order, setOrder] = useState<Order | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [isCancelling, setIsCancelling] = useState(false)
  const [isReordering, setIsReordering] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [cancelErrorMessage, setCancelErrorMessage] = useState<string | null>(null)
  const [reorderErrorMessage, setReorderErrorMessage] = useState<string | null>(null)
  const [isEditingDelivery, setIsEditingDelivery] = useState(false)
  const [partialAction, setPartialAction] = useState<'accept' | 'decline' | null>(null)
  const [partialErrorMessage, setPartialErrorMessage] = useState<string | null>(null)
  const latestRead = useRef(0)

  const loadOrder = useCallback(
    async ({ silent }: { silent: boolean }) => {
      if (!orderId) {
        return
      }
      const read = ++latestRead.current

      if (silent) {
        setIsRefreshing(true)
      }

      try {
        const response = await getOrderById(orderId)
        if (read === latestRead.current) {
          setOrder(response.item)
          setErrorMessage(null)
        }
      } catch (error) {
        if (read === latestRead.current) {
          setErrorMessage(getApiErrorMessage(error, 'Unable to load order details right now.'))
        }
      } finally {
        if (read === latestRead.current) {
          setIsLoading(false)
          setIsRefreshing(false)
        }
      }
    },
    [orderId],
  )

  useEffect(() => {
    void loadOrder({ silent: false })
    return () => { latestRead.current += 1 }
  }, [loadOrder])

  useEffect(() => {
    // Keyed off `order?.status` (a stable primitive), not `order` itself — `order` gets a brand-
    // new object reference on every fetch (see `loadOrder`'s `setOrder(response.item)`), which
    // would otherwise tear down and restart this interval on every single poll tick even when
    // the status hasn't changed. Keying off `status` means the interval is only reset when the
    // order genuinely transitions to a new status (or on the terminal check re-evaluating).
    if (!order || TERMINAL_ORDER_STATUSES.has(order.status)) {
      return
    }

    const intervalId = window.setInterval(() => {
      void loadOrder({ silent: true })
    }, ORDER_POLL_INTERVAL_MS)

    return () => {
      window.clearInterval(intervalId)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally keyed off order?.status, see comment above
  }, [order?.status, loadOrder])

  function handleReviewSubmitted(review: OrderReviewSummary) {
    setOrder((currentOrder) => (currentOrder ? { ...currentOrder, review } : currentOrder))
    // The driver's stars are only in the order itself.
    void loadOrder({ silent: true })
  }

  async function handleCancelOrder() {
    if (!order) {
      return
    }

    const confirmed = window.confirm(
      order.road?.shopClosed
        ? 'The shop was closed when the driver came, so cancelling is free. Cancel this order?'
        : order.cancelReason === 'NO_DRIVER'
        ? `Cancel order #${order.orderNumber}? No driver has taken it yet, so cancelling is free. This can't be undone.`
        : order.cancelReason === 'NOT_PACKED'
          ? `Cancel order #${order.orderNumber}? The shop has not packed it yet, so cancelling is free. This can't be undone.`
          : order.cancelReason === 'ITEMS_MISSING'
          ? `Cancel order #${order.orderNumber}? The shop doesn't have everything you ordered, so cancelling is free. This can't be undone.`
          : `Cancel order #${order.orderNumber}? This can't be undone.`,
    )

    if (!confirmed) {
      return
    }

    setIsCancelling(true)
    setCancelErrorMessage(null)

    try {
      const response = await cancelOrder(order.id)
      // A poll that started before cancellation may still contain the pre-cancellation status.
      latestRead.current += 1
      setOrder(response.item)
      setErrorMessage(null)
      setIsRefreshing(false)
    } catch (error) {
      // 409 means the shop already acted on the order (or it was already cancelled) — surface
      // the backend's own message rather than inventing a different one, same convention as
      // `getServiceAreaErrorInfo`/`formatServiceAreaMessage` use for the delivery-radius error.
      setCancelErrorMessage(
        getApiErrorMessage(error, 'Unable to cancel this order right now.'),
      )
      // The server has already recorded the shop's real status (e.g. it confirmed the order a
      // moment ago) — re-read so the page shows it instead of the stale "pending".
      void loadOrder({ silent: true })
    } finally {
      setIsCancelling(false)
    }
  }

  /**
   * The customer's answer to a shop's partial-fulfilment proposal. The web app used to have no UI
   * for this at all (mobile-only), so a web customer's order sat waiting for an answer they could
   * not give until the proposal expired and the order was cancelled. Mirrors mobile's
   * OrderDetailScreen: accepting sends the reduced order back to the shop to confirm; declining
   * cancels it.
   */
  async function handlePartialResponse(accepted: boolean, replacementIds: string[] = []) {
    if (!order) {
      return
    }

    if (
      !accepted &&
      !window.confirm(`Cancel order #${order.orderNumber}? You can't undo this.`)
    ) {
      return
    }

    setPartialAction(accepted ? 'accept' : 'decline')
    setPartialErrorMessage(null)

    try {
      const response = await respondToPartialFulfilment(order.id, accepted, replacementIds)

      // The shop had already rejected/cancelled (or otherwise moved) the order, so there was
      // nothing left to answer — say so, next to the real status the re-read below shows.
      if (response.item.responseIgnored) {
        setPartialErrorMessage(
          `The shop had already updated this order before your answer arrived — it is now ${ORDER_STATUS_LABELS[response.item.status].toLowerCase()}.`,
        )
      }

      // Re-read rather than trusting the POST body: the detail endpoint is the one that carries
      // tracking + the proposal's new state.
      await loadOrder({ silent: true })
    } catch (error) {
      setPartialErrorMessage(
        getApiErrorMessage(
          error,
          accepted ? "We couldn't send your approval to the shop." : "We couldn't cancel your order just now.",
        ),
      )
    } finally {
      setPartialAction(null)
    }
  }

  // New feature: "Reorder" — mirrors mobile's OrderDetailScreen.tsx's `performReorder` exactly
  // (same two-step validate-then-replace flow, same "some items skipped" messaging), which the
  // web app never had despite the mobile app already shipping it. Re-validates against the
  // shop's current live stock/pricing (not a blind copy of the old order — items may have
  // changed price or gone out of stock since) via the same `/public/cart/validate` endpoint
  // checkout itself uses, so nothing here needs new backend surface.
  async function performReorder() {
    if (!order) {
      return
    }

    setIsReordering(true)
    setReorderErrorMessage(null)

    try {
      const requestItems = order.items.filter((item) => !item.photoStatus).map((item) => ({
        productId: item.inventoryProductId ?? item.storeProductId,
        variantId: item.inventoryVariantId,
        quantity: item.quantity,
      }))

      const validation = await validateCart({ shopId: order.shopId, items: requestItems, forLater: true })
      const appliedItems = validation.item.appliedItems

      if (appliedItems.length === 0) {
        setReorderErrorMessage('None of the items from this order are available right now.')
        return
      }

      // Multi-shop basket: only this shop's section is replaced; other shops stay in the basket.
      replaceShopCart({
        shopId: validation.item.shop.id,
        shopName: validation.item.shop.name,
        items: [...appliedItems.map((item) => ({
          cartItemId: `${item.productId}:${item.variantId ?? 'default'}`,
          productId: item.productId,
          variantId: item.variantId,
          shopId: validation.item.shop.id,
          shopName: validation.item.shop.name,
          name: item.name ?? 'Unavailable item',
          description: item.description ?? null,
          brand: item.brand?.name ?? null,
          category: item.category?.name ?? null,
          unitLabel: item.packSize ?? null,
          image: item.image ?? null,
          price: item.price ?? 0,
          mrp: item.mrp ?? null,
          stockQty: item.availableQty,
          stockStatus: item.stockStatus,
          quantity: item.quantity,
        })), ...(cartsByShop[validation.item.shop.id]?.items.filter((item) => item.photo) ?? [])],
      })

      navigate('/cart')
    } catch (error) {
      setReorderErrorMessage(getApiErrorMessage(error, 'Unable to reorder right now.'))
    } finally {
      setIsReordering(false)
    }
  }

  function handleReorder() {
    if (!order) {
      return
    }

    const existingSection = cartsByShop[order.shopRecordId ?? ''] ?? cartsByShop[order.shopId]
    if (existingSection && existingSection.items.length > 0) {
      const confirmed = window.confirm(
        `Your basket already has items from ${existingSection.shopName}. Replace them with the items from this order?`,
      )

      if (!confirmed) {
        return
      }
    }

    void performReorder()
  }

  const driverStatus = order ? describeDriverStatus(order) : null
  const deliveryPhotos = order?.deliveryProofPhotoUrls?.length
    ? order.deliveryProofPhotoUrls
    : order?.deliveryProofPhotoUrl
      ? [order.deliveryProofPhotoUrl]
      : []

  const isFinished = order ? TERMINAL_ORDER_STATUSES.has(order.status) : false

  return (
    <>
    {order ? <PrintedBill order={order} /> : null}
    <div className="space-y-12 print:hidden">
      <PageHeader
        eyebrow="Order Tracking"
        title={order ? `Order #${order.orderNumber}` : 'Order details'}
        description={order ? `Order placed at ${order.shopName} on ${formatDateTime(order.placedAt)}.` : 'Loading order details...'}
      />

      {errorMessage ? (
        <section className="rounded-2xl border border-accent-100 bg-accent-50/60 p-4 text-sm text-accent-700">
          {errorMessage}
        </section>
      ) : null}

      {cancelErrorMessage ? (
        <section className="rounded-2xl border border-accent-100 bg-accent-50/60 p-4 text-sm text-accent-700">
          {cancelErrorMessage}
        </section>
      ) : null}

      {partialErrorMessage ? (
        <section className="rounded-2xl border border-accent-100 bg-accent-50/60 p-4 text-sm text-accent-700">
          {partialErrorMessage}
        </section>
      ) : null}

      {reorderErrorMessage ? (
        <section className="rounded-2xl border border-accent-100 bg-accent-50/60 p-4 text-sm text-accent-700">
          {reorderErrorMessage}
        </section>
      ) : null}

      {isLoading ? (
        <div className="h-96 animate-pulse rounded-[3rem] bg-ink-50" />
      ) : order ? (
        <div className="grid gap-12 lg:grid-cols-[1fr_350px]">
          <div className="min-w-0 space-y-8">
            {/* Status Header */}
            <div className="flex flex-col gap-4 rounded-[2.5rem] border border-ink-100 bg-white p-6 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-8">
              <div className="flex min-w-0 items-center gap-4 sm:gap-6">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-nearkart-50 text-2xl sm:h-16 sm:w-16 sm:text-3xl">
                  📦
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-nearkart-600">Current Status</p>
                  <div className="mt-1 flex flex-wrap items-center gap-2 sm:gap-3">
                    {order.status === 'PENDING_CONFIRMATION' && (order.inventorySyncStatus === 'PENDING' || order.inventorySyncStatus === 'FAILED')
                      ? <span className="text-sm text-ink-600">Waiting to reach shop</span>
                      : <StatusPill
                      label={
                        order.partialFulfilment?.state === 'AWAITING_CUSTOMER' ||
                        (order.status === 'PENDING_CONFIRMATION' && order.items.some((item) => item.photoStatus === 'PRICED'))
                          ? 'Waiting for you'
                          : ORDER_STATUS_LABELS[order.status]
                      }
                      tone={ORDER_STATUS_TONES[order.status]}
                    />}
                    <button
                      className="rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-nearkart-200 hover:text-nearkart-700 disabled:cursor-not-allowed disabled:opacity-60"
                      disabled={isRefreshing}
                      onClick={() => void loadOrder({ silent: true })}
                      type="button"
                    >
                      {isRefreshing ? 'Refreshing…' : 'Refresh status'}
                    </button>
                    {order.isCancellable && order.partialFulfilment?.state !== 'AWAITING_CUSTOMER' ? (
                      <button
                        className="rounded-full border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60"
                        disabled={isCancelling}
                        onClick={() => void handleCancelOrder()}
                        type="button"
                      >
                        {isCancelling ? 'Cancelling…' : 'Cancel order'}
                      </button>
                    ) : null}
                    {order.items.some((item) => !item.photoStatus) ? (
                      <button
                        className="rounded-full border border-nearkart-200 bg-white px-3 py-1.5 text-xs font-semibold text-nearkart-700 transition hover:bg-nearkart-50 disabled:cursor-not-allowed disabled:opacity-60"
                        disabled={isReordering}
                        onClick={handleReorder}
                        type="button"
                      >
                        {isReordering ? 'Adding to cart…' : 'Reorder'}
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
              <div className="shrink-0 sm:text-right">
                <p className="text-[10px] font-bold uppercase tracking-wider text-ink-400">Shop Contact</p>
                <p className="text-sm font-bold text-ink-900">{order.shopName}</p>
              </div>
            </div>

            <AddItemsCard
              onOrder={(updated) => {
                // A poll that started before this change must not put the old order back.
                latestRead.current += 1
                setIsRefreshing(false)
                setOrder(updated)
              }}
              order={order}
            />

            {order.takenOff ? (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900" role="status">
                <p className="font-semibold">The shop doesn't have everything</p>
                <p className="mt-1">
                  {order.shopName} found out while packing.
                  {order.takenOff.amountPayable !== null ? ` You pay ${formatCurrency(order.takenOff.amountPayable)} now.` : ''}
                </p>
                <ul className="mt-3 space-y-1">
                  {order.takenOff.items.map((item) => (
                    <li className="flex justify-between gap-4" key={item.itemId}>
                      <span className={item.toQuantity === 0 ? 'line-through' : ''}>
                        {item.name}
                        {item.variantName && item.variantName !== item.name ? ` · ${item.variantName}` : ''}
                      </span>
                      <span className="shrink-0 font-semibold">{item.toQuantity === 0 ? 'Not there' : `${item.toQuantity} instead of ${item.fromQuantity}`}</span>
                    </li>
                  ))}
                </ul>
                {order.takenOff.customerMayCancel ? <p className="mt-3">Don't want the rest? You can cancel for free until the driver has it.</p> : null}
              </div>
            ) : null}

            {order.isCancellable && order.cancelReason && order.cancelReason !== 'ITEMS_MISSING' ? (
              <p className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                {order.road?.shopClosed
                  ? 'The shop was closed when the driver came.'
                  : order.cancelReason === 'NO_DRIVER'
                  ? "Sorry, we haven't found a driver for your order yet."
                  : 'Sorry, the shop is taking longer than usual to pack your order.'}{' '}
                You can keep waiting, or cancel it for free.
              </p>
            ) : null}

            {order.status === 'REJECTED' && order.rejectionReason ? (
              <div className="rounded-[2.5rem] border border-rose-200 bg-rose-50/60 p-8 shadow-sm">
                <p className="text-[10px] font-bold uppercase tracking-wider text-rose-700">Order declined</p>
                <h3 className="mt-1 font-display text-xl font-bold text-ink-900">{order.shopName} couldn't accept your order</h3>
                <p className="mt-2 text-sm text-ink-600">Reason given by the shop: “{order.rejectionReason}”</p>
              </div>
            ) : null}

            {driverStatus ? (
              <div
                className={`rounded-[2.5rem] border p-6 shadow-sm ${
                  driverStatus.waiting ? 'border-amber-200 bg-amber-50/60' : 'border-nearkart-100 bg-nearkart-50/40'
                }`}
              >
                <p
                  className={`text-[10px] font-bold uppercase tracking-wider ${
                    driverStatus.waiting ? 'text-amber-700' : 'text-nearkart-600'
                  }`}
                >
                  Delivery partner
                </p>
                <p className="mt-1 text-base font-bold text-ink-900">{driverStatus.text}</p>
              </div>
            ) : null}

            <RoadNotice order={order} />

            <OrderChats openWith={chatWith} orderId={order.id} />
            <OrderHelp onChat={(side) => setChatWith({ side })} orderId={order.id} orderStatus={order.status} />

            <PhotoPricesCard order={order} onAnswered={() => loadOrder({ silent: true })} />

            {order.partialFulfilment?.state === 'AWAITING_CUSTOMER' ? (
              <PartialProposalCard
                key={order.partialFulfilment.proposedAt}
                onAccept={(replacementIds) => void handlePartialResponse(true, replacementIds)}
                onDecline={() => void handlePartialResponse(false)}
                order={order}
                pendingAction={partialAction}
                proposal={order.partialFulfilment}
              />
            ) : order.partialFulfilment?.state === 'CUSTOMER_ACCEPTED' ? (
              <div className="rounded-2xl border border-nearkart-100 bg-nearkart-50/50 p-4 text-sm text-ink-700">
                You approved the new order. {order.shopName} still has to confirm it.
              </div>
            ) : order.partialFulfilment?.state === 'EXPIRED' ? (
              <div className="rounded-2xl border border-ink-100 bg-white p-4 text-sm text-ink-700">
                There was no answer in time, so this order was cancelled.
              </div>
            ) : order.partialFulfilment?.state === 'DECLINED' ? (
              <div className="rounded-2xl border border-ink-100 bg-white p-4 text-sm text-ink-700">
                You did not take the new order, so it was cancelled.
              </div>
            ) : null}

            {/* Order status timeline */}
            <div className="rounded-[2.5rem] border border-ink-100 bg-white p-8 shadow-sm">
              <h3 className="mb-6 font-display text-xl font-bold text-ink-900">Order status</h3>
              <OrderStatusTimeline order={order} />
            </div>

            {/* Items List */}
            <div className="rounded-[2.5rem] border border-ink-100 bg-white p-6 shadow-sm sm:p-8">
              <h3 className="mb-6 font-display text-xl font-bold text-ink-900">Items in this order</h3>
              {itemsNote(order) ? <p className="-mt-4 mb-6 text-sm text-ink-500">{itemsNote(order)}</p> : null}
              <div className="divide-y divide-ink-50">
                {order.items.map((item) => (
                  <div key={item.id} className="flex items-center gap-4 py-6 sm:gap-6 first:pt-0 last:pb-0">
                    <div className="h-14 w-14 flex-shrink-0 sm:h-20 sm:w-20 overflow-hidden rounded-2xl bg-ink-50">
                      {item.image ? (
                        <img alt={item.name} className="h-full w-full object-cover" src={item.image} />
                      ) : (
                        <div className="flex h-full items-center justify-center text-2xl">📦</div>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <h4 className="break-words font-bold text-ink-900">{item.name}</h4>
                      <p className="text-xs text-ink-400">
                        {[item.brand, item.size].filter(Boolean).join(' • ')} • {item.quantity} {item.quantity === 1 ? 'unit' : 'units'}
                      </p>
                      {item.photoStatus && item.photoStatus !== 'ACCEPTED' ? (
                        <p className="mt-1 text-xs font-bold text-amber-700">
                          {{ WAITING: 'Awaiting price', PRICED: 'Awaiting your OK', UNAVAILABLE: 'Not available', DECLINED: 'Removed' }[item.photoStatus]}
                        </p>
                      ) : null}
                      {item.photoUrls?.length > 1 ? (
                        <div className="mt-2"><PhotoThumbnails label={item.name} urls={item.photoUrls.slice(1)} /></div>
                      ) : null}
                    </div>
                    {item.photoStatus && item.photoStatus !== 'ACCEPTED' ? null : (
                      <div className="shrink-0 text-right">
                        <p className="text-sm font-bold text-ink-900">{formatCurrency(item.lineTotal)}</p>
                        <p className="text-[10px] text-ink-400">{formatCurrency(item.price)} each</p>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {deliveryPhotos.length > 0 ? (
              <div className="rounded-[2.5rem] border border-ink-100 bg-white p-8 shadow-sm">
                <h3 className="mb-6 font-display text-xl font-bold text-ink-900">
                  {deliveryPhotos.length > 1 ? 'Delivery photos' : 'Delivery photo'}
                </h3>
                <div className={deliveryPhotos.length > 1 ? 'grid grid-cols-2 gap-3' : ''}>
                  {deliveryPhotos.map((url, index) => (
                    <a href={url} key={`${url}-${index}`} rel="noreferrer" target="_blank">
                      <img
                        alt={`Photo ${index + 1} of your delivery, taken by the driver`}
                        className={`w-full rounded-2xl object-cover ${deliveryPhotos.length > 1 ? 'aspect-square' : 'max-h-96'}`}
                        src={url}
                      />
                    </a>
                  ))}
                </div>
              </div>
            ) : null}

            {order.status === 'DELIVERED' ? (
              order.review ? (
                <SubmittedOrderReview onChanged={handleReviewSubmitted} order={order} review={order.review} />
              ) : (
                <OrderReviewForm onReviewSubmitted={handleReviewSubmitted} order={order} />
              )
            ) : null}
          </div>

          <aside className="space-y-6">
            {/* Driver Info — only once a driver has actually been assigned (typically at/after
                READY_FOR_PICKUP); the backend already returns these fields on every order, they
                were just never rendered anywhere in this app until now. */}
            {order.driverName && order.driverAcceptedAt !== null ? (
              <article className="rounded-3xl border border-nearkart-100 bg-nearkart-50/40 p-6 shadow-sm">
                <h4 className="mb-4 text-[10px] font-bold uppercase tracking-wider text-nearkart-600">
                  Delivery Driver
                </h4>
                <div className="space-y-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-lg shadow-sm">
                      🛵
                    </div>
                    <div>
                      <p className="text-sm font-bold text-ink-900">{order.driverName}</p>
                      {order.driverVehicleType && (
                        <p className="text-[11px] font-medium uppercase tracking-wide text-ink-400">
                          {order.driverVehicleType.replaceAll('_', ' ')}
                        </p>
                      )}
                    </div>
                  </div>
                  {order.driverPhone && (
                    <a
                      className="flex h-10 items-center justify-center rounded-xl border border-nearkart-200 bg-white text-xs font-bold text-nearkart-700 transition hover:bg-nearkart-50"
                      href={`tel:${order.driverPhone}`}
                    >
                      Call {order.driverPhone}
                    </a>
                  )}
                  {order.driverAssignedAt && (
                    <p className="text-[10px] text-ink-400">
                      Assigned {formatDateTime(order.driverAssignedAt)}
                    </p>
                  )}
                </div>
              </article>
            ) : null}

            {/* Delivery Info */}
            <article className="rounded-3xl border border-ink-100 bg-white p-6 shadow-sm">
              <h4 className="mb-4 text-[10px] font-bold uppercase tracking-wider text-nearkart-600">Delivery Details</h4>
              <div className="space-y-4 text-xs leading-relaxed text-ink-500">
                {order.tracking?.deliveryEtaMinutes != null ? (
                  <p className="font-semibold text-ink-900" aria-live="polite">
                    Estimated arrival in {order.tracking.deliveryEtaMinutes} min
                  </p>
                ) : windowText(order) && !isFinished ? (
                  <div>
                    <p className="font-semibold text-ink-900">Comes {windowText(order)}</p>
                    {order.status === 'PENDING_CONFIRMATION' ? <p>If the shop is closed now, it answers when it opens.</p> : null}
                  </div>
                ) : order.status === 'OUT_FOR_DELIVERY' ? (
                  <p>Delivery estimate temporarily unavailable</p>
                ) : null}
                {isEditingDelivery ? (
                  <EditDeliveryForm onClose={() => setIsEditingDelivery(false)} onSaved={() => loadOrder({ silent: true })} order={order} />
                ) : (
                <>
                <div className="space-y-1">
                  <p className="font-bold text-ink-900">{order.customerName}</p>
                  <p>{order.customerPhone}</p>
                  {order.customerEmail && <p>{order.customerEmail}</p>}
                </div>
                <div className="space-y-1 border-t border-ink-50 pt-4">
                  <p>{order.deliveryAddressLine1}</p>
                  {order.deliveryAddressLine2 && <p>{order.deliveryAddressLine2}</p>}
                  <p>{[order.area, order.city].filter(Boolean).join(', ')}</p>
                  <p>{order.pincode}</p>
                  {order.landmark && <p>{order.landmark}</p>}
                </div>
                {order.notes && (
                  <div className="rounded-xl bg-ink-50 p-3 italic">
                    "{order.notes}"
                  </div>
                )}
                {isFinished || order.customerUserId === null ? null : (
                  <button className="font-bold text-nearkart-700 underline underline-offset-4" onClick={() => setIsEditingDelivery(true)} type="button">
                    Correct the address
                  </button>
                )}
                </>
                )}
                {order.deliverySpeed === 'SAVER' || (order.combinedDelivery && !order.sameTrip) ? (
                  <div className="flex flex-wrap gap-2">
                    {order.deliverySpeed === 'SAVER' ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-bold text-emerald-700">
                        🌿 Saver delivery
                        {(order.saverDiscount ?? 0) > 0 ? ` · saved ${formatCurrency(order.saverDiscount ?? 0)}` : ''}
                      </span>
                    ) : null}
                    {order.combinedDelivery && !order.sameTrip ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-nearkart-50 px-3 py-1 text-[11px] font-bold text-nearkart-700">
                        🛵 One trip with your other shop&apos;s order
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </article>

            {/* Payment Summary */}
            <article className="overflow-hidden rounded-3xl border border-ink-100 bg-white shadow-sm">
              <div className="bg-ink-50/50 px-6 py-4">
                <h4 className="text-[10px] font-bold uppercase tracking-wider text-ink-400">Order Summary</h4>
              </div>
              <div className="p-6 space-y-4">
                <div className="space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-ink-400">Subtotal</span>
                    <span className="font-bold text-ink-900">{formatCurrency(order.subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-ink-400">
                      {order.deliverySpeed === 'SAVER' ? 'Delivery Fee · Saver' : 'Delivery Fee'}
                    </span>
                    <span className="font-bold text-ink-900">
                      {order.deliveryFee > 0 ? formatCurrency(order.deliveryFee) : 'Free'}
                    </span>
                  </div>
                  {/* Informational — `deliveryFee` above is already net of the Saver discount. */}
                  {order.deliverySpeed === 'SAVER' && (order.saverDiscount ?? 0) > 0 ? (
                    <div className="flex justify-between text-xs">
                      <span className="text-emerald-600">Saver saving (included)</span>
                      <span className="font-bold text-emerald-600">−{formatCurrency(order.saverDiscount ?? 0)}</span>
                    </div>
                  ) : null}
                  {order.weatherSurchargeFee > 0 ? (
                    <div className="flex justify-between text-xs">
                      <span className="text-ink-400">
                        {formatWeatherSurchargeLabel(order.weatherCondition)}
                      </span>
                      <span className="font-bold text-ink-900">
                        {formatCurrency(order.weatherSurchargeFee)}
                      </span>
                    </div>
                  ) : null}
                  {/* COUPONS DISABLED 2026-09-26 (owner): deliberately left live — it only renders when a
                      PAST order really carried a coupon discount (the server no longer applies any),
                      so old bills still add up. Nothing to uncomment here. */}
                  {(() => {
                    // `order.discountAmount` is a combined coupon+loyalty figure (see
                    // backend `orders.service.ts`), so the coupon-only portion shown here has
                    // to subtract out the loyalty-specific amount from `loyaltyRedemption`
                    // rather than displaying the combined total under the "Coupon" label.
                    const loyaltyPortion = order.loyaltyRedemption?.discountAmount ?? 0
                    const couponPortion = Math.max(0, order.discountAmount - loyaltyPortion)
                    return couponPortion > 0 ? (
                      <div className="flex justify-between text-xs">
                        <span className="text-emerald-600">
                          Coupon {order.couponCode ? `(${order.couponCode})` : ''}
                        </span>
                        <span className="font-bold text-emerald-600">
                          -{formatCurrency(couponPortion)}
                        </span>
                      </div>
                    ) : null
                  })()}
                  {/* LOYALTY DISABLED 2026-09-26 (owner): rewards are off for now — uncomment to bring back.
                  {order.loyaltyRedemption && order.loyaltyRedemption.discountAmount > 0 ? (
                    <div className="flex justify-between text-xs">
                      <span className="text-amber-600">
                        Loyalty points ({order.loyaltyRedemption.pointsRedeemed})
                      </span>
                      <span className="font-bold text-amber-600">
                        -{formatCurrency(order.loyaltyRedemption.discountAmount)}
                      </span>
                    </div>
                  ) : null} */}
                  <div className="flex justify-between text-xs">
                    <span className="text-ink-400">Payment</span>
                    <span className="font-bold text-ink-900 uppercase tracking-tight">{order.paymentMethod.replaceAll('_', ' ')}</span>
                  </div>
                  {order.paysWith && !isFinished ? (
                    <p className="text-xs text-ink-500">Your driver brings change for ₹{order.paysWith} notes.</p>
                  ) : null}
                </div>
                <div className="rounded-xl bg-ink-900 p-4 text-white">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold">Total Amount</span>
                    <span className="text-lg font-bold">{formatCurrency(order.totalAmount)}</span>
                  </div>
                </div>
                {order.sameTrip ? (
                  <div className="space-y-3 rounded-xl border border-ink-100 p-4">
                    <p className="text-xs font-bold text-ink-900">Comes with this order</p>
                    {order.sameTrip.orders.map((other) => (
                      <Link
                        key={other.id}
                        to={`/orders/${other.id}`}
                        className="flex items-center justify-between gap-3 text-xs hover:underline"
                      >
                        <span className="min-w-0">
                          <span className="block truncate font-bold text-ink-900">{other.shopName}</span>
                          <span className="text-ink-400">
                            {ORDER_STATUS_LABELS[other.status]} · {formatCurrency(other.totalAmount)}
                          </span>
                        </span>
                        <span aria-hidden>›</span>
                      </Link>
                    ))}
                    {order.sameTrip.cashToPay != null ? (
                      <div className="flex items-center justify-between gap-3 border-t border-ink-100 pt-3 text-xs font-bold text-ink-900">
                        <span>
                          Cash to keep ready for{' '}
                          {order.sameTrip.ordersToPay === 2 ? 'both orders' : `all ${order.sameTrip.ordersToPay} orders`}
                        </span>
                        <span className="text-base">{formatCurrency(order.sameTrip.cashToPay)}</span>
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {/* LOYALTY DISABLED 2026-09-26 (owner): rewards are off for now — uncomment to bring back.
                {order.loyaltyPointsEarned != null ? (
                  <div className="flex items-center justify-between rounded-xl bg-amber-50 px-4 py-3 text-xs">
                    <span className="font-bold text-amber-700">Loyalty points earned</span>
                    <span className="font-bold text-amber-700">+{order.loyaltyPointsEarned}</span>
                  </div>
                ) : null} */}
                <Link
                  className="flex h-11 items-center justify-center rounded-xl border border-ink-100 bg-white text-xs font-bold text-ink-700 transition hover:bg-ink-50 active:scale-95"
                  to="/shops"
                >
                  Return to Shops
                </Link>
                {isFinished && order.status !== 'DELIVERED' ? null : (
                  <button
                    className="flex h-11 w-full items-center justify-center rounded-xl border border-ink-100 bg-white text-xs font-bold text-ink-700 transition hover:bg-ink-50"
                    onClick={() => window.print()}
                    type="button"
                  >
                    Print the bill
                  </button>
                )}
              </div>
            </article>
          </aside>
        </div>
      ) : null}
    </div>
    </>
  )
}
