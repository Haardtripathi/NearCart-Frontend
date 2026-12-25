import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { getOrderById } from '@/api/orders'
import { getCustomerOrders } from '@/api/customer'
import { PageHeader } from '@/components/PageHeader'
import { StatusPill } from '@/components/StatusPill'
import { LoadMoreButton } from '@/components/shared/LoadMoreButton'
import { StaggerGrid, StaggerItem } from '@/components/shared/StaggerGrid'
import { useLoadMore } from '@/hooks/useLoadMore'
import { useAuthStore } from '@/store/authStore'
import type { OrderPreview } from '@/types/order'
import { getApiErrorMessage } from '@/utils/api'
import { windowText } from '@/utils/deliveryWindow'
import { formatCurrency } from '@/utils/formatCurrency'
import { formatDateTime } from '@/utils/formatDateTime'
import { getGuestOrderIds } from '@/utils/guestOrders'
import { appendUniqueById } from '@/utils/pagedList'
import { ORDER_STATUS_LABELS, ORDER_STATUS_TONES } from '@/utils/orderStatus'

// Mirrors the backend's `TERMINAL_ORDER_STATUSES` (`orders.service.ts`) and the same set used in
// `OrderDetailsPage.tsx` — an order in one of these states never changes again, so it shouldn't
// keep this list polling.
const TERMINAL_ORDER_STATUSES = new Set<OrderPreview['status']>([
  'DELIVERED',
  'REJECTED',
  'CANCELLED',
])

// Same interval as `OrderDetailsPage.tsx`'s per-order polling — see that file's comment for the
// reasoning (no websocket/SSE server exists yet; this closes most of the "is this stale?" gap
// cheaply for a visitor with their order list open).
const ORDER_LIST_POLL_INTERVAL_MS = 18_000

// Signed-in history is paged server-side — this page used to show only the first page (25) with
// no way to reach older orders.
const ORDERS_PAGE_SIZE = 25

async function getGuestOrders(): Promise<OrderPreview[]> {
  const guestOrderIds = getGuestOrderIds()

  if (guestOrderIds.length === 0) {
    return []
  }

  const orders = await Promise.all(
    guestOrderIds.map(async (orderId) => {
      const response = await getOrderById(orderId)

      return {
        id: response.item.id,
        orderNumber: response.item.orderNumber,
        customerUserId: response.item.customerUserId,
        shopId: response.item.shopId,
        shopName: response.item.shopName,
        status: response.item.status,
        paymentStatus: response.item.paymentStatus,
        paymentMethod: response.item.paymentMethod,
        totalAmount: response.item.totalAmount,
        customerName: response.item.customerName,
        placedAt: response.item.placedAt,
        deliveredAt: response.item.deliveredAt,
      } satisfies OrderPreview
    }),
  )

  return orders.sort((left, right) => {
    return new Date(right.placedAt).getTime() - new Date(left.placedAt).getTime()
  })
}

