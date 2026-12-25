import type { PublicShopSummary } from '@/types/api'
import { formatEtaRange, getNoDeliveryLabel } from '@/utils/deliveryEta'
import { canDeliverHere, getShownEta, getShownFee } from '@/utils/shopFilters'
import { getLaterLabel, getShopOpenLabel, isShopTakingOrders } from '@/utils/shopAvailability'

/** "★ 4.5 (12)", or "New" while nobody has reviewed the shop. */
export function ShopRating({ shop }: { shop: PublicShopSummary }) {
  if (!shop.reviewCount || shop.averageRating == null) {
    return <span className="text-xs font-semibold text-ink-400">No ratings yet</span>
  }

  return (
    <span className="inline-flex items-center gap-1 text-xs font-bold text-ink-900">
      <span aria-hidden="true" className="text-sun-500">★</span>
      <span className="sr-only">Rated</span>
      {shop.averageRating.toFixed(1)}
      <span className="font-medium text-ink-400">({shop.reviewCount})</span>
    </span>
  )
}

/** Open, closed or out of reach, always in words and not by colour alone. */
export function ShopState({ shop }: { shop: PublicShopSummary }) {
  if (!canDeliverHere(shop)) {
    return <span className="text-xs font-bold text-ink-500">{getNoDeliveryLabel(shop)}</span>
  }

  return (
    <span className={`text-xs font-bold ${isShopTakingOrders(shop) ? 'text-emerald-700' : 'text-rose-700'}`}>
      {getShopOpenLabel(shop)}
    </span>
  )
}

/** "25–35 min · ₹28 delivery · 1 km", leaving out whatever isn't known. */
export function ShopDeliveryLine({ shop }: { shop: PublicShopSummary }) {
  const eta = getShownEta(shop)
  const fee = getShownFee(shop)
  const facts = [
    eta ? formatEtaRange(eta) : canDeliverHere(shop) ? getLaterLabel(shop) : null,
    fee != null ? `₹${fee} delivery` : null,
    shop.distanceKm != null ? `${shop.distanceKm} km` : null,
  ].filter(Boolean)

  return <p className="text-xs font-medium text-ink-500">{facts.join(' · ')}</p>
}
