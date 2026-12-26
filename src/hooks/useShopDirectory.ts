import { useCallback, useEffect, useMemo, useState } from 'react'

import { getShops, searchCatalog, type ShopGeoQuery } from '@/api/shops'
import { useCustomerCity } from '@/hooks/useCustomerCity'
import { useDeliveryCoordinates } from '@/hooks/useDeliveryCoordinates'
import type { PublicSearchResponse, PublicSearchResultItem, PublicShopSummary } from '@/types/api'
import { getApiErrorMessage } from '@/utils/api'

export const MIN_PRODUCT_QUERY = 2
const PAGE_SIZE = 100
// 300 shops around one address is far more than anyone browses; it only bounds the requests.
const MAX_PAGES = 3
const PRODUCT_LIMIT = 60
const CACHE_MS = 60_000
const MAX_CACHED = 20

/** A shop, and the products of it that match the search text (best match first). */
export interface ShopEntry {
  shop: PublicShopSummary
  matches: PublicSearchResultItem[]
  // Its own name, category or area matched, not only something it sells.
  isShopMatch: boolean
}

interface Loadable<T> {
  key: string
  value: T | null
  error: string | null
}

interface ShopList {
  shops: PublicShopSummary[]
  // Shops beyond the last page we load.
  hasMore: boolean
}

// Coming back from a shop's page shows the same list at once, without spending two more of the
// 120 requests an address gets per 15 minutes.
const cache = new Map<string, { at: number; value: unknown }>()

function readCache<T>(key: string): T | null {
  const hit = cache.get(key)
  return hit && Date.now() - hit.at < CACHE_MS ? (hit.value as T) : null
}

function writeCache(key: string, value: unknown) {
  cache.delete(key)
  cache.set(key, { at: Date.now(), value })
  if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!)
}

// Answers still on their way, so asking twice for the same thing sends one request.
const pending = new Map<string, Promise<unknown>>()

function loadOnce<T>(key: string, load: () => Promise<T>): Promise<T> {
  const running = pending.get(key) as Promise<T> | undefined
  if (running) return running

  const request = load()
    .then((value) => {
      writeCache(key, value)
      return value
    })
    .finally(() => pending.delete(key))
  pending.set(key, request)

  return request
}

async function loadAllShops(query: ShopGeoQuery): Promise<ShopList> {
  const shops: PublicShopSummary[] = []

  for (let page = 1; ; page += 1) {
    const response = await getShops({ ...query, page, limit: PAGE_SIZE })
    const known = new Set(shops.map((shop) => shop.id))
    shops.push(...response.items.filter((shop) => !known.has(shop.id)))
    const hasMore = response.meta.hasMore ?? false
    if (!hasMore || page === MAX_PAGES) return { shops, hasMore }
  }
}

/** Loads `key` once (null = nothing to load) and ignores answers to an older key. */
function useLoaded<T>(key: string | null, load: () => Promise<T>, errorMessage: string) {
  const [state, setState] = useState<Loadable<T>>({ key: '', value: null, error: null })
  const [attempt, setAttempt] = useState(0)
  const cached = key ? readCache<T>(key) : null

  useEffect(() => {
    if (!key) return
    let isCurrent = true
    // Also kept in state on a cache hit, so the list stays when the cached copy runs out.
    Promise.resolve(readCache<T>(key) ?? loadOnce(key, load))
      .then((value) => {
        if (isCurrent) setState({ key, value, error: null })
      })
      .catch((error) => {
        if (isCurrent) setState({ key, value: null, error: getApiErrorMessage(error, errorMessage) })
      })

    return () => {
      isCurrent = false
    }
    // `key` holds everything `load` depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt])

  const current = state.key === key ? state : null
  const value = current?.value ?? cached
  const retry = useCallback(() => {
    setState({ key: '', value: null, error: null })
    setAttempt((count) => count + 1)
  }, [])

  return {
    value,
    error: value ? null : (current?.error ?? null),
    isLoading: key != null && value == null && !current?.error,
    retry,
  }
}

/**
 * Everything the shops page shows, for both the list and the map: the shops around the delivery
 * address and, with a search text, the products those shops sell. One shop request and one
 * product request per address and text; filters, sorting and moving the map never load anything.
 */
export function useShopDirectory(search: string, vegOnly = false) {
  const { city } = useCustomerCity()
  const { coordinates, isLocating } = useDeliveryCoordinates()
  const latitude = coordinates?.latitude
  const longitude = coordinates?.longitude
  const place = coordinates
    ? // The city's spelling differs between shops and addresses; the distance already decides.
      { lat: latitude, lng: longitude }
    : { city }
  const placeKey = JSON.stringify([latitude, longitude, coordinates ? null : city])

  const shops = useLoaded<ShopList>(
    isLocating ? null : `shops:${placeKey}:${search}`,
    () => loadAllShops({ ...place, search: search || undefined, ...(coordinates ? { includeNearby: 1 } : {}) }),
    'Unable to load shops. Check your connection and try again.',
  )
  const products = useLoaded<PublicSearchResponse>(
    isLocating || search.length < MIN_PRODUCT_QUERY ? null : `products:${placeKey}:${search.toLowerCase()}:${vegOnly}`,
    () => searchCatalog(search, { ...place, limit: PRODUCT_LIMIT, vegOnly: vegOnly || undefined }),
    'Unable to search products right now.',
  )

  const entries = useMemo(() => {
    const byShop = new Map<string, ShopEntry>()

    for (const shop of shops.value?.shops ?? []) byShop.set(shop.id, { shop, matches: [], isShopMatch: true })
    for (const item of products.value?.items ?? []) {
      const entry = byShop.get(item.shop.id) ?? { shop: item.shop, matches: [], isShopMatch: false }
      entry.matches.push(item)
      byShop.set(item.shop.id, entry)
    }

    return [...byShop.values()]
  }, [shops.value, products.value])

  return { coordinates, isLocating, entries, shops, products }
}
