import { Link } from 'react-router-dom'
import { useEffect, useRef } from 'react'

import { FavoriteButton } from '@/components/shop/FavoriteButton'
import { ShopDeliveryLine, ShopRating, ShopState } from '@/components/shop/ShopFacts'
import { ShopImage } from '@/components/shop/ShopImage'
import type { ShopEntry } from '@/hooks/useShopDirectory'
import { formatCurrency } from '@/utils/formatCurrency'
import { packSizeLabel } from '@/utils/packSize'
import { canDeliverHere } from '@/utils/shopFilters'
import { isShopTakingOrders } from '@/utils/shopAvailability'

/** Up to two products of this shop that match the search, with what they cost here. */
export function MatchedProducts({ entry }: { entry: ShopEntry }) {
  if (entry.matches.length === 0) return null

  return (
    <ul className="space-y-1">
      {entry.matches.slice(0, 2).map((item) => (
        <li className="flex items-baseline justify-between gap-3 text-xs" key={`${item.id}:${item.variantId}`}>
          <span className="truncate text-ink-700">
            {[item.name, packSizeLabel(item)].filter(Boolean).join(' · ')}
          </span>
          <span className="shrink-0 font-bold text-ink-900">{formatCurrency(item.price)}</span>
        </li>
      ))}
    </ul>
  )
}

interface ShopRowProps {
  entry: ShopEntry
  isSelected: boolean
  onSelect: () => void
  onHover: (isHovered: boolean) => void
}

/** One shop in the list beside the map. Choosing it shows its pin; the arrow opens the shop. */
export function ShopRow({ entry, isSelected, onSelect, onHover }: ShopRowProps) {
  const { shop } = entry
  const ref = useRef<HTMLLIElement>(null)
  const isMuted = !canDeliverHere(shop) || !isShopTakingOrders(shop)

  // A pin was chosen on the map: bring its row into view, moving only the list, not the page.
  useEffect(() => {
    const row = ref.current
    const list = row?.closest<HTMLElement>('[data-shop-rows]')
    if (!isSelected || !row || !list) return
    const top = row.offsetTop - list.offsetTop
    if (top < list.scrollTop || top + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTo({ top: top - 12, behavior: 'smooth' })
    }
  }, [isSelected])

  return (
    <li
      className={`rounded-2xl border p-3 transition ${isSelected ? 'border-nearkart-400 bg-nearkart-50' : 'border-ink-100 bg-white hover:border-nearkart-200'}`}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      ref={ref}
    >
      <div className="flex items-start gap-3">
        <button
          aria-pressed={isSelected}
          className="flex min-w-0 flex-1 items-start gap-3 text-left"
          onClick={onSelect}
          type="button"
        >
          <ShopImage
            category={shop.category}
            className={`h-16 w-16 shrink-0 rounded-xl ${isMuted ? 'opacity-70 grayscale' : ''}`}
            iconClassName="text-2xl"
            logoImageUrl={shop.logoImageUrl}
            name={shop.name}
          />
          <span className="min-w-0 flex-1 space-y-0.5">
            <span className="block truncate font-display text-sm font-bold text-ink-900">{shop.name}</span>
            <span className="flex flex-wrap items-center gap-x-2">
              <ShopState shop={shop} />
              <ShopRating shop={shop} />
            </span>
            <ShopDeliveryLine shop={shop} />
          </span>
        </button>
        <div className="flex flex-col items-center gap-2">
          <FavoriteButton shopId={shop.id} shopName={shop.name} />
          <Link
            aria-label={`Open ${shop.name}`}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-ink-50 text-sm font-bold text-ink-700 transition hover:bg-nearkart-600 hover:text-white"
            to={`/shops/${shop.slug}`}
          >
            →
          </Link>
        </div>
      </div>
      {entry.matches.length > 0 ? (
        <div className="mt-2 border-t border-ink-50 pt-2">
          <MatchedProducts entry={entry} />
        </div>
      ) : null}
    </li>
  )
}
