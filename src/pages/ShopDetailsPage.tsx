import { AddPhotoItem } from '@/components/photo/AddPhotoItem'
import { useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'

import { getShopCatalog } from '@/api/shops'
import { PageHeader } from '@/components/PageHeader'
import { StarRating } from '@/components/StarRating'
import { StatusPill } from '@/components/StatusPill'
import { FavoriteButton } from '@/components/shop/FavoriteButton'
import { ProductCard } from '@/components/shop/ProductCard'
import { ShopImage } from '@/components/shop/ShopImage'
import { ShopReviewsSection } from '@/components/shop/ShopReviewsSection'
import { LoadMoreButton } from '@/components/shared/LoadMoreButton'
import { StaggerGrid, StaggerItem } from '@/components/shared/StaggerGrid'
import { useDeliveryCoordinates } from '@/hooks/useDeliveryCoordinates'
import { getShopCartSubtotal, useCartStore, useShopCart, useShopCarts } from '@/store/cartStore'
import type { PublicCatalogProduct, PublicCatalogVariant, PublicShopDetail } from '@/types/api'
import type { CartItem } from '@/types/cart'
import { formatEtaRange, getEtaTone, getNoDeliveryLabel } from '@/utils/deliveryEta'
import { fromText } from '@/utils/deliveryWindow'
import { formatCurrency } from '@/utils/formatCurrency'
import { packSizeLabel } from '@/utils/packSize'
import { appendUniqueBy } from '@/utils/pagedList'
import { canOrderFrom, getShopOpenLabel, getShopOpenMessage } from '@/utils/shopAvailability'
import { canDeliverHere, getShownEta, getShownFee } from '@/utils/shopFilters'

type CatalogSort =
  | 'featured'
  | 'name-asc'
  | 'price-asc'
  | 'price-desc'
  | 'newest'

interface CatalogFiltersState {
  search: string
  category: string
  brand: string
  inStockOnly: boolean
  vegOnly: boolean
  sort: CatalogSort
}

const initialFilters: CatalogFiltersState = {
  search: '',
  category: '',
  brand: '',
  inStockOnly: false,
  vegOnly: false,
  sort: 'featured',
}

// The catalog is paged by the inventory bridge; this page used to fetch page 1 (24 products) and
// never offer the rest.
const CATALOG_PAGE_SIZE = 24

function getProductKey(product: PublicCatalogProduct) {
  return `${product.id}:${product.variantId}`
}

function createCartItem(
  shop: PublicShopDetail,
  product: PublicCatalogProduct,
  variant?: PublicCatalogVariant,
): CartItem {
  const variantId = variant?.id ?? product.variantId

  return {
    cartItemId: `${product.id}:${variantId}`,
    productId: product.id,
    variantId,
    shopId: shop.id,
    shopName: shop.name,
    name: variant && !variant.isDefault ? `${product.name} (${variant.name})` : product.name,
    description: product.description,
    brand: product.brand?.name ?? null,
    category: product.category?.name ?? null,
    unitLabel: packSizeLabel(product, variant),
    image: variant?.imageUrl ?? product.image,
    price: variant?.price ?? product.price,
    mrp: variant?.mrp ?? product.mrp,
    stockQty: variant?.stock.availableQty ?? product.availableQty,
    stockStatus: variant?.stock.stockStatus ?? product.stockStatus,
    quantity: 1,
  }
}

const EMPTY_CART_ITEMS: CartItem[] = []

export function ShopDetailsPage() {
  const { shopId = '' } = useParams()
  // `?search=` prefills the in-shop search and `?inStock=1` the in-stock toggle — cross-shop
  // search links here with both ("+N more at <shop>") when a shop matched more products than the
  // search page could show, and its counts are in-stock matches.
  const [searchParams] = useSearchParams()
  const urlSearch = searchParams.get('search') ?? ''
  const urlInStockOnly = searchParams.get('inStock') === '1'
  // Same delivery point the shop list uses, so the "Delivery fare" here is the distance-based fee
  // checkout charges rather than the shop's flat default (the list said ₹23, this page said ₹20).
  const { coordinates } = useDeliveryCoordinates()
  const latitude = coordinates?.latitude
  const longitude = coordinates?.longitude
  const [shop, setShop] = useState<PublicShopDetail | null>(null)
  const [products, setProducts] = useState<PublicCatalogProduct[]>([])
  const [categories, setCategories] = useState<
    Array<{ id: string; slug: string; name: string }>
  >([])
  const [filters, setFilters] = useState<CatalogFiltersState>(() => ({
    ...initialFilters,
    search: urlSearch,
    inStockOnly: urlInStockOnly,
  }))
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [catalogPage, setCatalogPage] = useState(1)
  const [catalogTotalPages, setCatalogTotalPages] = useState(1)
  const [catalogTotalItems, setCatalogTotalItems] = useState<number | null>(null)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null)
  // Bumped on every fresh (page-1) load, so a "Load more" still in flight from the previous
  // filters/shop can't append its products to the new list.
  const catalogGenerationRef = useRef(0)
  // Multi-shop basket: this page works on THIS shop's section; other shops' sections stay as they
  // are and are ordered together at checkout (see store/cartStore.ts).
  const shopCart = useShopCart(shop?.id)
  const items = shopCart?.items ?? EMPTY_CART_ITEMS
  const otherShopCarts = useShopCarts().filter((cart) => cart.shopId !== shop?.id)
  const addItem = useCartStore((state) => state.addItem)
  const increaseQty = (cartItemId: string) => shop && useCartStore.getState().increaseQty(shop.id, cartItemId)
  const decreaseQty = (cartItemId: string) => shop && useCartStore.getState().decreaseQty(shop.id, cartItemId)
  const updateQty = (cartItemId: string, quantity: number) =>
    shop && useCartStore.getState().updateQty(shop.id, cartItemId, quantity)

  // Bug found in full sweep: ShopDetailsPage stays mounted (React Router reuses the component,
  // only `:shopId` changes) when a customer navigates from one shop straight to another WITHOUT
  // an intervening route change — the most common real path being `HeaderSearchBar.tsx`'s global
  // search dropdown, which links `to={`/shops/${item.shop.slug}`}` and is rendered in the
  // persistent layout, reachable from any page including this one. Without this reset, the
  // previous shop's `filters` (search text, category slug, sort) carried straight over into the
  // new shop's catalog fetch below — a category slug scoped to Shop A almost never matches
  // anything in Shop B's own category list, so the customer could land on a brand-new shop and
  // silently see "No products found" even though the shop has products, with no visible reason
  // why (the `<select>`'s `value` wouldn't match any of the new shop's `<option>`s either). This
  // also cleared the stale `shop`/`products`/`categories` so the page shows its normal loading
  // skeleton for the new shop instead of flashing the previous shop's name/photo/products for a
  // moment before the new fetch resolves.
  useEffect(() => {
    // Keep the current object when nothing changes (e.g. on first mount), so this doesn't fire a
    // second, identical catalog fetch.
    setFilters((currentFilters) =>
      currentFilters.search === urlSearch &&
      currentFilters.category === initialFilters.category &&
      currentFilters.brand === initialFilters.brand &&
      currentFilters.inStockOnly === urlInStockOnly &&
      currentFilters.sort === initialFilters.sort
        ? currentFilters
        : { ...initialFilters, search: urlSearch, inStockOnly: urlInStockOnly },
    )
    setShop(null)
    setProducts([])
    setCategories([])
  }, [shopId, urlSearch, urlInStockOnly])

  useEffect(() => {
    let isMounted = true
    catalogGenerationRef.current += 1

    async function loadCatalog() {
      setIsLoading(true)
      setIsLoadingMore(false)
      setLoadMoreError(null)

      try {
        const response = await getShopCatalog(shopId, {
          search: filters.search || undefined,
          category: filters.category || undefined,
          inStockOnly: filters.inStockOnly || undefined,
          vegOnly: filters.vegOnly || undefined,
          sort: filters.sort,
          page: 1,
          limit: CATALOG_PAGE_SIZE,
          lat: latitude,
          lng: longitude,
        })

        if (!isMounted) {
          return
        }

        setShop(response.item)
        setProducts(response.items)
        setCatalogPage(1)
        setCatalogTotalPages(response.pagination?.totalPages ?? 1)
        setCatalogTotalItems(response.pagination?.totalItems ?? null)
        setCategories(response.filters.categories)
        setErrorMessage(null)
      } catch {
        if (!isMounted) {
          return
        }

        setErrorMessage('Unable to load this shop right now.')
      } finally {
        if (isMounted) {
          setIsLoading(false)
        }
      }
    }

    void loadCatalog()

    return () => {
      isMounted = false
    }
  }, [filters, shopId, latitude, longitude])

  async function handleLoadMoreProducts() {
    const generation = catalogGenerationRef.current
    const nextPage = catalogPage + 1
    setIsLoadingMore(true)
    setLoadMoreError(null)

    try {
      const response = await getShopCatalog(shopId, {
        search: filters.search || undefined,
        category: filters.category || undefined,
        inStockOnly: filters.inStockOnly || undefined,
          vegOnly: filters.vegOnly || undefined,
        sort: filters.sort,
        page: nextPage,
        limit: CATALOG_PAGE_SIZE,
        lat: latitude,
        lng: longitude,
      })

      if (generation !== catalogGenerationRef.current) {
        return
      }

      setProducts((currentProducts) =>
        appendUniqueBy(currentProducts, response.items, getProductKey),
      )
      setCatalogPage(nextPage)
      setCatalogTotalPages(response.pagination?.totalPages ?? nextPage)
      setCatalogTotalItems(response.pagination?.totalItems ?? null)
    } catch {
      if (generation === catalogGenerationRef.current) {
        setLoadMoreError('Unable to load more products right now.')
      }
    } finally {
      if (generation === catalogGenerationRef.current) {
        setIsLoadingMore(false)
      }
    }
  }

  function updateFilter<Key extends keyof CatalogFiltersState>(
    key: Key,
    value: CatalogFiltersState[Key],
  ) {
    setFilters((currentState) => ({
      ...currentState,
      [key]: value,
    }))
  }

  // No "clear your cart?" prompt any more: another shop's product opens its own basket section.
  function addCartItem(cartItem: CartItem) {
    addItem(cartItem)
  }

  function handleAddToCart(product: PublicCatalogProduct) {
    if (!shop || !canOrder) {
      return
    }

    addCartItem(createCartItem(shop, product))
  }

  function handleAddVariant(product: PublicCatalogProduct, variant: PublicCatalogVariant) {
    if (!shop || !canOrder) {
      return
    }

    addCartItem(createCartItem(shop, product, variant))
  }

  const cartCount = items.reduce((total, item) => total + item.quantity, 0)
  const cartSubtotal = getShopCartSubtotal(shopCart)
  // A shop opened from the grey "Too far to deliver" pins can be browsed, not ordered from.
  const canDeliver = shop ? canDeliverHere(shop) : true
  const canOrder = shop ? canDeliver && canOrderFrom(shop) : true
  const blockedLabel = shop ? (canDeliver ? getShopOpenLabel(shop) : getNoDeliveryLabel(shop)) : undefined
  const todayStatusMessage = shop && canDeliver ? getShopOpenMessage(shop) : null
  const eta = shop ? getShownEta(shop) : null
  const fee = shop ? getShownFee(shop) : null

  return (
    <div className="space-y-12">
      {shop ? (
        // UI polish fix: this hero used to render the shop photo `blur-sm scale-110`'d with the
        // icon fallback set `opacity-0` — a deliberately-blurred banner that nothing was ever
        // overlaid on top of (the shop name/title render separately, below, in `PageHeader`), so
        // it just read as an out-of-focus smear of color with no legible content and, for the
        // common case of a shop with no photo yet, a completely blank gradient (the invisible
        // icon). Now shows the real photo crisp (or the same on-brand gradient+icon fallback
        // `ShopCard.tsx` already uses elsewhere) with just a bottom gradient fade for depth.
        <div className="relative -mx-6 h-48 overflow-hidden rounded-b-[2.5rem] sm:-mx-8 lg:-mx-10 lg:h-64">
          <ShopImage
            category={shop.category}
            className="h-full w-full"
            iconClassName="text-6xl text-white/90"
            logoImageUrl={shop.logoImageUrl}
            name={shop.name}
          />
          <div className="absolute inset-0 bg-gradient-to-t from-ink-900/60 via-transparent to-transparent" />
        </div>
      ) : null}

      <PageHeader
        eyebrow="Shop Catalog"
        title={shop ? shop.name : 'Catalog'}
        description={
          shop
            ? `${canDeliver ? 'Browse and order' : 'Browse'} fresh local groceries from ${shop.name}.`
            : 'Loading live shop catalog...'
        }
      />

      {shop ? (
        <div className="-mt-8 flex items-center gap-3">
          {shop.averageRating != null ? (
            <>
              <StarRating value={shop.averageRating} />
              <span className="text-sm font-bold text-ink-900">
                {shop.averageRating.toFixed(1)}
              </span>
              <span className="text-sm text-ink-400">
                ({shop.reviewCount} review{shop.reviewCount === 1 ? '' : 's'})
              </span>
            </>
          ) : (
            <span className="text-sm text-ink-400">No reviews yet</span>
          )}
          <FavoriteButton shopId={shop.id} shopName={shop.name} />
        </div>
      ) : null}

      {shop && !canDeliver ? (
        <section className="rounded-[1.75rem] border border-ink-200 bg-ink-100/70 p-6 text-sm text-ink-700">
          <p className="font-semibold text-ink-900">
            {getNoDeliveryLabel(shop)}
            {shop.distanceKm != null ? ` · ${shop.distanceKm} km away` : ''}
          </p>
          <p className="mt-1">
            You can look around, but this shop can’t deliver to your address.{' '}
            <Link className="font-bold text-nearkart-700 underline underline-offset-4" to="/shops">
              See shops that deliver to you
            </Link>
          </p>
        </section>
      ) : null}

      {todayStatusMessage ? (
        <section
          className={`rounded-[1.75rem] border p-6 text-sm ${shop?.todayStatus === 'CLOSED'
              ? 'border-rose-200 bg-rose-50/90 text-rose-800'
              : 'border-amber-200 bg-amber-50/90 text-amber-900'
            }`}
        >
          {/* UI polish fix: this used to render a hardcoded headline sentence directly above
              `todayStatusMessage`, and the two said almost the same thing verbatim (both "This
              shop hasn't confirmed today's hours yet...") — a visibly redundant two-line banner.
              A short label (`getTodayStatusLabel` — "Opens soon"/"Closed today", the same copy
              already used on the shop card/checkout badges for this exact state) reads as a real
              headline instead of restating the sentence below it. */}
          <p className="font-semibold">{shop ? getShopOpenLabel(shop) : ''}</p>
          {shop?.laterFrom ? (
            <p className="mt-1 font-semibold">Order now and get it {fromText(shop.laterFrom)}.</p>
          ) : null}
          {/* The label already says until when; then the shop's usual hours are the useful second line. */}
          <p className="mt-1">
            {shop?.openNote && todayStatusMessage.startsWith(shop.openNote)
              ? [
                  shop.todayStatus === 'CLOSED' && shop.todayStatusReason ? `${shop.todayStatusReason}.` : '',
                  shop.hoursText ? `Hours: ${shop.hoursText}.` : '',
                ].filter(Boolean).join(' ')
              : todayStatusMessage}
          </p>
        </section>
      ) : null}

      {errorMessage ? (
        <section className="rounded-2xl border border-accent-100 bg-accent-50/60 p-4 text-sm text-accent-700">
          {errorMessage}
        </section>
      ) : null}

      <div className="grid gap-12 lg:grid-cols-[1fr_350px]">
        <div className="space-y-10">
          {shop ? (
            <div className="space-y-6">
              {canDeliver ? <AddPhotoItem shopId={shop.id} shopName={shop.name} /> : null}
              {/* Filter Bar */}
              <div className="flex flex-wrap items-center gap-3 rounded-[2rem] border border-ink-100 bg-white p-2 shadow-sm">
                <input
                  className="flex-1 min-w-[200px] rounded-2xl border-none bg-ink-50/50 px-5 py-3 text-sm font-medium text-ink-900 outline-none transition focus:bg-white focus:ring-1 focus:ring-nearkart-200"
                  onChange={(event) => updateFilter('search', event.target.value)}
                  placeholder="Search in this shop..."
                  value={filters.search}
                />
                <select
                  className="rounded-2xl border-none bg-ink-50/50 px-4 py-3 text-sm font-bold text-ink-700 outline-none transition focus:bg-white focus:ring-1 focus:ring-nearkart-200"
                  onChange={(event) => updateFilter('category', event.target.value)}
                  value={filters.category}
                >
                  <option value="">Categories</option>
                  {categories.map((category) => (
                    <option key={category.id} value={category.slug}>
                      {category.name}
                    </option>
                  ))}
                </select>
                <select
                  className="rounded-2xl border-none bg-ink-50/50 px-4 py-3 text-sm font-bold text-ink-700 outline-none transition focus:bg-white focus:ring-1 focus:ring-nearkart-200"
                  onChange={(event) => updateFilter('sort', event.target.value as CatalogSort)}
                  value={filters.sort}
                >
                  <option value="featured">Sort: Featured</option>
                  <option value="name-asc">A-Z</option>
                  <option value="price-asc">Price: Low</option>
                  <option value="price-desc">Price: High</option>
                </select>
              </div>

              <div className="flex items-center gap-6 px-4">
                <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs font-bold uppercase tracking-wider text-ink-400 select-none">
                  <input
                    checked={filters.inStockOnly}
                    className="h-4 w-4 rounded border-ink-200 text-nearkart-600 focus:ring-nearkart-500"
                    onChange={(event) =>
                      updateFilter('inStockOnly', event.target.checked)
                    }
                    type="checkbox"
                  />
                  In Stock Only
                </label>
                {/* Only in a shop that marks food; stays while it is on, so it can be switched off. */}
                {filters.vegOnly || products.some((product) => product.foodType) ? (
                  <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs font-bold uppercase tracking-wider text-ink-400 select-none">
                    <input
                      checked={filters.vegOnly}
                      className="h-4 w-4 rounded border-ink-200 text-nearkart-600 focus:ring-nearkart-500"
                      onChange={(event) => updateFilter('vegOnly', event.target.checked)}
                      type="checkbox"
                    />
                    Veg Only
                  </label>
                ) : null}
                {shop && canOrderFrom(shop) ? (
                  <Link className="text-xs font-bold uppercase tracking-wider text-nearkart-700 underline underline-offset-4" to={`/list?shop=${shop.id}`}>
                    From a list
                  </Link>
                ) : null}
              </div>
            </div>
          ) : null}

          {isLoading ? (
            <div className="grid grid-cols-2 gap-3 sm:gap-6 lg:grid-cols-3">
              {Array.from({ length: 6 }, (_, index) => (
                <div
                  key={`product-skeleton-${index}`}
                  className="h-64 animate-pulse sm:h-[420px] rounded-[2rem] bg-ink-50"
                />
              ))}
            </div>
          ) : (
            <StaggerGrid className="grid grid-cols-2 gap-3 sm:gap-6 lg:grid-cols-3">
              {products.map((product) => {
                const productCartItems = items.filter(
                  (item) => item.productId === product.id,
                )
                const defaultCartItem = productCartItems.find(
                  (item) => item.variantId === product.variantId,
                )
                const variantQuantities = Object.fromEntries(
                  productCartItems
                    .filter((item) => item.variantId)
                    .map((item) => [item.variantId as string, item.quantity]),
                )

                return (
                  <StaggerItem key={getProductKey(product)}>
                    <ProductCard
                      onAddToCart={() => handleAddToCart(product)}
                      onAddVariant={(variant) => handleAddVariant(product, variant)}
                      onDecreaseQty={() =>
                        defaultCartItem && decreaseQty(defaultCartItem.cartItemId)
                      }
                      onDecreaseVariant={(variant) =>
                        decreaseQty(`${product.id}:${variant.id}`)
                      }
                      onIncreaseQty={() =>
                        defaultCartItem && increaseQty(defaultCartItem.cartItemId)
                      }
                      onIncreaseVariant={(variant) =>
                        increaseQty(`${product.id}:${variant.id}`)
                      }
                      onUpdateQty={(quantity) =>
                        defaultCartItem && updateQty(defaultCartItem.cartItemId, quantity)
                      }
                      onUpdateVariantQty={(variant, quantity) =>
                        updateQty(`${product.id}:${variant.id}`, quantity)
                      }
                      orderingDisabled={!canOrder}
                      orderingDisabledLabel={blockedLabel}
                      product={product}
                      quantityInCart={defaultCartItem?.quantity ?? 0}
                      variantQuantities={variantQuantities}
                    />
                  </StaggerItem>
                )
              })}
            </StaggerGrid>
          )}

          {!isLoading && !errorMessage && products.length > 0 && catalogTotalItems != null ? (
            catalogPage < catalogTotalPages ? (
              <LoadMoreButton
                errorMessage={loadMoreError}
                isLoading={isLoadingMore}
                label="Load more products"
                onClick={() => void handleLoadMoreProducts()}
                shownCount={products.length}
                totalCount={catalogTotalItems}
              />
            ) : (
              <p className="text-center text-xs font-bold uppercase tracking-wider text-ink-400">
                Showing {products.length} of {catalogTotalItems}
              </p>
            )
          ) : null}

          {!isLoading && !errorMessage && products.length === 0 ? (
            <div className="flex min-h-[300px] flex-col items-center justify-center rounded-[2.5rem] border border-dashed border-ink-100 bg-white/50 p-12 text-center">
              <div className="mb-4 text-3xl">🔍</div>
              <h3 className="font-display text-lg font-bold text-ink-900">No products found</h3>
              <p className="mt-1 text-sm text-ink-400">Try adjusting your filters or search terms.</p>
              <button
                onClick={() => setFilters(initialFilters)}
                className="mt-6 text-sm font-bold text-nearkart-600 underline underline-offset-4"
              >
                Clear all filters
              </button>
            </div>
          ) : null}

          {shop ? (
            <div className="space-y-6">
              <h3 className="font-display text-xl font-bold text-ink-900">Customer reviews</h3>
              <ShopReviewsSection shopId={shop.id} />
              <section className="space-y-1 text-sm text-ink-500">
                <h3 className="font-display text-xl font-bold text-ink-900">About this shop</h3>
                <p>{[shop.addressLine1, shop.addressLine2, shop.area, shop.city, shop.pincode].filter(Boolean).join(', ')}</p>
                {shop.fssaiNumber ? <p>Food licence (FSSAI): {shop.fssaiNumber}</p> : null}
                {shop.gstin ? <p>GST number: {shop.gstin}</p> : null}
              </section>
            </div>
          ) : null}
        </div>

        <aside className="relative">
          <div className="sticky top-28 space-y-6">
            <article className="hidden overflow-hidden rounded-[2.5rem] border border-ink-100 bg-white shadow-glass lg:block transition-all hover:shadow-glass-strong">
              <div className="border-b border-ink-50 bg-ink-50/30 px-8 py-6">
                <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-nearkart-600">
                  Quick Cart
                </p>
                <h2 className="mt-1 font-display text-2xl font-bold text-ink-900">
                  {cartCount > 0
                    ? `${cartCount} item${cartCount === 1 ? '' : 's'}`
                    : 'Order Summary'}
                </h2>
              </div>

              <div className="space-y-6 p-8">
                <p className="text-sm leading-relaxed text-ink-500">
                  {!canDeliver
                    ? 'This shop can’t deliver to your address, so nothing can be added.'
                    : cartCount > 0 && shop
                    ? `You're ordering from ${shop.name}. Items are revalidated at checkout.`
                    : 'Add fresh groceries from this catalog to see your order subtotal here.'}
                </p>

                {cartCount > 0 && (
                  <div className="rounded-2xl bg-ink-900 p-6 text-white shadow-lg">
                    <div className="flex items-center justify-between opacity-80">
                      <span className="text-xs font-bold uppercase tracking-wider">Subtotal</span>
                      <span className="text-sm font-medium">{formatCurrency(cartSubtotal)}</span>
                    </div>
                    <div className="mt-2 flex items-center justify-between border-t border-white/10 pt-2">
                      <span className="text-sm font-bold">Total Estimate</span>
                      <span className="text-xl font-bold">{formatCurrency(cartSubtotal)}</span>
                    </div>
                  </div>
                )}

                <div className="flex flex-col gap-3">
                  {canOrder ? (
                    <Link
                      className="flex h-12 items-center justify-center rounded-xl bg-nearkart-600 text-sm font-bold text-white shadow-md shadow-nearkart-600/20 transition hover:bg-nearkart-700 active:scale-95"
                      to="/cart"
                    >
                      Checkout Now
                    </Link>
                  ) : (
                    <button
                      className="flex h-12 cursor-not-allowed items-center justify-center rounded-xl bg-ink-50 text-sm font-bold text-ink-300"
                      disabled
                      type="button"
                    >
                      {blockedLabel ?? 'Unavailable'}
                    </button>
                  )}
                  <Link
                    className="flex h-12 items-center justify-center rounded-xl border border-ink-100 bg-white text-sm font-bold text-ink-700 transition hover:bg-ink-50 active:scale-95"
                    to="/shops"
                  >
                    Browse Other Shops
                  </Link>
                </div>
              </div>
            </article>

            {shop && (
              <article className="rounded-3xl border border-ink-100 bg-white p-6 shadow-sm">
                <div className="flex items-center gap-4">
                  <ShopImage
                    category={shop.category}
                    className="h-12 w-12 flex-shrink-0 rounded-2xl"
                    iconClassName="text-xl"
                    logoImageUrl={shop.logoImageUrl}
                    name={shop.name}
                  />
                  <div>
                    <h4 className="font-bold text-ink-900">{shop.name}</h4>
                    <p className="text-xs text-ink-400">{shop.category}</p>
                  </div>
                </div>
                <div className="mt-4 space-y-3 border-t border-ink-50 pt-4">
                  <div className="flex justify-between text-xs">
                    <span className="text-ink-400">Min. Order</span>
                    <span className="font-bold text-ink-700">₹{shop.minimumOrderAmount}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-ink-400">Delivery time</span>
                    {eta ? (
                      <StatusPill label={formatEtaRange(eta)} tone={getEtaTone(eta)} />
                    ) : (
                      <span className="font-bold text-ink-700">{canOrder ? 'Set your address to see it' : blockedLabel}</span>
                    )}
                  </div>
                  {fee != null ? (
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-ink-400">Delivery fare</span>
                      <span className="font-bold text-ink-700">
                        ₹{fee} · {shop.distanceKm} km
                      </span>
                    </div>
                  ) : null}
                </div>
              </article>
            )}

            {otherShopCarts.length > 0 ? (
              <div className="rounded-2xl border border-nearkart-100 bg-nearkart-50/60 p-4 shadow-sm">
                <div className="flex gap-3">
                  <span>🧺</span>
                  <p className="text-xs font-medium leading-relaxed text-ink-700">
                    Your basket also has items from{' '}
                    <span className="font-bold">{otherShopCarts.map((cart) => cart.shopName).join(', ')}</span>. Each shop
                    is its own order, placed together at checkout — shops close to each other share one delivery.
                  </p>
                </div>
              </div>
            ) : null}
          </div>
        </aside>
      </div>
    </div>
  )
}
