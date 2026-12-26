import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'

import { CategoryChips } from '@/components/category/CategoryChips'
import { TrendingRail } from '@/components/home/TrendingRail'
import { LocationPickerModal } from '@/components/location/LocationPickerModal'
import { StaggerGrid, StaggerItem } from '@/components/shared/StaggerGrid'
import { CrossShopProductCard } from '@/components/shop/CrossShopProductCard'
import { ShopCard } from '@/components/shop/ShopCard'
import { ShopFilterBar } from '@/components/shop/ShopFilterBar'
import { ShopMapView } from '@/components/shop/ShopMapView'
import { TellMeButton } from '@/components/shop/TellMeButton'
import { useCustomerCity } from '@/hooks/useCustomerCity'
import { useFavoriteShops } from '@/hooks/useFavoriteShops'
import type { GeolocationCoordinates } from '@/hooks/useGeolocation'
import { useReportSearchMiss } from '@/hooks/useReportSearchMiss'
import { MIN_PRODUCT_QUERY, useShopDirectory, type ShopEntry } from '@/hooks/useShopDirectory'
import { GOOGLE_MAPS_API_KEY } from '@/utils/googleMaps'
import { addRecentSearch } from '@/utils/recentSearches'
import {
  canDeliverHere,
  FILTER_PARAMS,
  getActiveFilters,
  matchesAll,
  readShopFilters,
  sortShops,
  type ActiveFilter,
} from '@/utils/shopFilters'

const PRODUCTS_SHOWN_FIRST = 12
const NO_ENTRIES: ShopEntry[] = []
const SHOP_GRID = 'grid gap-6 md:grid-cols-2 lg:grid-cols-3'

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

