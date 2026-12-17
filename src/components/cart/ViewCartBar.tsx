import { Link, useLocation } from 'react-router-dom'

import { getShopCartSubtotal, useCartStore, useShopCarts } from '@/store/cartStore'
import { formatCurrency } from '@/utils/formatCurrency'

/** Phones only: the cart stays one tap away while browsing (on desktop the cart is beside the list). */
export function ViewCartBar() {
  const { pathname } = useLocation()
  const count = useCartStore((state) => state.getCartCount())
  const subtotal = useShopCarts().reduce((sum, cart) => sum + getShopCartSubtotal(cart), 0)
  const isBrowsing = pathname === '/' || pathname === '/search' || pathname.startsWith('/shops')

  if (count === 0 || !isBrowsing) return null

  return (
    <div className="sticky bottom-0 z-30 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-2 lg:hidden">
      <Link
        className="flex items-center justify-between rounded-2xl bg-nearkart-600 px-5 py-4 text-sm font-bold text-white shadow-lg shadow-nearkart-600/30"
        to="/cart"
      >
        <span>
          {count} item{count === 1 ? '' : 's'} · {formatCurrency(subtotal)}
        </span>
        <span>View cart →</span>
      </Link>
    </div>
  )
}
