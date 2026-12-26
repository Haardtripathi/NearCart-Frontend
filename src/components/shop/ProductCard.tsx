import { useState } from 'react'

import { StatusPill } from '@/components/StatusPill'
import { QuantityControl } from '@/components/cart/QuantityControl'
import { ProductPhotos } from '@/components/shop/ProductPhotos'
import { VegMark } from '@/components/shop/VegMark'
import { VariantPickerModal } from '@/components/shop/VariantPickerModal'
import type { PublicCatalogProduct, PublicCatalogVariant } from '@/types/api'
import { formatCurrency } from '@/utils/formatCurrency'
import { cardSizeLabel } from '@/utils/packSize'
import { stockNote } from '@/utils/stockNote'

interface ProductCardProps {
  product: PublicCatalogProduct
  quantityInCart: number
  onAddToCart: () => void
  onIncreaseQty: () => void
  onDecreaseQty: () => void
  onUpdateQty: (quantity: number) => void
  /**
   * Only needed for products with 2+ variants (`hasVariants && variantCount > 1`) — powers the
   * "Select options" flow. Single-variant products never read these, so callers rendering only
   * single-variant products can omit them entirely.
   */
  variantQuantities?: Record<string, number>
  onAddVariant?: (variant: PublicCatalogVariant) => void
  onIncreaseVariant?: (variant: PublicCatalogVariant) => void
  onDecreaseVariant?: (variant: PublicCatalogVariant) => void
  onUpdateVariantQty?: (variant: PublicCatalogVariant, quantity: number) => void
  /**
   * True whenever the shop isn't accepting orders right now (its
   * `todayStatus !== 'OPEN'`) — hides quantity controls and the variant
   * picker in favor of a single disabled button, regardless of stock.
   */
  orderingDisabled?: boolean
  /** Shown on the disabled button when `orderingDisabled` is true, e.g. "Closed today". */
  orderingDisabledLabel?: string
}

const stockToneByStatus = {
  IN_STOCK: 'success',
  LOW_STOCK: 'warning',
  OUT_OF_STOCK: 'danger',
} as const

export function ProductCard({
  product,
  quantityInCart,
  onAddToCart,
  onIncreaseQty,
  onDecreaseQty,
  onUpdateQty,
  variantQuantities,
  onAddVariant,
  onIncreaseVariant,
  onDecreaseVariant,
  onUpdateVariantQty,
  orderingDisabled = false,
  orderingDisabledLabel = 'Unavailable',
}: ProductCardProps) {
  const [isVariantPickerOpen, setIsVariantPickerOpen] = useState(false)
  const showMrp = (product.mrp ?? 0) > product.price
  const isOutOfStock = product.stockStatus === 'OUT_OF_STOCK'
  const hasMultipleVariants = product.hasVariants && product.variantCount > 1
  const note = stockNote(product.availableQty, product.maxPerOrder)

  return (
    <article className="flex h-full flex-col rounded-[1.25rem] border border-white/80 bg-white/95 p-3 sm:rounded-[1.75rem] sm:p-5 shadow-[0_20px_70px_-45px_rgba(28,20,10,0.45)] transition-all hover:-translate-y-0.5 hover:shadow-[0_24px_70px_-40px_rgba(28,20,10,0.5)]">
      <div className="relative mb-3 overflow-hidden rounded-2xl sm:mb-4 sm:rounded-[1.35rem] bg-nearkart-50">
        <ProductPhotos
          category={product.category?.name}
          className="h-28 w-full sm:h-44"
          iconClassName="text-4xl"
          image={product.image}
          name={product.name}
          photos={product.photos}
        />
        <VegMark className="absolute left-2 top-2" foodType={product.foodType} />
      </div>

      <div className="flex flex-1 flex-col">
        <div className="flex flex-col-reverse items-start gap-2">
          <div>
            <h2 className="line-clamp-2 font-display text-base font-bold leading-snug text-ink-900 sm:text-lg">
              {product.name}
            </h2>
            <p className="mt-1 text-xs text-slate-600 sm:text-sm">
              {[product.brand?.name, cardSizeLabel(product)].filter(Boolean).join(' • ')}
            </p>
          </div>
          {/* Only worth saying when it is not simply in stock. */}
          {product.stockStatus === 'IN_STOCK' ? null : (
            <StatusPill
              label={product.stockStatus.replaceAll('_', ' ')}
              tone={stockToneByStatus[product.stockStatus]}
            />
          )}
        </div>

        <div className="mt-auto flex flex-wrap items-baseline gap-x-2 pt-3 sm:pt-5">
          <div className="text-lg font-bold text-ink-900">
            {formatCurrency(product.price)}
          </div>
          {showMrp ? (
            <div className="text-sm text-slate-400 line-through">
              {formatCurrency(product.mrp ?? 0)}
            </div>
          ) : null}
          {!isOutOfStock && !hasMultipleVariants && note ? <div className="text-xs font-semibold text-amber-700">{note}</div> : null}
        </div>

        <div className="mt-3 sm:mt-5">
          {orderingDisabled ? (
            <button
              className="inline-flex w-full cursor-not-allowed items-center justify-center rounded-full bg-slate-100 px-3 py-3 text-sm font-semibold text-slate-400"
              disabled
              type="button"
            >
              {orderingDisabledLabel}
            </button>
          ) : hasMultipleVariants ? (
            <>
              <button
                className="inline-flex w-full items-center justify-center rounded-full bg-nearkart-600 px-3 py-3 text-sm font-semibold text-white transition hover:bg-nearkart-700"
                onClick={() => setIsVariantPickerOpen(true)}
                type="button"
              >
                Select options
              </button>
              <VariantPickerModal
                isOpen={isVariantPickerOpen}
                onAdd={(variant) => onAddVariant?.(variant)}
                onClose={() => setIsVariantPickerOpen(false)}
                onDecrease={(variant) => onDecreaseVariant?.(variant)}
                onIncrease={(variant) => onIncreaseVariant?.(variant)}
                onUpdateQty={(variant, quantity) => onUpdateVariantQty?.(variant, quantity)}
                product={product}
                variantQuantities={variantQuantities ?? {}}
              />
            </>
          ) : quantityInCart > 0 ? (
            <QuantityControl
              canRemove
              className="w-full justify-between"
              max={product.availableQty}
              onChange={onUpdateQty}
              onDecrease={onDecreaseQty}
              onIncrease={onIncreaseQty}
              quantity={quantityInCart}
            />
          ) : (
            <button
              className="inline-flex w-full items-center justify-center rounded-full bg-nearkart-600 px-3 py-3 text-sm font-semibold text-white transition hover:bg-nearkart-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
              disabled={isOutOfStock}
              onClick={onAddToCart}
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
