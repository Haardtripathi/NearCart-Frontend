import type { PublicShopSummary } from '@/types/api'
import { isShopTakingOrders } from '@/utils/shopAvailability'

/**
 * Filters and sorting of the shops page. They all live in the URL, so back, refresh and a shared
 * link work, and they run in the browser over one loaded list, so changing one is instant.
 */

export type ShopSort = 'nearest' | 'fastest' | 'rating' | 'fee'

export interface ShopFilters {
  open: boolean
  category: string
  rating: number | null
  distance: number | null
  time: number | null
  fee: number | null
  minOrder: number | null
  favourites: boolean
  hideFar: boolean
  sort: ShopSort
}

export const FILTER_CHOICES = {
  rating: [4],
  distance: [1, 2, 3, 5],
  time: [30, 45, 60],
  fee: [30, 50],
  min: [0, 100, 200],
}

export const SORT_LABELS: Record<ShopSort, string> = {
  nearest: 'Nearest',
  fastest: 'Fastest',
  rating: 'Best rated',
  fee: 'Lowest fee',
}

/** URL names of everything "Clear all" removes. Sort, view and the search text stay. */
export const FILTER_PARAMS = ['open', 'category', 'rating', 'distance', 'time', 'fee', 'min', 'fav', 'far'] as const
export type FilterParam = (typeof FILTER_PARAMS)[number]

export const CHOICE_LABELS = {
  distance: (value: number) => `Within ${value} km`,
  time: (value: number) => `Under ${value} min`,
  fee: (value: number) => `Fee up to ₹${value}`,
  min: (value: number) => (value === 0 ? 'No minimum order' : `Min. order up to ₹${value}`),
}

export function readShopFilters(params: URLSearchParams): ShopFilters {
  // Only the offered values: a hand-edited link can't produce a filter the screen can't show.
  const choice = (name: keyof typeof FILTER_CHOICES) => {
    const raw = params.get(name)
    return raw != null && FILTER_CHOICES[name].some((value) => String(value) === raw) ? Number(raw) : null
  }
  const sort = params.get('sort')

  return {
    open: params.get('open') === '1',
    category: params.get('category') ?? '',
    rating: choice('rating'),
    distance: choice('distance'),
    time: choice('time'),
    fee: choice('fee'),
    minOrder: choice('min'),
    favourites: params.get('fav') === '1',
    hideFar: params.get('far') === '0',
    sort: sort != null && sort in SORT_LABELS ? (sort as ShopSort) : 'nearest',
  }
}

export function canDeliverHere(shop: PublicShopSummary): boolean {
  return shop.deliversToYou ?? shop.deliveryEnabled
}

/** The delivery time worth showing: none for a closed shop or one that can't deliver here. */
export function getShownEta(shop: PublicShopSummary) {
  return canDeliverHere(shop) && isShopTakingOrders(shop) ? (shop.etaRange ?? null) : null
}

/** The delivery fee depends on the distance: without an address there is none to show. */
export function getShownFee(shop: PublicShopSummary): number | null {
  return canDeliverHere(shop) && shop.distanceKm != null ? shop.deliveryFee : null
}

export interface ActiveFilter {
  param: FilterParam
  label: string
  test: (shop: PublicShopSummary) => boolean
}

export function getActiveFilters(filters: ShopFilters, favouriteIds: string[]): ActiveFilter[] {
  const { rating, distance, time, fee, minOrder, category } = filters
  const active: Array<ActiveFilter | false> = [
    filters.open && { param: 'open', label: 'Open now', test: isShopTakingOrders },
    category !== '' && { param: 'category', label: category, test: (shop) => shop.category === category },
    rating != null && {
      param: 'rating',
      label: `Rated ${rating}+`,
      test: (shop) => (shop.averageRating ?? 0) >= rating,
    },
    distance != null && {
      param: 'distance',
      label: CHOICE_LABELS.distance(distance),
      test: (shop) => shop.distanceKm != null && shop.distanceKm <= distance,
    },
    time != null && {
      param: 'time',
      label: CHOICE_LABELS.time(time),
      test: (shop) => (getShownEta(shop)?.maxMinutes ?? Infinity) <= time,
    },
    fee != null && {
      param: 'fee',
      label: CHOICE_LABELS.fee(fee),
      test: (shop) => (getShownFee(shop) ?? Infinity) <= fee,
    },
    minOrder != null && {
      param: 'min',
      label: CHOICE_LABELS.min(minOrder),
      test: (shop) => shop.minimumOrderAmount <= minOrder,
    },
    filters.favourites && {
      param: 'fav',
      label: 'Favourites',
      test: (shop) => favouriteIds.includes(shop.id),
    },
    filters.hideFar && { param: 'far', label: 'Hide shops too far away', test: canDeliverHere },
  ]

  return active.filter((filter) => filter !== false)
}

export function matchesAll(shop: PublicShopSummary, filters: ActiveFilter[]): boolean {
  return filters.every((filter) => filter.test(shop))
}

/** Shops that deliver always come first; unknown values go last; ties go to the nearer shop. */
export function sortShops<T extends { shop: PublicShopSummary }>(entries: T[], sort: ShopSort): T[] {
  const rank = ({ shop }: T): number => {
    if (sort === 'fastest') {
      const eta = getShownEta(shop)
      return eta ? eta.minMinutes + eta.maxMinutes : Infinity
    }
    if (sort === 'rating') return -(shop.averageRating ?? 0)
    if (sort === 'fee') return getShownFee(shop) ?? Infinity
    return 0
  }
  const compare = (a: number, b: number) => (a === b ? 0 : a < b ? -1 : 1)

  return [...entries].sort(
    (a, b) =>
      Number(canDeliverHere(b.shop)) - Number(canDeliverHere(a.shop)) ||
      compare(rank(a), rank(b)) ||
      compare(a.shop.distanceKm ?? Infinity, b.shop.distanceKm ?? Infinity),
  )
}
