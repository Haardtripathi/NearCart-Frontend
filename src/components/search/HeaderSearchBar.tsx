import { useEffect, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent } from 'react'
import { Link, useLocation, useNavigate, type To } from 'react-router-dom'

import { getShops, getTrendingProducts, searchCatalog } from '@/api/shops'
import { ShopDeliveryLine } from '@/components/shop/ShopFacts'
import { ShopImage } from '@/components/shop/ShopImage'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { useDeliveryCoordinates } from '@/hooks/useDeliveryCoordinates'
import type { PublicSearchResultItem, PublicShopSummary } from '@/types/api'
import { formatCurrency } from '@/utils/formatCurrency'
import { addRecentSearch, clearRecentSearches, getRecentSearches } from '@/utils/recentSearches'

const MIN_QUERY_LENGTH = 2

interface Suggestions {
  // The place and text they were loaded for.
  key: string
  shops: PublicShopSummary[]
  products: PublicSearchResultItem[]
}

/**
 * The one search box, in the header of every page: it finds shops and products together. While
 * typing it suggests a few of each; Enter shows them all on the shops page, as a list or a map.
 * Before 2 characters it shows recent searches and popular products.
 */
export function HeaderSearchBar() {
  const navigate = useNavigate()
  const location = useLocation()
  const containerRef = useRef<HTMLDivElement>(null)
  // On the shops page the box shows the search in the URL, also after back or "Clear search".
  const isOnShopsPage = location.pathname === '/shops'
  const pageSearch = isOnShopsPage ? (new URLSearchParams(location.search).get('search') ?? '') : ''
  const [query, setQuery] = useState(pageSearch)
  const [shownPageSearch, setShownPageSearch] = useState(pageSearch)
  if (pageSearch !== shownPageSearch) {
    setShownPageSearch(pageSearch)
    setQuery(pageSearch)
  }
  const [isOpen, setIsOpen] = useState(false)
  // Latches on the first open. This bar is in the layout of every page (login, cart, checkout...),
  // so it must not ask for the device location — and trigger the browser prompt — until the
  // customer actually starts searching.
  const [hasOpened, setHasOpened] = useState(false)
  const [suggestions, setSuggestions] = useState<Suggestions>({ key: '', shops: [], products: [] })
  const [trendingResults, setTrendingResults] = useState<PublicSearchResultItem[]>([])
  // Which delivery location the trending list was loaded for — a changed location reloads it.
  const [loadedTrendingKey, setLoadedTrendingKey] = useState<string | null>(null)
  // New feature: "recent searches" quick-recall — read once on open (not reactively) since it
  // only changes as a result of this component's own submit/clear actions, both of which already
  // re-read it explicitly right after.
  const [recentSearches, setRecentSearches] = useState<string[]>([])

  const debouncedQuery = useDebouncedValue(query.trim(), 300)
  const isSearchActive = debouncedQuery.length >= MIN_QUERY_LENGTH
  // Suggestions only from shops that deliver to the customer's location (same rule as the shop
  // list); without it the dropdown offered products from shops that can't deliver here.
  const { coordinates, isLocating } = useDeliveryCoordinates({ enableDeviceLocation: hasOpened })
  const latitude = coordinates?.latitude
  const longitude = coordinates?.longitude
  const coordinatesKey = latitude != null && longitude != null ? `${latitude},${longitude}` : ''

  const suggestionsKey = `${coordinatesKey}:${debouncedQuery}`
  const hasSuggestions = suggestions.key === suggestionsKey

  useEffect(() => {
    // Wait for the location to settle so a GPS-only customer gets one scoped request, not an
    // unscoped one followed by a scoped one seconds later.
    if (!isOpen || !isSearchActive || isLocating || hasSuggestions) {
      return
    }

    let isMounted = true
    const place = { lat: latitude, lng: longitude }

    // One failing leaves the other's suggestions; the shops page reports errors properly.
    void Promise.all([
      getShops({ search: debouncedQuery, limit: 3, ...place }).then(({ items }) => items, () => []),
      searchCatalog(debouncedQuery, { limit: 6, ...place }).then(({ items }) => items, () => []),
    ]).then(([shops, products]) => {
      if (isMounted) setSuggestions({ key: suggestionsKey, shops, products })
    })

    return () => {
      isMounted = false
    }
  }, [isOpen, isSearchActive, isLocating, hasSuggestions, suggestionsKey, debouncedQuery, latitude, longitude])

  useEffect(() => {
    if (!isOpen || isSearchActive || isLocating || loadedTrendingKey === coordinatesKey) {
      return
    }

    let isMounted = true

    async function loadTrending() {
      try {
        const response = await getTrendingProducts({ limit: 6, lat: latitude, lng: longitude })

        if (isMounted) {
          setTrendingResults(response.items)
        }
      } catch {
        if (isMounted) {
          setTrendingResults([])
        }
      } finally {
        if (isMounted) {
          setLoadedTrendingKey(coordinatesKey)
        }
      }
    }

    void loadTrending()

    return () => {
      isMounted = false
    }
  }, [isOpen, isSearchActive, isLocating, loadedTrendingKey, coordinatesKey, latitude, longitude])

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }

    document.addEventListener('mousedown', handleOutsideClick)

    return () => {
      document.removeEventListener('mousedown', handleOutsideClick)
    }
  }, [])

  // New feature: refresh the recent-searches list every time the dropdown opens (cheap localStorage
  // read) rather than only once on mount, so a search made from elsewhere (e.g. the home page)
  // shows up here the next time this dropdown is reopened.
  useEffect(() => {
    if (isOpen) {
      setRecentSearches(getRecentSearches())
    }
  }, [isOpen])

  /** On the shops page the filters and the list/map choice stay as they are. */
  function getResultsLink(term: string): To {
    const params = new URLSearchParams(isOnShopsPage ? location.search : '')
    params.delete('shop')
    if (term) params.set('search', term)
    else params.delete('search')

    return { pathname: '/shops', search: params.toString() }
  }

  function showResults(term: string) {
    addRecentSearch(term)
    setQuery(term)
    setIsOpen(false)
    navigate(getResultsLink(term))
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmed = query.trim()

    if (trimmed.length < MIN_QUERY_LENGTH) {
      return
    }

    // Puts the phone's keyboard away, so the results are visible.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    showResults(trimmed)
  }

  function handleChange(value: string) {
    setQuery(value)
    setIsOpen(true)
    setHasOpened(true)
    if (!value && pageSearch) navigate(getResultsLink(''))
  }

  function handleClearRecentSearches(event: ReactMouseEvent) {
    event.preventDefault()
    event.stopPropagation()
    clearRecentSearches()
    setRecentSearches([])
  }

  function handleResultClick() {
    setIsOpen(false)
  }

  const products = isSearchActive ? suggestions.products : trendingResults
  const showLoading = isSearchActive && !hasSuggestions
  const isNothingFound = isSearchActive && !showLoading && products.length + suggestions.shops.length === 0
  const sectionLabelClass = 'px-2 pb-2 text-[10px] font-bold uppercase tracking-[0.2em] text-nearkart-600'

  return (
    <div className="relative w-full max-w-md" ref={containerRef}>
      <form onSubmit={handleSubmit}>
        <div className="flex items-center gap-2 rounded-full border border-ink-100 bg-ink-50/60 px-4 py-2 transition focus-within:border-nearkart-300 focus-within:bg-white focus-within:ring-4 focus-within:ring-nearkart-100">
          <span aria-hidden="true" className="text-base text-ink-400">
            🔍
          </span>
          <input
            className="w-full border-none bg-transparent text-sm font-medium text-ink-900 outline-none placeholder:text-ink-400"
            aria-label="Search shops and products"
            onChange={(event) => handleChange(event.target.value)}
            onFocus={() => {
              setIsOpen(true)
              setHasOpened(true)
            }}
            placeholder="Search shops and products"
            type="search"
            value={query}
          />
        </div>
      </form>

      {isOpen ? (
        <div className="absolute left-0 right-0 top-[calc(100%+0.5rem)] z-30 max-h-[28rem] overflow-y-auto rounded-3xl border border-ink-100 bg-white p-3 shadow-glass-strong">
          {/* New feature: recent searches — only makes sense before the customer has typed enough
              to trigger a live search (isSearchActive), otherwise it'd just clutter the results
              they're already looking at. */}
          {!isSearchActive && recentSearches.length > 0 ? (
            <div className="mb-2 border-b border-ink-50 pb-2">
              <div className="flex items-center justify-between px-2 pb-1.5">
                <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-ink-400">
                  Recent searches
                </p>
                <button
                  className="text-[10px] font-bold text-ink-400 underline-offset-2 hover:text-nearkart-600 hover:underline"
                  onClick={handleClearRecentSearches}
                  type="button"
                >
                  Clear
                </button>
              </div>
              <div className="flex flex-wrap gap-2 px-2">
                {recentSearches.map((term) => (
                  <button
                    className="rounded-full bg-ink-50 px-3 py-1.5 text-xs font-semibold text-ink-700 transition hover:bg-nearkart-50 hover:text-nearkart-700"
                    key={term}
                    onClick={() => showResults(term)}
                    type="button"
                  >
                    {term}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {showLoading ? (
            <div className="space-y-2 p-2">
              {Array.from({ length: 3 }, (_, index) => (
                <div key={`search-skeleton-${index}`} className="h-14 animate-pulse rounded-2xl bg-ink-50" />
              ))}
            </div>
          ) : isNothingFound ? (
            <p className="px-2 py-4 text-sm text-ink-500">No shops or products found near you.</p>
          ) : null}

          {isSearchActive && !showLoading && suggestions.shops.length > 0 ? (
            <div className="mb-3">
              <p className={sectionLabelClass}>Shops</p>
              <ul className="space-y-1">
                {suggestions.shops.map((shop) => (
                  <li key={shop.id}>
                    <Link
                      className="flex items-center gap-3 rounded-2xl p-2 transition hover:bg-ink-50"
                      onClick={handleResultClick}
                      to={`/shops/${shop.slug}`}
                    >
                      <ShopImage
                        category={shop.category}
                        className="h-12 w-12 shrink-0 rounded-xl"
                        iconClassName="text-xl"
                        logoImageUrl={shop.logoImageUrl}
                        name={shop.name}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-ink-900">{shop.name}</p>
                        <ShopDeliveryLine shop={shop} />
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {!showLoading && products.length > 0 ? (
            <>
              <p className={sectionLabelClass}>{isSearchActive ? 'Products' : 'Popular right now'}</p>
              <ul className="space-y-1">
                {products.map((item) => (
                  <li key={`${item.id}:${item.variantId}`}>
                    <Link
                      className="flex items-center gap-3 rounded-2xl p-2 transition hover:bg-ink-50"
                      onClick={handleResultClick}
                      to={`/shops/${item.shop.slug}`}
                    >
                      <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-nearkart-50">
                        {item.image ? (
                          <img alt={item.name} className="h-full w-full object-cover" src={item.image} />
                        ) : null}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-ink-900">{item.name}</p>
                        <p className="truncate text-xs text-ink-400">{item.shop.name}</p>
                      </div>
                      <span className="shrink-0 text-sm font-semibold text-ink-900">
                        {formatCurrency(item.price)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          ) : null}

          {isSearchActive && !isNothingFound ? (
            <Link
              className="mt-2 block rounded-2xl px-2 py-2 text-center text-xs font-bold text-nearkart-600 hover:bg-nearkart-50"
              onClick={() => {
                addRecentSearch(debouncedQuery)
                setQuery(debouncedQuery)
                setIsOpen(false)
              }}
              to={getResultsLink(debouncedQuery)}
            >
              See all results for “{debouncedQuery}”
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
