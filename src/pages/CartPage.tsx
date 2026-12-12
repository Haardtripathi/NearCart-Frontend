import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'

import { getDeliveryQuote } from '@/api/shops'
import { PageHeader } from '@/components/PageHeader'
import { CartItemCard } from '@/components/cart/CartItemCard'
import { AddPhotoItem } from '@/components/photo/AddPhotoItem'
import { StaggerGrid, StaggerItem } from '@/components/shared/StaggerGrid'
import { useAddressStore } from '@/store/addressStore'
import { getShopCartSubtotal, useCartStore, useShopCarts } from '@/store/cartStore'
import type { DeliveryQuoteResponse } from '@/types/api'
import { formatCurrency } from '@/utils/formatCurrency'

type DeliveryQuote = DeliveryQuoteResponse['item']

/**
 * The multi-shop basket (parity with the mobile app, 2026-12-10): one section per shop, each its own
 * order at checkout. When a delivery location is known the delivery part is quoted from
 * `POST /public/delivery-quote` — shops close together share ONE charge, shown as one line — so
 * the customer sees what checkout will actually charge rather than a fee per shop.
 */
export function CartPage() {
  const carts = useShopCarts()
  const { increaseQty, decreaseQty, updateQty, removeItem, removeShop, clearCart, getCartCount, getCartSubtotal } =
    useCartStore((state) => state)
  const selectedAddress = useAddressStore((state) => state.selectedAddress)

  const cartCount = getCartCount()
  const subtotal = getCartSubtotal()
  const hasItems = carts.length > 0
  const photoCount = carts.flatMap((cart) => cart.items).filter((item) => item.photo).length
  const latitude = selectedAddress?.latitude ?? null
  const longitude = selectedAddress?.longitude ?? null

  const shopIdsKey = useMemo(() => carts.map((cart) => cart.shopId).sort().join('|'), [carts])
  const quoteKey = shopIdsKey && latitude != null && longitude != null ? `${shopIdsKey}@${latitude},${longitude}` : null
  // The quote is stored with the key it was fetched for, so a stale one is simply ignored instead
  // of being reset from inside the effect.
  const [quoteState, setQuoteState] = useState<{ key: string; quote: DeliveryQuote | null } | null>(null)
  const quote = quoteKey && quoteState?.key === quoteKey ? quoteState.quote : null

  useEffect(() => {
    let cancelled = false
    if (!quoteKey || latitude == null || longitude == null) {
      return
    }
    getDeliveryQuote(shopIdsKey.split('|'), latitude, longitude)
      .then((response) => {
        if (!cancelled) setQuoteState({ key: quoteKey, quote: response.item })
      })
      .catch(() => {
        // The quote is a preview; checkout prices every order authoritatively anyway.
        if (!cancelled) setQuoteState({ key: quoteKey, quote: null })
      })
    return () => {
      cancelled = true
    }
  }, [quoteKey, shopIdsKey, latitude, longitude])

  /** One line per delivery CHARGE — shops sharing a trip are one line, not two fees. */
  const deliveryLines = useMemo(() => {
    if (!quote) return []
    return quote.clusters
      .map((cluster, index) => ({
        key: `cluster-${index}`,
        label: cluster.combined ? 'Delivery · one trip' : `Delivery · ${cluster.shopNames[0] ?? 'shop'}`,
        amount: cluster.fee,
        note: cluster.combined ? cluster.explanation : null,
      }))
      .concat(
        quote.perShop
          .filter((entry) => entry.clusterIndex == null)
          .map((entry) => ({
            key: `shop-${entry.shopId}`,
            label: `Delivery · ${entry.shopName}`,
            amount: entry.fee,
            note: entry.isEstimate ? 'Estimate' : null,
          })),
      )
  }, [quote])

  const deliveryTotal = quote?.total ?? null

  return (
    <div className="space-y-12">
      <PageHeader
        eyebrow="My Cart"
        title={hasItems ? 'Review your basket' : 'Your cart is empty'}
        description={
          hasItems
            ? carts.length === 1
              ? `Items from ${carts[0]!.shopName} are ready for checkout.`
              : `Items from ${carts.length} shops — each shop is its own order, placed together at checkout.`
            : 'Explore nearby shops to add items to your cart.'
        }
      />

      {!hasItems ? (
        <div className="flex min-h-[450px] items-center justify-center rounded-[3rem] border border-dashed border-ink-200 bg-ink-50/50 p-8 sm:p-12">
          <div className="mx-auto flex max-w-sm flex-col items-center text-center">
            <div className="mb-8 flex h-24 w-24 items-center justify-center rounded-[2rem] bg-white text-5xl shadow-sm">
              🛒
            </div>
            <h3 className="font-display text-2xl font-bold text-ink-900">Your cart is feeling light</h3>
            <p className="mt-3 text-sm leading-relaxed text-ink-500">
              Start adding fresh products from our local partner shops to see them here.
            </p>
            <div className="mt-10">
              <Link
                className="inline-flex h-12 items-center justify-center rounded-xl bg-ink-900 px-8 text-sm font-bold text-white transition hover:shadow-lg active:scale-95"
                to="/shops"
              >
                Go Shopping
              </Link>
            </div>
          </div>
        </div>
      ) : (
        <div className="grid gap-12 lg:grid-cols-[1fr_350px]">
          <div className="space-y-10">
            {carts.map((cart) => (
              <section key={cart.shopId} className="space-y-4" data-testid="basket-shop">
                <div className="flex items-center justify-between rounded-3xl border border-ink-100 bg-white p-6 shadow-sm">
                  <div className="flex items-center gap-4">
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-nearkart-50 text-xl">🏢</div>
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-nearkart-600">Shopping at</p>
                      <h3 className="font-bold text-ink-900">{cart.shopName}</h3>
                      <p className="text-xs text-ink-400">Items {formatCurrency(getShopCartSubtotal(cart))}</p>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <Link
                      className="text-xs font-bold text-nearkart-600 underline underline-offset-4 transition hover:text-nearkart-700"
                      to={`/shops/${cart.shopId}`}
                    >
                      Add more
                    </Link>
                    <button
                      className="text-xs font-bold text-accent-600 transition hover:text-accent-700"
                      onClick={() => removeShop(cart.shopId)}
                      type="button"
                    >
                      Remove shop
                    </button>
                  </div>
                </div>

                <StaggerGrid className="space-y-4">
                  {cart.items.map((item) => (
                    <StaggerItem key={item.cartItemId}>
                      <CartItemCard
                        item={item}
                        onDecrease={() => decreaseQty(cart.shopId, item.cartItemId)}
                        onIncrease={() => increaseQty(cart.shopId, item.cartItemId)}
                        onQuantityChange={(quantity) => updateQty(cart.shopId, item.cartItemId, quantity)}
                        onRemove={() => removeItem(cart.shopId, item.cartItemId)}
                      />
                    </StaggerItem>
                  ))}
                </StaggerGrid>
                <AddPhotoItem shopId={cart.shopId} shopName={cart.shopName} variant="link" />
              </section>
            ))}
          </div>

          <aside className="relative">
            <div className="sticky top-28 space-y-6">
              <article className="overflow-hidden rounded-[2.5rem] border border-ink-100 bg-white shadow-glass">
                <div className="border-b border-ink-50 bg-ink-50/30 px-8 py-6">
                  <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-nearkart-600">Summary</p>
                  <h2 className="mt-1 font-display text-2xl font-bold text-ink-900">Order Total</h2>
                </div>

                <div className="space-y-6 p-8">
                  <div className="space-y-3">
                    <div className="flex justify-between text-sm">
                      <span className="text-ink-400">Total Items</span>
                      <span className="font-bold text-ink-900">{cartCount}</span>
                    </div>
                    {carts.length > 1 ? (
                      <div className="flex justify-between text-sm">
                        <span className="text-ink-400">Shops</span>
                        <span className="font-bold text-ink-900">{carts.length}</span>
                      </div>
                    ) : null}
                    <div className="flex justify-between text-sm">
                      <span className="text-ink-400">Subtotal</span>
                      <span className="font-bold text-ink-900">{formatCurrency(subtotal)}</span>
                    </div>
                    {photoCount > 0 ? (
                      <div className="flex justify-between text-sm" data-testid="cart-photo-line">
                        <span className="text-ink-400">Photo items ({photoCount})</span>
                        <span className="font-bold text-amber-700">Shop sets price</span>
                      </div>
                    ) : null}
                    {deliveryLines.map((line) => (
                      <div key={line.key} className="text-sm" data-testid="cart-delivery-line">
                        <div className="flex justify-between">
                          <span className="text-ink-400">{line.label}</span>
                          <span className="font-bold text-ink-900">{line.amount > 0 ? formatCurrency(line.amount) : 'Free'}</span>
                        </div>
                        {line.note ? <p className="mt-0.5 text-[11px] leading-snug text-ink-400">{line.note}</p> : null}
                      </div>
                    ))}
                    {quote && quote.savings > 0 ? (
                      <p className="text-xs font-semibold text-emerald-600">
                        You save {formatCurrency(quote.savings)} on delivery by combining shops.
                      </p>
                    ) : null}
                  </div>

                  <div className="rounded-2xl bg-ink-900 p-6 text-white shadow-lg">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold">{deliveryTotal != null ? 'Estimated total' : 'Payable Now'}</span>
                      <span className="text-xl font-bold">{formatCurrency(subtotal + (deliveryTotal ?? 0))}</span>
                    </div>
                    <p className="mt-3 text-[10px] font-medium leading-relaxed opacity-60">
                      {deliveryTotal != null
                        ? 'Delivery quoted for your selected location. Checkout confirms the final amount for each shop.'
                        : 'Delivery charges are added at the next step based on your address.'}
                    </p>
                  </div>

                  <div className="flex flex-col gap-3">
                    <Link className="btn-primary h-12 w-full" to="/checkout">
                      Proceed to Checkout →
                    </Link>
                    <button className="text-xs font-bold text-accent-600 transition hover:text-accent-700" onClick={clearCart} type="button">
                      Clear entire cart
                    </button>
                  </div>
                </div>
              </article>
            </div>
          </aside>
        </div>
      )}
    </div>
  )
}
