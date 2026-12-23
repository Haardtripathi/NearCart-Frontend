import type { StatusPillProps } from '@/components/StatusPill'
import type { EtaRange, PublicShopSummary } from '@/types/api'

export function formatEtaRange(range: EtaRange): string {
  return `${range.minMinutes}–${range.maxMinutes} min`
}

/** Tiered tone so the badge gives a glanceable speed signal, in StatusPill's own colours. */
export function getEtaTone(range: EtaRange): StatusPillProps['tone'] {
  if (range.maxMinutes <= 40) {
    return 'success'
  }

  return range.maxMinutes <= 75 ? 'warning' : 'danger'
}

/** Why a shop can't deliver to the chosen address. */
export function getNoDeliveryLabel(shop: Pick<PublicShopSummary, 'deliveryEnabled'>): string {
  return shop.deliveryEnabled ? 'Too far to deliver' : "Doesn't deliver"
}