function Notice({ children, onRetry }: { children: string; onRetry?: () => void }) {
  return (
    <section
      className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 text-sm ${onRetry ? 'border-accent-100 bg-accent-50/60 text-accent-700' : 'border-ink-200 bg-white text-ink-700'}`}
      role="alert"
    >
      <span>{children}</span>
      {onRetry ? (
        <button className="rounded-xl bg-white px-4 py-2 text-xs font-bold text-accent-700 ring-1 ring-accent-200" onClick={onRetry} type="button">
          Try again
        </button>
      ) : null}
    </section>
  )
}

interface EmptyStateProps {
  search: string
  // Active filters, and how many shops each one alone is hiding.
  blockers: Array<{ filter: ActiveFilter; count: number }>
  hasFilters: boolean
  // Shown on the map, where there is little room.
  isCompact: boolean
  onRemove: (filter: ActiveFilter) => void
  onClearFilters: () => void
  onClearSearch: () => void
  // Where nobody delivers yet; null while we don't know the place.
  coordinates: GeolocationCoordinates | null
}

function EmptyState({ search, blockers, hasFilters, isCompact, onRemove, onClearFilters, onClearSearch, coordinates }: EmptyStateProps) {
  const button =
    'inline-flex min-h-11 items-center justify-center rounded-xl border border-nearkart-300 bg-white px-5 py-2 text-sm font-bold text-nearkart-800 transition hover:bg-nearkart-50'

  return (
    <div className={isCompact ? 'rounded-3xl border border-ink-100 bg-white p-5 shadow-glass-strong' : 'flex min-h-80 items-center justify-center rounded-[2.5rem] border border-dashed border-ink-200 bg-ink-50/50 p-8 sm:p-12'}>
      <div className="mx-auto flex max-w-md flex-col items-center text-center">
        {isCompact ? null : (
          <div aria-hidden="true" className="mb-6 flex h-20 w-20 items-center justify-center rounded-3xl bg-white text-4xl shadow-sm">
            🏪
          </div>
        )}
        <h2 className="font-display text-xl font-bold text-ink-900">
          {hasFilters ? 'No shops match your filters' : search ? `Nothing found for “${search}”` : 'No shops deliver here yet'}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-500">
          {blockers.length > 0
            ? 'Remove one of these to see shops again:'
            : hasFilters
              ? 'No single filter is the cause. Clear them all to start again.'
              : search
                ? 'Check the spelling, or try a shorter word. Shops near you get to know what people look for.'
                : 'Try another delivery address, or check back soon.'}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          {blockers.map(({ filter, count }) => (
            <button className={button} key={filter.param} onClick={() => onRemove(filter)} type="button">
              Remove “{filter.label}” ({plural(count, 'shop')})
            </button>
          ))}
          {hasFilters && blockers.length === 0 ? (
            <button className={button} onClick={onClearFilters} type="button">
              Clear all filters
            </button>
          ) : null}
          {!hasFilters && search ? (
            <button className={button} onClick={onClearSearch} type="button">
              Show all shops
            </button>
          ) : null}
          {!hasFilters && !search && coordinates ? <TellMeButton className={button} coordinates={coordinates} /> : null}
        </div>
      </div>
    </div>
  )
}

function ViewSwitch({ isMap, onChange }: { isMap: boolean; onChange: (view: 'list' | 'map') => void }) {
  return (
    <div aria-label="Show as" className="inline-flex shrink-0 rounded-full border border-ink-200 bg-white p-1" role="group">
      {(['list', 'map'] as const).map((view) => {
        const isActive = isMap === (view === 'map')

        return (
          <button
            aria-pressed={isActive}
            className={`h-9 rounded-full px-5 text-sm font-bold transition ${isActive ? 'bg-nearkart-600 text-white shadow-sm' : 'text-ink-600 hover:text-nearkart-700'}`}
            key={view}
            onClick={() => onChange(view)}
            type="button"
          >
            {view === 'list' ? 'List' : 'Map'}
          </button>
        )
      })}
    </div>
  )
}

export function ShopsPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const search = (searchParams.get('search') ?? '').trim()
  const filters = useMemo(() => readShopFilters(searchParams), [searchParams])
  const wantsMap = searchParams.get('view') === 'map'
  const { city } = useCustomerCity()
  const [vegOnly, setVegOnly] = useState(false)
  const { coordinates, isLocating, entries, shops, products } = useShopDirectory(search, vegOnly)
  const { canFavorite, shopIds: favouriteIds, isLoading: isLoadingFavourites } = useFavoriteShops()
  const [isMapUnavailable, setIsMapUnavailable] = useState(!GOOGLE_MAPS_API_KEY)
  const [isPickerOpen, setIsPickerOpen] = useState(false)
  // The search whose products are all shown; a new search starts short again.
  const [expandedSearch, setExpandedSearch] = useState<string | null>(null)

  useEffect(() => {
    if (search.length >= MIN_PRODUCT_QUERY) addRecentSearch(search)
  }, [search])

  const updateParams = useCallback(
    (changes: Record<string, string>, options?: { replace?: boolean }) =>
      setSearchParams((current) => {
        const next = new URLSearchParams(current)
        for (const [name, value] of Object.entries(changes)) {
          if (value) next.set(name, value)
          else next.delete(name)
        }
        return next
      }, options),
    [setSearchParams],
  )
  // Choosing a pin is not a page to go back to.
  const selectShop = useCallback((slug: string) => updateParams({ shop: slug }, { replace: true }), [updateParams])
  const handleMapUnavailable = useCallback(() => setIsMapUnavailable(true), [])
  const clearFilters = () => updateParams(Object.fromEntries(FILTER_PARAMS.map((param) => [param, ''])))

  const activeFilters = useMemo(() => getActiveFilters(filters, favouriteIds), [filters, favouriteIds])
  const visible = useMemo(
    () => sortShops(entries.filter(({ shop }) => matchesAll(shop, activeFilters)), filters.sort),
    [entries, activeFilters, filters.sort],
  )
  const categories = useMemo(() => {
    const counts = new Map<string, number>()
    for (const { shop } of entries) {
      if (canDeliverHere(shop)) counts.set(shop.category, (counts.get(shop.category) ?? 0) + 1)
    }
    return [...counts].map(([category, shopCount]) => ({ category, shopCount })).sort((a, b) => b.shopCount - a.shopCount)
  }, [entries])
  const blockers = activeFilters
    .map((filter) => ({
      filter,
      count: entries.filter(({ shop }) => matchesAll(shop, activeFilters.filter((other) => other !== filter))).length,
    }))
    .filter(({ count }) => count > 0)
    .sort((a, b) => b.count - a.count)

  const isMap = wantsMap && !isMapUnavailable
  // Products come from the shops' own systems and can be slower: the list doesn't wait for them,
  // unless there is nothing else to show. The map does, because the prices are on its pins.
  const isLoading =
    isLocating ||
    shops.isLoading ||
    (filters.favourites && isLoadingFavourites) ||
    (products.isLoading && (isMap || visible.length === 0))
  const deliveringTotal = entries.filter(({ shop }) => canDeliverHere(shop)).length
  const delivering = visible.filter(({ shop }) => canDeliverHere(shop))
  const farCount = visible.length - delivering.length
  const visibleIds = new Set(visible.map(({ shop }) => shop.id))
  const visibleProducts = (products.value?.items ?? []).filter((item) => visibleIds.has(item.shop.id))
  const shownProducts = expandedSearch === search ? visibleProducts : visibleProducts.slice(0, PRODUCTS_SHOWN_FIRST)
  // In the list, a shop that only sells a match is represented by its products.
  const isListed = (entry: ShopEntry) => entry.isShopMatch
  const nearCards = delivering.filter(isListed)
  const farCards = visible.filter((entry) => !canDeliverHere(entry.shop) && isListed(entry))
  const foundNothing = Boolean(search) && !vegOnly && !isLoading && !shops.error && !products.error && entries.length === 0 && products.value?.items.length === 0
  useReportSearchMiss(search, coordinates, foundNothing)
  const correctedQuery = search ? (products.value?.meta.correctedQuery ?? null) : null
  const moreAtShops = visible.flatMap(({ shop, matches }) => {
    const hidden = (products.value?.meta.perShopTotals?.[shop.id] ?? 0) - matches.length
    return matches.length > 0 && hidden > 0 ? [{ shop, hidden }] : []
  })

  const summary = [
    activeFilters.some(({ param }) => param !== 'far')
      ? `${delivering.length} of ${plural(deliveringTotal, 'shop')} match`
      : coordinates
        ? `${plural(delivering.length, 'shop')} ${delivering.length === 1 ? 'delivers' : 'deliver'} to you`
        : plural(delivering.length, 'shop'),
    visibleProducts.length > 0 ? plural(visibleProducts.length, 'product') : null,
    farCount > 0 ? `${farCount} too far to deliver` : null,
  ].filter(Boolean).join(' · ')

  const cards = (list: ShopEntry[]) => (
    <StaggerGrid className={SHOP_GRID}>
      {list.map(({ shop }) => (
        <StaggerItem className="h-full" key={shop.id}>
          <ShopCard shop={shop} />
        </StaggerItem>
      ))}
    </StaggerGrid>
  )

  const emptyState = (
    <EmptyState
      blockers={blockers}
      coordinates={coordinates}
      hasFilters={activeFilters.length > 0}
      isCompact={isMap}
      onClearFilters={clearFilters}
      onClearSearch={() => updateParams({ search: '' })}
      onRemove={({ param }) => updateParams({ [param]: '' })}
      search={search}
    />
  )

  return (
    <div className="space-y-6">
      <header className="flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900 sm:text-3xl">
            {search ? `Results for “${search}”` : 'Shops near you'}
          </h1>
          <p aria-live="polite" className="mt-1 text-sm font-medium text-ink-500">
            {isLoading ? 'Looking for shops…' : shops.error ? '' : summary}
            {search ? (
              <button className="ml-2 font-bold text-nearkart-700 underline underline-offset-4" onClick={() => updateParams({ search: '', shop: '' })} type="button">
                Clear search
              </button>
            ) : null}
          </p>
        </div>
        <Link className="btn-secondary inline-flex h-11 shrink-0 items-center px-4" to="/list">Use a list</Link>
        <ViewSwitch
          isMap={wantsMap}
          onChange={(view) => {
            if (view === 'map') setIsMapUnavailable(!GOOGLE_MAPS_API_KEY)
            updateParams({ view: view === 'map' ? 'map' : '' })
          }}
        />
      </header>

      {!coordinates && !isLocating ? (
        <button
          className="flex w-full items-center justify-between gap-3 rounded-2xl border border-nearkart-200 bg-nearkart-50 px-5 py-3 text-left text-sm font-semibold text-ink-800"
          onClick={() => setIsPickerOpen(true)}
          type="button"
        >
          Set your delivery address to see distance, delivery fee and time.
          <span className="shrink-0 font-bold text-nearkart-700">Set address</span>
        </button>
      ) : null}
      <LocationPickerModal isOpen={isPickerOpen} onClose={() => setIsPickerOpen(false)} />

      <ShopFilterBar
        activeCount={activeFilters.length}
        canFavorite={canFavorite}
        categories={categories}
        filters={filters}
        hasFarShops={entries.some(({ shop }) => !canDeliverHere(shop))}
        hasLocation={coordinates != null}
        onChange={(param, value) => updateParams({ [param]: value })}
        onClear={clearFilters}
      />

      {correctedQuery && !isLoading ? (
        <Notice>{`Nothing found for “${search}”, so these are results for “${correctedQuery}”.`}</Notice>
      ) : null}
      {wantsMap && isMapUnavailable ? <Notice>The map can’t load right now, so here is the list.</Notice> : null}
      {shops.error ? <Notice onRetry={shops.retry}>{shops.error}</Notice> : null}
      {products.error && !shops.error ? <Notice onRetry={products.retry}>{products.error}</Notice> : null}

      {shops.error && entries.length === 0 ? null : isMap ? (
        <ShopMapView
          emptyState={isLoading ? null : emptyState}
          entries={isLoading ? NO_ENTRIES : visible}
          fitKey={isLoading ? '' : `${coordinates?.latitude},${coordinates?.longitude}:${search}`}
          home={coordinates}
          isLoading={isLoading}
          onSelect={selectShop}
          onUnavailable={handleMapUnavailable}
          selectedSlug={searchParams.get('shop') ?? ''}
        />
      ) : isLoading ? (
        <div className={SHOP_GRID}>
          {Array.from({ length: 6 }, (_, index) => (
            <div className="h-64 animate-pulse rounded-3xl bg-ink-50" key={index} />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <>
          {emptyState}
          {search ? <TrendingRail city={city} title="Popular right now" /> : null}
        </>
      ) : (
        <div className="space-y-10">
          {!search && categories.length > 1 ? (
            <CategoryChips
              activeCategory={filters.category}
              items={categories}
              onSelect={(value) => updateParams({ category: value === filters.category ? '' : value })}
            />
          ) : null}

          {nearCards.length > 0 ? (
            <section className="space-y-4">
              {search ? <h2 className="font-display text-xl font-bold text-ink-900">Shops</h2> : null}
              {cards(nearCards)}
            </section>
          ) : null}

          {search.length >= MIN_PRODUCT_QUERY ? (
            <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm font-bold text-ink-700 select-none">
              <input checked={vegOnly} className="h-4 w-4 rounded border-ink-200 text-nearkart-600 focus:ring-nearkart-500" onChange={(event) => setVegOnly(event.target.checked)} type="checkbox" />
              Veg only
            </label>
          ) : null}
          {products.isLoading ? (
            <div aria-label="Looking for products" className="grid grid-cols-2 gap-3 sm:gap-6 lg:grid-cols-4">
              {Array.from({ length: 4 }, (_, index) => (
                <div className="h-72 animate-pulse rounded-[1.75rem] bg-ink-50" key={index} />
              ))}
            </div>
          ) : null}

          {shownProducts.length > 0 ? (
            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-ink-900">Products</h2>
              <StaggerGrid className="grid grid-cols-2 gap-3 sm:gap-6 lg:grid-cols-4">
                {shownProducts.map((item) => (
                  <StaggerItem key={`${item.id}:${item.variantId}`}>
                    <CrossShopProductCard product={item} />
                  </StaggerItem>
                ))}
              </StaggerGrid>
              {visibleProducts.length > shownProducts.length ? (
                <button className="btn-secondary h-11 px-6" onClick={() => setExpandedSearch(search)} type="button">
                  Show all {visibleProducts.length} products
                </button>
              ) : null}
              {moreAtShops.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {moreAtShops.map(({ shop, hidden }) => (
                    <Link
                      className="rounded-full bg-nearkart-50 px-4 py-2 text-sm font-semibold text-nearkart-700 transition hover:bg-nearkart-100"
                      key={shop.id}
                      to={`/shops/${shop.slug}?search=${encodeURIComponent(correctedQuery ?? search)}&inStock=1`}
                    >
                      +{hidden} more at {shop.name} →
                    </Link>
                  ))}
                </div>
              ) : null}
            </section>
          ) : null}

          {farCards.length > 0 ? (
            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-ink-900">Too far to deliver</h2>
              {cards(farCards)}
            </section>
          ) : null}

          {shops.value?.hasMore ? (
            <p className="text-center text-sm text-ink-500">
              Showing the {shops.value.shops.length} nearest shops. Search to find others.
            </p>
          ) : null}
        </div>
      )}
    </div>
  )
}