export function OrdersPage() {
  const user = useAuthStore((state) => state.user)
  const [orders, setOrders] = useState<OrderPreview[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const olderOrders = useLoadMore<OrderPreview>({
    fetchPage: (page) => getCustomerOrders({ page, limit: ORDERS_PAGE_SIZE }),
    setItems: setOrders,
    countField: 'matched',
    errorMessage: 'Unable to load older orders right now.',
  })
  const { resetFromFirstPage, refreshMetaFromFirstPage } = olderOrders
  const isMountedRef = useRef(true)
  // Read fresh inside the interval callback below without making the interval-setup effect
  // depend on (and re-run for) every `orders` update — same "ref, not a dependency" pattern used
  // for `itemsRef`/`formValuesRef` in `CheckoutPage.tsx`.
  const ordersRef = useRef(orders)
  ordersRef.current = orders

  useEffect(() => {
    isMountedRef.current = true

    return () => {
      isMountedRef.current = false
    }
  }, [])

  useEffect(() => {
    async function loadOrders({ silent }: { silent: boolean }) {
      if (!silent) {
        setIsLoading(true)
      }

      try {
        if (user?.role !== 'CUSTOMER') {
          const guestOrders = await getGuestOrders()

          if (!isMountedRef.current) {
            return
          }

          setOrders(guestOrders)
          setErrorMessage(null)
          return
        }

        const response = await getCustomerOrders({ page: 1, limit: ORDERS_PAGE_SIZE })

        if (!isMountedRef.current) {
          return
        }

        if (silent) {
          // A poll only refreshes the newest page — keep any older pages the customer already
          // pulled in with "Load older orders" below it instead of collapsing back to page 1.
          setOrders((currentOrders) => appendUniqueById(response.items, currentOrders))
          // Keeps "Showing X of N" (and whether page 2 exists) current as new orders arrive.
          refreshMetaFromFirstPage(response)
        } else {
          setOrders(response.items)
          resetFromFirstPage(response)
        }
        setErrorMessage(null)
      } catch (error) {
        if (!isMountedRef.current) {
          return
        }

        // Only surface the error on the initial (non-silent) load — a background poll hiccup
        // shouldn't replace an already-visible, still-valid order list with an error banner.
        if (!silent) {
          setErrorMessage(
            getApiErrorMessage(
              error,
              user?.role === 'CUSTOMER'
                ? 'Unable to load your orders right now.'
                : 'Unable to load your saved guest orders right now.',
            ),
          )
        }
      } finally {
        if (isMountedRef.current && !silent) {
          setIsLoading(false)
        }
      }
    }

    void loadOrders({ silent: false })

    const intervalId = window.setInterval(() => {
      const currentOrders = ordersRef.current

      // Nothing left that could still change (empty list, or every order already terminal) —
      // skip the network call rather than polling forever with no possible-to-observe effect.
      // Doesn't clear the interval itself: a customer could place a brand-new order in another
      // tab while this one sits open, and the next tick should pick that up.
      if (currentOrders.length > 0 && currentOrders.every((order) => TERMINAL_ORDER_STATUSES.has(order.status))) {
        return
      }

      void loadOrders({ silent: true })
    }, ORDER_LIST_POLL_INTERVAL_MS)

    return () => {
      window.clearInterval(intervalId)
    }
  }, [user, resetFromFirstPage, refreshMetaFromFirstPage])

  return (
    <div className="space-y-12">
      <PageHeader
        eyebrow="My Orders"
        title="Track your recent purchases"
        description={
          user?.role === 'CUSTOMER'
            ? 'Monitor the status of your orders and review your shopping history.'
            : 'See the orders saved on this device from your guest storefront flow.'
        }
      />

      {errorMessage ? (
        <section className="rounded-2xl border border-accent-100 bg-accent-50/60 p-4 text-sm text-accent-700">
          {errorMessage}
        </section>
      ) : null}

      <div className="min-h-[500px]">
        {isLoading ? (
          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }, (_, index) => (
              <div
                key={`order-skeleton-${index}`}
                className="h-64 animate-pulse rounded-3xl bg-ink-50"
              />
            ))}
          </div>
        ) : errorMessage ? null : orders.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="mb-8 flex h-24 w-24 items-center justify-center rounded-[2rem] bg-ink-50 text-5xl">
              📦
            </div>
            <h3 className="font-display text-2xl font-bold text-ink-900">No orders yet</h3>
            <p className="mt-3 max-w-xs text-sm text-ink-400">
              {user?.role === 'CUSTOMER'
                ? 'Your order history will appear here once you place your first purchase on NearCart.'
                : 'No saved guest orders yet. Place an order from the storefront and it will show up here on this device.'}
            </p>
            <Link
              className="mt-10 inline-flex h-12 items-center justify-center rounded-xl bg-ink-900 px-8 text-sm font-bold text-white transition hover:shadow-lg active:scale-95"
              to="/shops"
            >
              Start Shopping
            </Link>
          </div>
        ) : (
          <StaggerGrid className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {orders.map((order) => (
              <StaggerItem key={order.id}>
                <article className="group relative flex h-full flex-col rounded-3xl border border-ink-100 bg-white p-6 transition-all hover:-translate-y-1 hover:shadow-glass">
                  <div className="flex flex-1 flex-col space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-nearkart-600">
                        {order.shopName}
                      </span>
                      {order.status === 'PENDING_CONFIRMATION' && (order.inventorySyncStatus === 'PENDING' || order.inventorySyncStatus === 'FAILED')
                        ? <span className="text-sm text-ink-600">Waiting to reach shop</span>
                        : <StatusPill
                        label={ORDER_STATUS_LABELS[order.status]}
                        tone={ORDER_STATUS_TONES[order.status]}
                      />}
                    </div>

                    <div>
                      <h3 className="font-display text-xl font-bold text-ink-900">
                        #{order.orderNumber}
                      </h3>
                      <p className="mt-1 text-xs font-medium text-ink-400">
                        Placed on {formatDateTime(order.placedAt)}
                      </p>
                      {windowText(order) && !TERMINAL_ORDER_STATUSES.has(order.status) ? (
                        <p className="mt-1 text-xs font-bold text-ink-700">Comes {windowText(order)}</p>
                      ) : null}
                      {order.partialFulfilment?.state === 'AWAITING_CUSTOMER' || order.photoApprovalNeeded ? (
                        <p className="mt-2 inline-flex rounded-full bg-amber-50 px-3 py-1 text-[11px] font-bold text-amber-700">
                          Action needed — the shop needs your approval
                        </p>
                      ) : null}
                    </div>

                    <div className="mt-auto flex items-center justify-between border-t border-ink-50 pt-4">
                      <div className="space-y-0.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-ink-400">Total Amount</p>
                        <p className="text-lg font-bold text-ink-900">
                          {formatCurrency(order.totalAmount)}
                        </p>
                      </div>

                      <Link
                        className="flex h-10 w-10 items-center justify-center rounded-xl border border-ink-100 text-ink-900 transition hover:bg-ink-50"
                        to={`/orders/${order.id}`}
                      >
                        <span className="sr-only">View Details</span>
                        →
                      </Link>
                    </div>
                  </div>
                </article>
              </StaggerItem>
            ))}
          </StaggerGrid>
        )}

        {!isLoading && !errorMessage && user?.role === 'CUSTOMER' && olderOrders.hasMore ? (
          <div className="mt-8">
            <LoadMoreButton
              errorMessage={olderOrders.loadMoreError}
              isLoading={olderOrders.isLoadingMore}
              label="Load older orders"
              onClick={() => void olderOrders.loadMore()}
              shownCount={orders.length}
              totalCount={olderOrders.totalCount}
            />
          </div>
        ) : null}
      </div>
    </div>
  )
}
