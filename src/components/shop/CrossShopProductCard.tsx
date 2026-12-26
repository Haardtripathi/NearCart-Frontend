import { useState } from 'react'
import { Link } from 'react-router-dom'

import { StatusPill } from '@/components/StatusPill'
import { QuantityControl } from '@/components/cart/QuantityControl'
import { ProductPhotos } from '@/components/shop/ProductPhotos'
import { VegMark } from '@/components/shop/VegMark'
import { VariantPickerModal } from '@/components/shop/VariantPickerModal'
import { useCartStore, useShopCart } from '@/store/cartStore'
import type {
  PublicCatalogVariant,
  PublicSearchResultItem,
  PublicShopSummary,
} from '@/types/api'
import type { CartItem } from '@/types/cart'
import { formatCurrency } from '@/utils/formatCurrency'
import { cardSizeLabel, packSizeLabel } from '@/utils/packSize'
import { canOrderFrom, getLaterLabel, getShopOpenLabel } from '@/utils/shopAvailability'
import { stockNote } from '@/utils/stockNote'

interface CrossShopProductCardProps {
  product: PublicSearchResultItem
}

const stockToneByStatus = {
  IN_STOCK: 'success',
  LOW_STOCK: 'warning',
  OUT_OF_STOCK: 'danger',
} as const

/**
 * Cart-item builder mirrors the pattern in `ShopDetailsPage.createCartItem`, adapted for a
 * `PublicShopSummary` (search/trending results embed the lighter shop summary, not the full
 * shop-detail shape).
 */
function createCartItem(
  shop: PublicShopSummary,
  product: PublicSearchResultItem,
  variant?: PublicCatalogVariant,
): CartItem {
  const variantId = variant?.id ?? product.variantId

  return {
    cartItemId: `${product.id}:${variantId}`,
    productId: product.id,
    variantId,
    shopId: shop.id,
    shopName: shop.name,
    name: variant && !variant.isDefault ? `${product.name} (${variant.name})` : product.name,
    description: product.description,
    brand: product.brand?.name ?? null,
    category: product.category?.name ?? null,
    unitLabel: packSizeLabel(product, variant),
    image: variant?.imageUrl ?? product.image,
    price: variant?.price ?? product.price,
    mrp: variant?.mrp ?? product.mrp,
    stockQty: variant?.stock.availableQty ?? product.availableQty,
    stockStatus: variant?.stock.stockStatus ?? product.stockStatus,
    quantity: 1,
  }
}

/**
 * Product card variant used on cross-shop surfaces (home trending rail, search results) — same
 * visual language as `ProductCard`, but also shows/links the product's shop, since these items
 * are pulled from many shops at once.
 */
const EMPTY_ITEMS: CartItem[] = []

