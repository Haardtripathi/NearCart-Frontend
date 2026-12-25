import { Link } from 'react-router-dom'
import { motion, useReducedMotion } from 'framer-motion'

import { StatusPill } from '@/components/StatusPill'
import { FavoriteButton } from '@/components/shop/FavoriteButton'
import { ShopRating } from '@/components/shop/ShopFacts'
import { ShopImage } from '@/components/shop/ShopImage'
import type { PublicShopSummary } from '@/types/api'
import { getCategoryIcon } from '@/utils/categoryIcons'
import { formatEtaRange, getEtaTone, getNoDeliveryLabel } from '@/utils/deliveryEta'
import { canOrderFrom, getLaterLabel, getShopOpenLabel, getShopOpenMessage, getTodayStatusTone, isShopTakingOrders } from '@/utils/shopAvailability'
import { canDeliverHere, getShownEta, getShownFee } from '@/utils/shopFilters'

interface ShopCardProps {
  shop: PublicShopSummary
}

export function ShopCard({ shop }: ShopCardProps) {
  const canDeliver = canDeliverHere(shop)
  const isOpenToday = canDeliver && isShopTakingOrders(shop)
  const todayStatusMessage = canDeliver ? getShopOpenMessage(shop) : null
  const eta = getShownEta(shop)
  const fee = getShownFee(shop)
  const canOrder = canDeliver && canOrderFrom(shop)
  const later = canDeliver ? getLaterLabel(shop) : null
  const distanceAndFee = [
    later,
    shop.distanceKm != null ? `${shop.distanceKm} km` : null,
    fee != null ? `₹${fee} delivery` : null,
  ].filter(Boolean).join(' · ')
  const prefersReducedMotion = useReducedMotion()

  return (
    <motion.article
      className={`group relative flex h-full flex-col overflow-hidden rounded-3xl border border-ink-100 bg-white shadow-[var(--shadow-card)] ${canOrder ? '' : 'opacity-80'}`}
      transition={{ type: 'spring', stiffness: 300, damping: 24 }}
      whileHover={canOrder && !prefersReducedMotion ? { y: -6, boxShadow: '0 18px 40px -18px rgba(28, 20, 10, 0.28)' } : undefined}
    >
      <div className="relative h-36 w-full">
        <ShopImage
          category={shop.category}
          className={`h-full w-full ${canDeliver ? '' : 'grayscale'}`}
          iconClassName="text-5xl"
          logoImageUrl={shop.logoImageUrl}
          name={shop.name}
        />
        <div className="absolute inset-x-3 top-3 flex items-center justify-between gap-2">
          {!canDeliver ? (
            <StatusPill label={getNoDeliveryLabel(shop)} />
          ) : isOpenToday ? (
            <StatusPill label={eta ? formatEtaRange(eta) : getShopOpenLabel(shop)} tone={eta ? getEtaTone(eta) : 'success'} />
          ) : (
            <StatusPill
              label={getShopOpenLabel(shop)}
              tone={shop.isOpenNow === false && shop.todayStatus === 'OPEN' ? 'warning' : getTodayStatusTone(shop.todayStatus)}
            />
          )}
          <FavoriteButton shopId={shop.id} shopName={shop.name} />
        </div>
        {distanceAndFee ? (
          <div className="absolute bottom-3 left-3 rounded-full bg-ink-900/75 px-2.5 py-1 text-[11px] font-bold text-white backdrop-blur-sm">
            {distanceAndFee}
          </div>
        ) : null}
      </div>

      <div className="flex flex-1 flex-col space-y-4 p-6">
        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.2em] text-nearkart-600">
          <span aria-hidden="true">{getCategoryIcon(shop.category)}</span>
          {shop.category}
        </div>

        <div>
          <h3 className="font-display text-xl font-bold text-ink-900 group-hover:text-nearkart-600 transition-colors">
            {shop.name}
          </h3>
          <p className="mt-1 text-xs font-medium text-ink-400">
            {[shop.area, shop.city].filter(Boolean).join(' • ')}
          </p>
        </div>

        {todayStatusMessage ? (
          <div
            className={`rounded-xl px-4 py-2.5 text-xs font-medium leading-relaxed ${shop.todayStatus === 'CLOSED'
                ? 'bg-rose-50 text-rose-700'
                : 'bg-amber-50 text-amber-800'
              }`}
          >
            {todayStatusMessage}
          </div>
        ) : null}

        <div className="grid grid-cols-2 gap-3 rounded-2xl bg-ink-50/50 p-4">
          <div className="space-y-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-ink-400">Rating</p>
            <ShopRating shop={shop} />
          </div>
          <div className="space-y-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-ink-400">Min. Order</p>
            <p className="text-sm font-bold text-ink-900">
              ₹{shop.minimumOrderAmount}
            </p>
          </div>
        </div>

        {shop.description && (
          <p className="line-clamp-2 text-xs leading-relaxed text-ink-500">
            {shop.description}
          </p>
        )}

        <Link
          className={`mt-auto flex h-11 items-center justify-center rounded-xl px-6 text-sm font-bold shadow-md transition active:scale-95 ${canOrder
              ? 'bg-nearkart-600 text-white shadow-nearkart-600/10 hover:bg-nearkart-700'
              : 'bg-ink-50 text-ink-500 shadow-none hover:bg-ink-100'
            }`}
          to={`/shops/${shop.slug}`}
        >
          {isOpenToday ? 'Open Shop' : canOrder ? 'Order for later' : 'View Shop'}
        </Link>
      </div>
    </motion.article>
  )
}
