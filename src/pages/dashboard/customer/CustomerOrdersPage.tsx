import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

import { getCustomerOrders } from '@/api/customer'
import { PageHeader } from '@/components/PageHeader'
import { StatusPill } from '@/components/StatusPill'
import { DashboardCard } from '@/components/dashboard/DashboardCard'
import { LoadMoreButton } from '@/components/shared/LoadMoreButton'
import { LoadingScreen } from '@/components/shared/LoadingScreen'
import { StaggerTableBody, StaggerTableRow } from '@/components/shared/StaggerTable'
import { useLoadMore } from '@/hooks/useLoadMore'
import type { OrderPreview } from '@/types/order'
import { getApiErrorMessage } from '@/utils/api'
import { formatCurrency } from '@/utils/formatCurrency'
import { formatDateTime } from '@/utils/formatDateTime'
import { ORDER_STATUS_LABELS, ORDER_STATUS_TONES } from '@/utils/orderStatus'

// Server-paged — this table used to stop silently at the first 25 orders.
const ORDERS_PAGE_SIZE = 25

export function CustomerOrdersPage() {
  const [orders, setOrders] = useState<OrderPreview[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const olderOrders = useLoadMore<OrderPreview>({
    fetchPage: (page) => getCustomerOrders({ page, limit: ORDERS_PAGE_SIZE }),
    setItems: setOrders,
    countField: 'matched',
    errorMessage: 'Unable to load older orders right now.',
  })
  const { resetFromFirstPage } = olderOrders

  useEffect(() => {
    let isMounted = true

    async function loadOrders() {
      try {
        const response = await getCustomerOrders({ page: 1, limit: ORDERS_PAGE_SIZE })

        if (!isMounted) {
          return
        }

        setOrders(response.items)
        resetFromFirstPage(response)
      } catch (error) {
        if (!isMounted) {
          return
        }

        setErrorMessage(
          getApiErrorMessage(error, 'Unable to load your orders right now.'),
        )
      } finally {
        if (isMounted) {
          setIsLoading(false)
        }
      }
    }

    void loadOrders()

    return () => {
      isMounted = false
    }
  }, [resetFromFirstPage])

  if (isLoading) {
    return <LoadingScreen message="Loading your customer orders..." />
  }

  return (
    <div className="space-y-6">
      <PageHeader
        description="Review every signed-in order attached to your NearKart account and jump back into full order details whenever needed."
        eyebrow="Customer orders"
        title="Order history"
      />

      <DashboardCard title="Your orders">
        {errorMessage ? (
          <div className="rounded-2xl border border-accent-200 bg-accent-50 px-4 py-3 text-sm text-accent-700">
            {errorMessage}
          </div>
        ) : null}

        {orders.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-100 text-left text-sm">
              <thead>
                <tr className="text-slate-500">
                  <th className="pb-3 font-medium">Order</th>
                  <th className="hidden pb-3 font-medium md:table-cell">Shop</th>
                  <th className="pb-3 font-medium">Status</th>
                  <th className="hidden pb-3 font-medium md:table-cell">Placed</th>
                  <th className="hidden pb-3 font-medium md:table-cell">Total</th>
                  <th className="hidden pb-3 font-medium md:table-cell">Action</th>
                </tr>
              </thead>
              <StaggerTableBody className="divide-y divide-slate-100 text-slate-700">
                {orders.map((order) => (
                  <StaggerTableRow key={order.id}>
                    <td className="py-4 font-semibold text-ink-900">
                      <span className="hidden md:inline">{order.orderNumber}</span>
                      {/* Phone: one tappable cell instead of six squeezed columns. */}
                      <Link className="block pr-3 md:hidden" to={`/orders/${order.id}`}>
                        <span className="whitespace-nowrap text-nearkart-700">{order.orderNumber}</span>
                        <span className="mt-1 block text-xs font-normal text-slate-500">
                          {order.shopName}
                          <br />
                          {formatDateTime(order.placedAt)}
                        </span>
                      </Link>
                    </td>
                    <td className="hidden py-4 md:table-cell">{order.shopName}</td>
                    <td className="py-4">
                      <StatusPill
                        label={ORDER_STATUS_LABELS[order.status]}
                        tone={ORDER_STATUS_TONES[order.status]}
                      />
                      <span className="mt-2 block font-semibold text-ink-900 md:hidden">
                        {formatCurrency(order.totalAmount)}
                      </span>
                    </td>
                    <td className="hidden py-4 md:table-cell">{formatDateTime(order.placedAt)}</td>
                    <td className="hidden py-4 font-semibold text-nearkart-700 md:table-cell">
                      {formatCurrency(order.totalAmount)}
                    </td>
                    <td className="hidden py-4 md:table-cell">
                      <Link
                        className="rounded font-semibold text-nearkart-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-nearkart-100"
                        to={`/orders/${order.id}`}
                      >
                        View details
                      </Link>
                    </td>
                  </StaggerTableRow>
                ))}
              </StaggerTableBody>
            </table>
            {olderOrders.hasMore ? (
              <LoadMoreButton
                errorMessage={olderOrders.loadMoreError}
                isLoading={olderOrders.isLoadingMore}
                label="Load older orders"
                onClick={() => void olderOrders.loadMore()}
                shownCount={orders.length}
                totalCount={olderOrders.totalCount}
              />
            ) : null}
          </div>
        ) : (
          <div className="rounded-[1.35rem] bg-slate-50 px-4 py-5 text-sm text-slate-600">
            No signed-in orders yet. Use the storefront to place your next order and it will appear here.
          </div>
        )}
      </DashboardCard>
    </div>
  )
}