export function CrossShopProductCard({ product }: CrossShopProductCardProps) {
  const [isVariantPickerOpen, setIsVariantPickerOpen] = useState(false)
  const shopId = product.shop.id
  const items = useShopCart(shopId)?.items ?? EMPTY_ITEMS
  const addItem = useCartStore((state) => state.addItem)
  const increaseQty = (cartItemId: string) => useCartStore.getState().increaseQty(shopId, cartItemId)
  const decreaseQty = (cartItemId: string) => useCartStore.getState().decreaseQty(shopId, cartItemId)
  const updateQty = (cartItemId: string, quantity: number) =>
    useCartStore.getState().updateQty(shopId, cartItemId, quantity)

  const showMrp = (product.mrp ?? 0) > product.price
  const isOutOfStock = product.stockStatus === 'OUT_OF_STOCK'
  const hasMultipleVariants = product.hasVariants && product.variantCount > 1
  const note = stockNote(product.availableQty, product.maxPerOrder)
  const orderingDisabled = !canOrderFrom(product.shop)

  const productCartItems = items.filter((item) => item.productId === product.id)
  const defaultCartItem = productCartItems.find(
    (item) => item.variantId === product.variantId,
  )
  const variantQuantities = Object.fromEntries(
    productCartItems
      .filter((item) => item.variantId)
      .map((item) => [item.variantId as string, item.quantity]),
  )

  // Multi-shop basket: a product from another shop just opens that shop's own section — no
  // "clear your cart?" prompt any more (see store/cartStore.ts).
  function addCartItem(cartItem: CartItem) {
    addItem(cartItem)
  }

  return (
    <article className="flex h-full w-full flex-col rounded-[1.25rem] border border-white/80 bg-white/95 p-3 sm:rounded-[1.75rem] sm:p-5 shadow-[0_20px_70px_-45px_rgba(28,20,10,0.45)] transition-all hover:-translate-y-0.5 hover:shadow-[0_24px_70px_-40px_rgba(28,20,10,0.5)]">
      <Link className="relative mb-3 block overflow-hidden rounded-2xl sm:mb-4 sm:rounded-[1.35rem] bg-nearkart-50" to={`/shops/${product.shop.slug}`}>
        <ProductPhotos
          category={product.category?.name}
          className="h-28 w-full sm:h-36"
          image={product.image}
          name={product.name}
          photos={product.photos}
        />
        <VegMark className="absolute left-2 top-2" foodType={product.foodType} />
      </Link>

      <div className="flex flex-1 flex-col">
        <Link
          className="text-[10px] font-bold uppercase tracking-[0.2em] text-nearkart-600 hover:underline"
          to={`/shops/${product.shop.slug}`}
        >
          {product.shop.name}
        </Link>

        <div className="mt-1 flex flex-col items-start gap-2">
          <h3 className="font-display text-base font-bold leading-snug text-ink-900 line-clamp-2">
            {product.name}
          </h3>
          {product.stockStatus === 'IN_STOCK' ? null : (
            <StatusPill
              label={product.stockStatus.replaceAll('_', ' ')}
              tone={stockToneByStatus[product.stockStatus]}
            />
          )}
        </div>

        <p className="mt-1 text-xs text-slate-500">
          {[product.brand?.name, cardSizeLabel(product)].filter(Boolean).join(' • ')}
        </p>

        <div className="mt-auto flex flex-wrap items-baseline gap-x-2 pt-3">
          <div className="text-lg font-semibold text-ink-900">
            {formatCurrency(product.price)}
          </div>
          {showMrp ? (
            <div className="text-xs text-slate-400 line-through">
              {formatCurrency(product.mrp ?? 0)}
            </div>
          ) : null}
        </div>

        {!hasMultipleVariants && product.maxPerOrder && note ? <p className="mt-1 text-xs font-semibold text-amber-700">{note}</p> : null}
        {getLaterLabel(product.shop) ? (
          <p className="mt-1 text-xs font-semibold text-amber-800">{getLaterLabel(product.shop)}</p>
        ) : null}

        <div className="mt-3">
          {orderingDisabled ? (
            <button
              className="inline-flex w-full cursor-not-allowed items-center justify-center rounded-full bg-slate-100 px-4 py-2.5 text-sm font-semibold text-slate-400"
              disabled
              type="button"
            >
              {getShopOpenLabel(product.shop)}
            </button>
          ) : hasMultipleVariants ? (
            <>
              <button
                className="inline-flex w-full items-center justify-center rounded-full bg-nearkart-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-nearkart-700"
                onClick={() => setIsVariantPickerOpen(true)}
                type="button"
              >
                Select options
              </button>
              <VariantPickerModal
                isOpen={isVariantPickerOpen}
                onAdd={(variant) => addCartItem(createCartItem(product.shop, product, variant))}
                onClose={() => setIsVariantPickerOpen(false)}
                onDecrease={(variant) => decreaseQty(`${product.id}:${variant.id}`)}
                onIncrease={(variant) => increaseQty(`${product.id}:${variant.id}`)}
                onUpdateQty={(variant, quantity) =>
                  updateQty(`${product.id}:${variant.id}`, quantity)
                }
                product={product}
                variantQuantities={variantQuantities}
              />
            </>
          ) : (defaultCartItem?.quantity ?? 0) > 0 ? (
            <QuantityControl
              canRemove
              className="w-full justify-between"
              max={product.availableQty}
              onChange={(quantity) =>
                defaultCartItem && updateQty(defaultCartItem.cartItemId, quantity)
              }
              onDecrease={() => defaultCartItem && decreaseQty(defaultCartItem.cartItemId)}
              onIncrease={() => defaultCartItem && increaseQty(defaultCartItem.cartItemId)}
              quantity={defaultCartItem?.quantity ?? 0}
            />
          ) : (
            <button
              className="inline-flex w-full items-center justify-center rounded-full bg-nearkart-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-nearkart-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
              disabled={isOutOfStock}
              onClick={() => addCartItem(createCartItem(product.shop, product))}
              type="button"
            >
              {isOutOfStock ? 'Out of stock' : 'Add to cart'}
            </button>
          )}
        </div>
      </div>
    </article>
  )
}
