import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import axios from 'axios'

import { addItemsToOrder, getOrderById, startAddingItems, stopAddingItems } from '@/api/orders'
import { getShopCatalog } from '@/api/shops'
import { QuantityControl } from '@/components/cart/QuantityControl'
import { ProductImage } from '@/components/shop/ProductImage'
import { VariantPickerModal } from '@/components/shop/VariantPickerModal'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import type { PublicCatalogProduct, PublicCatalogVariant } from '@/types/api'
import type { Order } from '@/types/order'
import { getApiErrorMessage } from '@/utils/api'
import { formatCurrency } from '@/utils/formatCurrency'
import { packSizeLabel } from '@/utils/packSize'
import { appendUniqueBy } from '@/utils/pagedList'

interface PickedItem {
  productId: string
  variantId: string
  price: number
  quantity: number
}

const primaryButton =
  'inline-flex w-full items-center justify-center rounded-full bg-nearkart-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-nearkart-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500'

const formatCountdown = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

/** Counts the server's `secondsLeft` down to 0, restarting whenever the order is read again. */
function useSecondsLeft(view: Order['addItems']): number {
  const serverSeconds = view && view.state !== 'ADDED' ? view.secondsLeft : 0
  const [seconds, setSeconds] = useState(serverSeconds)

  useEffect(() => {
    const readAt = Date.now()
    const tick = () => setSeconds(Math.max(0, Math.ceil(serverSeconds - (Date.now() - readAt) / 1000)))
    tick()
    if (serverSeconds === 0) return
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [view, serverSeconds])

  return Math.min(seconds, Math.ceil(serverSeconds))
}

/**
 * "Forgot something?": for one minute after checkout the customer can reopen the order, once, to
 * add items while the shop waits. Shows nothing when that isn't possible (any more).
 */
export function AddItemsCard({ order, onOrder }: { order: Order; onOrder: (order: Order) => void }) {
  const view = order.addItems ?? null
  const secondsLeft = useSecondsLeft(view)
  const [isOpen, setIsOpen] = useState(false)
  const [isStarting, setIsStarting] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function open() {
    setMessage(null)
    if (view?.state === 'ADDING') {
      setIsOpen(true)
      return
    }
    setIsStarting(true)
    try {
      onOrder((await startAddingItems(order.id)).item)
      setIsOpen(true)
    } catch (error) {
      setMessage(getApiErrorMessage(error, 'You can’t add items to this order any more.'))
      // A refusal usually means the order moved on: show where it is now.
      getOrderById(order.id)
        .then((response) => onOrder(response.item))
        .catch(() => undefined)
    } finally {
      setIsStarting(false)
    }
  }

  const close = useCallback((note: string | null) => {
    setIsOpen(false)
    setMessage(note)
  }, [])

  const note = message ? (
    <p className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-left text-sm text-amber-900" role="status">
      {message}
    </p>
  ) : null

  if (view?.state === 'ADDED') {
    return (
      <p className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-left text-sm font-semibold text-emerald-800" role="status">
        {formatCurrency(view.addedTotal)} of items added to this order
      </p>
    )
  }

  const adding = view?.state === 'ADDING'

  return (
    <>
      {note}
      {view && secondsLeft > 0 ? (
        <div className="rounded-[2rem] border-2 border-nearkart-300 bg-white p-5 text-left shadow-sm">
          <div className="flex items-center gap-4">
            <div className="min-w-0 flex-1">
              <p className="font-bold text-ink-900">{adding ? `${order.shopName} is waiting for you` : 'Forgot something?'}</p>
              <p className="mt-0.5 text-sm text-ink-600">
                {adding ? 'Finish adding your items.' : 'Add it to this order. Same delivery fee.'}
              </p>
            </div>
            <span aria-label={`${secondsLeft} seconds left`} className="text-xl font-extrabold tabular-nums text-nearkart-700">
              {formatCountdown(secondsLeft)}
            </span>
          </div>
          <button className={`${primaryButton} mt-4`} disabled={isStarting} onClick={() => void open()} type="button">
            {isStarting ? 'Asking the shop to wait…' : adding ? 'Continue adding' : 'Add items'}
          </button>
        </div>
      ) : null}
      {isOpen ? <AddItemsPanel onClose={close} onOrder={onOrder} order={order} secondsLeft={secondsLeft} /> : null}
    </>
  )
}

/** The same card for a page that doesn't read the order itself (the one right after checkout). */
export function AddItemsForOrder({ orderId, onOrder }: { orderId: string; onOrder: (order: Order) => void }) {
  const [order, setOrder] = useState<Order | null>(null)

  useEffect(() => {
    let current = true
    getOrderById(orderId)
      .then((response) => current && setOrder(response.item))
      .catch(() => undefined) // Only an extra: the order's own page shows any problem.
    return () => {
      current = false
    }
  }, [orderId])

  function update(next: Order) {
    setOrder(next)
    onOrder(next)
  }

  return order ? <AddItemsCard onOrder={update} order={order} /> : null
}

function AddItemsPanel({
  order,
  secondsLeft,
  onOrder,
  onClose,
}: {
  order: Order
  secondsLeft: number
  onOrder: (order: Order) => void
  onClose: (note: string | null) => void
}) {
  const [search, setSearch] = useState('')
  const trimmed = useDebouncedValue(search, 300).trim()
  const [products, setProducts] = useState<PublicCatalogProduct[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [picked, setPicked] = useState<PickedItem[]>([])
  const [optionsFor, setOptionsFor] = useState<PublicCatalogProduct | null>(null)
  const [isSending, setIsSending] = useState(false)
  // Same id for every try of this selection: sending it twice never adds twice.
  const requestId = useRef(`add_${crypto.getRandomValues(new Uint32Array(3)).join('_')}`)

  useEffect(() => {
    setPage(1)
  }, [trimmed])

  useEffect(() => {
    let current = true
    setIsLoading(true)
    getShopCatalog(order.shopId, { search: trimmed || undefined, inStockOnly: true, page, limit: 20 })
      .then((response) => {
        if (!current) return
        setProducts((shown) => (page === 1 ? response.items : appendUniqueBy(shown, response.items, (product) => product.id)))
        setHasMore(response.pagination.page < response.pagination.totalPages)
        setError(null)
      })
      .catch((loadError) => {
        if (current) setError(getApiErrorMessage(loadError, 'Unable to load the products right now.'))
      })
      .finally(() => {
        if (current) setIsLoading(false)
      })
    return () => {
      current = false
    }
  }, [order.shopId, trimmed, page])

  // The page behind must not scroll under the panel.
  useEffect(() => {
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = before
    }
  }, [])

  // Time ran out, or the shop closed the order: nothing more to do here.
  const isOver = !isSending && (order.addItems?.state !== 'ADDING' || secondsLeft === 0)
  useEffect(() => {
    if (isOver) onClose('Time is up. No items were added, your order is as you placed it.')
  }, [isOver, onClose])

  const orderedQuantity = (productId: string, variantId: string | null) =>
    order.items
      .filter((item) => item.inventoryProductId === productId && (!item.inventoryVariantId || item.inventoryVariantId === variantId))
      .reduce((sum, item) => sum + item.quantity, 0)

  const pickedQuantity = (productId: string, variantId: string | null) =>
    picked.find((item) => item.productId === productId && item.variantId === variantId)?.quantity ?? 0

  function setQuantity(productId: string, variantId: string, price: number, available: number, wanted: number) {
    const quantity = Math.max(0, Math.min(wanted, available - orderedQuantity(productId, variantId)))
    setPicked((items) => {
      const others = items.filter((item) => item.productId !== productId || item.variantId !== variantId)
      return quantity > 0 ? [...others, { productId, variantId, price, quantity }] : others
    })
  }

  const setVariant = (product: PublicCatalogProduct, variant: PublicCatalogVariant, quantity: number) =>
    setQuantity(product.id, variant.id, variant.price, variant.stock.availableQty, quantity)

  function stop() {
    if (!window.confirm('Stop adding items? Your order stays as you placed it. You can do this only once per order.')) return
    stopAddingItems(order.id)
      .then((response) => onOrder(response.item))
      .catch(() => undefined) // The shop stops waiting by itself when the time is up.
    onClose(null)
  }

  async function submit() {
    setIsSending(true)
    setError(null)
    try {
      const response = await addItemsToOrder(order.id, {
        requestId: requestId.current,
        items: picked.map(({ price, ...item }) => ({ ...item, expectedPrice: price })),
      })
      onOrder(response.item)
      onClose(null)
    } catch (submitError) {
      // Put the new prices on the picked items, so the next try is for what the customer sees.
      const changed: unknown = axios.isAxiosError(submitError)
        ? submitError.response?.data?.details?.validation?.changedPriceItems
        : undefined
      if (Array.isArray(changed)) {
        setPicked((items) =>
          items.map((item) => {
            const now = (changed as Array<{ productId: string; variantId: string | null; price: number | null }>).find(
              (entry) => entry.productId === item.productId && (!entry.variantId || entry.variantId === item.variantId),
            )
            return now?.price ? { ...item, price: now.price } : item
          }),
        )
      }
      setError(getApiErrorMessage(submitError, 'The items could not be added. Please try again.'))
      getOrderById(order.id)
        .then((response) => onOrder(response.item))
        .catch(() => undefined)
    } finally {
      setIsSending(false)
    }
  }

  const units = picked.reduce((sum, item) => sum + item.quantity, 0)
  const total = picked.reduce((sum, item) => sum + item.quantity * item.price, 0)

  return createPortal(
    <div aria-label="Add items to your order" aria-modal="true" className="fixed inset-0 z-40 flex justify-center bg-ink-900/40" role="dialog">
      <div className="flex h-full w-full max-w-2xl flex-col bg-white sm:my-6 sm:h-auto sm:max-h-[calc(100%-3rem)] sm:overflow-hidden sm:rounded-[2rem]">
        <div className="flex items-center gap-3 bg-nearkart-50 px-5 py-4">
          <p className="min-w-0 flex-1 truncate font-bold text-ink-900">The shop is waiting</p>
          <span aria-label={`${secondsLeft} seconds left`} className="text-xl font-extrabold tabular-nums text-nearkart-700">
            {formatCountdown(secondsLeft)}
          </span>
          <button className="rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700" disabled={isSending} onClick={stop} type="button">
            Stop
          </button>
        </div>

        <div className="px-5 pt-4">
          <input
            aria-label={`Search in ${order.shopName}`}
            className="w-full rounded-2xl border border-ink-100 px-4 py-3 text-base outline-none focus:border-nearkart-500"
            onChange={(event) => setSearch(event.target.value)}
            placeholder={`Search in ${order.shopName}`}
            type="search"
            value={search}
          />
        </div>

        <ul className="flex-1 divide-y divide-ink-50 overflow-y-auto px-5">
          {products.map((product) => {
            const manySizes = product.hasVariants && product.variantCount > 1
            const inOrder = orderedQuantity(product.id, product.variantId)
            const left = product.availableQty - inOrder
            const quantity = manySizes
              ? picked.filter((item) => item.productId === product.id).reduce((sum, item) => sum + item.quantity, 0)
              : pickedQuantity(product.id, product.variantId)
            const set = (next: number) =>
              product.variantId && setQuantity(product.id, product.variantId, product.price, product.availableQty, next)
            return (
              <li className="flex items-center gap-3 py-3" key={product.id}>
                <ProductImage category={product.category?.name} className="h-14 w-14 shrink-0 rounded-xl" iconClassName="text-2xl" image={product.image} name={product.name} />
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-sm font-semibold text-ink-900">{product.name}</p>
                  <p className="truncate text-xs text-slate-500">
                    {[
                      manySizes ? `${product.variantCount} sizes` : packSizeLabel(product),
                      inOrder > 0 && !manySizes ? `${inOrder} already ordered` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <p className="text-sm font-bold text-ink-900">{formatCurrency(product.price)}</p>
                </div>
                {manySizes ? (
                  <button className="shrink-0 rounded-full border border-nearkart-300 px-4 py-2 text-sm font-semibold text-nearkart-700" onClick={() => setOptionsFor(product)} type="button">
                    {quantity > 0 ? `${quantity} added` : 'Options'}
                  </button>
                ) : quantity > 0 ? (
                  <QuantityControl canRemove className="shrink-0" max={left} onChange={set} onDecrease={() => set(quantity - 1)} onIncrease={() => set(quantity + 1)} quantity={quantity} />
                ) : (
                  <button
                    aria-label={`Add ${product.name}`}
                    className="shrink-0 rounded-full border border-nearkart-300 px-5 py-2 text-sm font-semibold text-nearkart-700 disabled:border-slate-200 disabled:text-slate-400"
                    disabled={left <= 0}
                    onClick={() => set(1)}
                    type="button"
                  >
                    {left <= 0 ? 'No more left' : 'Add'}
                  </button>
                )}
              </li>
            )
          })}
          {isLoading ? <li className="py-6 text-center text-sm text-slate-500">Loading…</li> : null}
          {!isLoading && !error && products.length === 0 ? (
            <li className="py-6 text-center text-sm text-slate-500">Nothing found. Check the spelling or try a shorter word.</li>
          ) : null}
          {!isLoading && hasMore ? (
            <li className="py-4 text-center">
              <button className="text-sm font-semibold text-nearkart-700" onClick={() => setPage((current) => current + 1)} type="button">
                Show more
              </button>
            </li>
          ) : null}
        </ul>

        <div className="border-t border-ink-100 px-5 py-4">
          {error ? (
            <p className="mb-3 text-sm text-rose-700" role="alert">
              {error}
            </p>
          ) : null}
          <p className="mb-3 text-center text-sm text-ink-600">
            {units > 0
              ? `New total ${formatCurrency(order.totalAmount + total)} · delivery fee stays the same`
              : 'Pick what you forgot. It comes with the same delivery.'}
          </p>
          <button className={primaryButton} disabled={units === 0 || isSending} onClick={() => void submit()} type="button">
            {isSending ? 'Adding…' : units > 0 ? `Add ${units} item${units === 1 ? '' : 's'} · ${formatCurrency(total)}` : 'Add to order'}
          </button>
        </div>
      </div>

      {optionsFor ? (
        <VariantPickerModal
          isOpen
          onAdd={(variant) => setVariant(optionsFor, variant, 1)}
          onClose={() => setOptionsFor(null)}
          onDecrease={(variant) => setVariant(optionsFor, variant, pickedQuantity(optionsFor.id, variant.id) - 1)}
          onIncrease={(variant) => setVariant(optionsFor, variant, pickedQuantity(optionsFor.id, variant.id) + 1)}
          onUpdateQty={(variant, quantity) => setVariant(optionsFor, variant, quantity)}
          product={optionsFor}
          variantQuantities={Object.fromEntries(picked.filter((item) => item.productId === optionsFor.id).map((item) => [item.variantId, item.quantity]))}
        />
      ) : null}
    </div>,
    document.body,
  )
}
