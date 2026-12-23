import { useCallback, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { FavoriteButton } from '@/components/shop/FavoriteButton'
import { ShopDeliveryLine, ShopRating, ShopState } from '@/components/shop/ShopFacts'
import { ShopImage } from '@/components/shop/ShopImage'
import { ShopMap } from '@/components/shop/ShopMap'
import { MatchedProducts, ShopRow } from '@/components/shop/ShopRow'
import type { GeolocationCoordinates } from '@/hooks/useGeolocation'
import type { ShopEntry } from '@/hooks/useShopDirectory'
import { canDeliverHere } from '@/utils/shopFilters'
import { getShopOpenMessage } from '@/utils/shopAvailability'

interface ShopMapViewProps {
  entries: ShopEntry[]
  home: GeolocationCoordinates | null
  fitKey: string
  // Slug of the chosen shop, kept in the URL by the page.
  selectedSlug: string
  onSelect: (slug: string) => void
  onUnavailable: () => void
  isLoading: boolean
  // Shown when `entries` is empty. The map stays, so changing a filter doesn't load it again.
  emptyState: ReactNode
}

function CloseButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      aria-label="Close"
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ink-50 text-sm font-bold text-ink-600 hover:bg-ink-100"
      onClick={onClick}
      type="button"
    >
      ✕
    </button>
  )
}

function SelectedShopCard({ entry, onClose }: { entry: ShopEntry; onClose: () => void }) {
  const { shop } = entry
  const canDeliver = canDeliverHere(shop)
  const openMessage = canDeliver ? getShopOpenMessage(shop) : null

  return (
    <article aria-label={shop.name} className="space-y-3 rounded-3xl border border-ink-100 bg-white p-4 shadow-glass-strong">
      <div className="flex gap-3">
        <ShopImage
          category={shop.category}
          className={`h-20 w-20 shrink-0 rounded-2xl ${canDeliver ? '' : 'opacity-70 grayscale'}`}
          iconClassName="text-3xl"
          logoImageUrl={shop.logoImageUrl}
          name={shop.name}
        />
        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="line-clamp-2 font-display text-base font-bold leading-snug text-ink-900">{shop.name}</h3>
          <p className="truncate text-xs text-ink-400">{[shop.category, shop.area].filter(Boolean).join(' · ')}</p>
          <div className="flex flex-wrap items-center gap-x-2">
            <ShopState shop={shop} />
            <ShopRating shop={shop} />
          </div>
          <ShopDeliveryLine shop={shop} />
        </div>
        <div className="flex flex-col gap-2">
          <CloseButton onClick={onClose} />
          <FavoriteButton shopId={shop.id} shopName={shop.name} />
        </div>
      </div>
      {openMessage ? <p className="text-xs font-medium text-ink-500">{openMessage}</p> : null}
      <MatchedProducts entry={entry} />
      <Link
        className={`flex h-11 items-center justify-center rounded-xl text-sm font-bold transition active:scale-95 ${canDeliver ? 'bg-nearkart-600 text-white hover:bg-nearkart-700' : 'bg-ink-50 text-ink-700 hover:bg-ink-100'}`}
        to={`/shops/${shop.slug}`}
      >
        {canDeliver ? 'Open shop' : 'View shop'}
      </Link>
    </article>
  )
}

/** The map with its shop card; on wide screens also the list, kept in step with the pins. */
export function ShopMapView({
  entries,
  home,
  fitKey,
  selectedSlug,
  onSelect,
  onUnavailable,
  isLoading,
  emptyState,
}: ShopMapViewProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  // Shops sharing one spot, waiting for the customer to choose between them.
  const [groupIds, setGroupIds] = useState<string[]>([])
  const selected = entries.find(({ shop }) => shop.slug === selectedSlug) ?? null
  const group = entries.filter(({ shop }) => groupIds.includes(shop.id))

  const selectById = useCallback(
    (shopId: string) => {
      setGroupIds([])
      onSelect(entries.find(({ shop }) => shop.id === shopId)?.shop.slug ?? '')
    },
    [entries, onSelect],
  )
  const selectGroup = useCallback(
    (shopIds: string[]) => {
      setGroupIds(shopIds)
      onSelect('')
    },
    [onSelect],
  )

  const row = (entry: ShopEntry) => (
    <ShopRow
      entry={entry}
      isSelected={entry === selected}
      key={entry.shop.id}
      onHover={(isHovered) => setHoveredId(isHovered ? entry.shop.id : null)}
      onSelect={() => selectById(entry.shop.id)}
    />
  )
  const firstFar = entries.findIndex(({ shop }) => !canDeliverHere(shop))
  const reachable = firstFar === -1 ? entries : entries.slice(0, firstFar)
  const far = firstFar === -1 ? [] : entries.slice(firstFar)

  return (
    <div className="-mx-6 h-[calc(100dvh-26rem)] min-h-[26rem] sm:-mx-8 lg:mx-0 lg:grid lg:h-[calc(100dvh-23rem)] lg:min-h-[32rem] lg:grid-cols-[22rem_1fr] lg:gap-4 xl:grid-cols-[25rem_1fr]">
      <div className="hidden overflow-y-auto pr-1 [scrollbar-width:thin] lg:block" data-shop-rows>
        {isLoading
          ? Array.from({ length: 5 }, (_, index) => (
              <div className="mb-2 h-24 animate-pulse rounded-2xl bg-ink-50" key={index} />
            ))
          : null}
        {entries.length === 0 ? emptyState : null}
        <ul className="space-y-2">{reachable.map(row)}</ul>
        {far.length > 0 ? (
          <>
            <h3 className="px-1 pb-2 pt-5 text-xs font-bold uppercase tracking-wider text-ink-500">Too far to deliver</h3>
            <ul className="space-y-2">{far.map(row)}</ul>
          </>
        ) : null}
      </div>

      <div className="relative h-full overflow-hidden border-y border-ink-100 lg:rounded-3xl lg:border">
        <ShopMap
          entries={entries}
          fitKey={fitKey}
          home={home}
          hoveredId={hoveredId}
          onSelect={selectById}
          onSelectGroup={selectGroup}
          onUnavailable={onUnavailable}
          selectedId={selected?.shop.id ?? null}
        />
        {/* Above Google's logo and credits, which must stay visible. */}
        <div className="pointer-events-none absolute inset-x-3 bottom-7 z-10 flex justify-center lg:inset-x-auto lg:left-3 lg:w-96">
          <div className="pointer-events-auto w-full max-w-md">
            {selected ? (
              <SelectedShopCard entry={selected} onClose={() => onSelect('')} />
            ) : group.length > 1 ? (
              <div className="rounded-3xl border border-ink-100 bg-white p-4 shadow-glass-strong">
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="font-display text-base font-bold text-ink-900">{group.length} shops here</h3>
                  <CloseButton onClick={() => setGroupIds([])} />
                </div>
                <ul className="max-h-60 space-y-2 overflow-y-auto">{group.map(row)}</ul>
              </div>
            ) : isLoading ? (
              <p className="mx-auto w-fit rounded-full bg-white px-4 py-2 text-xs font-bold text-ink-700 shadow-md">
                Looking for shops…
              </p>
            ) : entries.length === 0 ? (
              <div className="lg:hidden">{emptyState}</div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}
