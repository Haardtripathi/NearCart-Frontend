import type { DeliverySlot } from '@/utils/deliveryWindow'

export interface ApiMeta {
  timestamp: string
}

/** Saver = cheaper, may take ~10 min longer, the driver may carry other customers' orders. */
export type DeliverySpeed = 'STANDARD' | 'SAVER'

// Paged list endpoints (shops directory, customer orders, admin lists) add these to `meta`.
// Optional so a response from an older backend still type-checks; treat a missing `hasMore` as
// "no more pages".
export interface PagedListMeta {
  page?: number
  limit?: number
  hasMore?: boolean
}

export interface HealthResponse {
  status: string
  appName: string
  timestamp: string
}

export interface InventoryBridgeMeta {
  ready: boolean
  strategy: string
  baseUrl: string | null
  lastSync: string | null
}

export type StockStatus = 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK'

/**
 * Daily open/closed state a shop owner sets via `PATCH
 * /shop-owner/shops/:id/today-status` — resets every day, distinct from the
 * shop's static `openingTime`/`closingTime` config. `PENDING_CONFIRMATION`
 * means the owner hasn't confirmed today's hours yet (treated the same as
 * "can't order right now" on the customer side, just with softer copy).
 */
export type ShopTodayStatus = 'OPEN' | 'CLOSED' | 'PENDING_CONFIRMATION'

export interface CatalogNamedValue {
  id: string
  slug: string
  name: string
}

export interface ProductTranslationMap {
  [languageCode: string]: {
    name: string | null
    description: string | null
  }
}

/** Expected delivery time, in steps of 5 minutes. */
export interface EtaRange {
  minMinutes: number
  maxMinutes: number
}

export interface PublicShopSummary {
  id: string
  name: string
  slug: string
  category: string
  description: string | null
  city: string
  area: string | null
  logoImageUrl: string | null
  estimatedDeliveryMinutes: number | null
  minimumOrderAmount: number
  /** Null for a shop that is too far to deliver. */
  deliveryFee: number | null
  deliveryEnabled: boolean
  /** Inside opening hours right now; null when the shop has none set. */
  isOpenNow: boolean | null
  openingTime: string | null
  closingTime: string | null
  /**
   * Live, computed ETA in minutes (queue + weather, plus distance when the
   * caller passed `lat`/`lng`). List responses (`GET /public/shops`) use a
   * cheaper "fast" estimate; detail/catalog responses use a fuller "full"
   * one. Null only for a shop that is too far to deliver. Screens show `etaRange` instead.
   */
  liveEstimatedDeliveryMinutes: number | null
  /** The delivery time to show. Null when it isn't known (no location, or too far to deliver);
   *  missing on trending products, which carry a lighter shop. */
  etaRange?: EtaRange | null
  /** Today's confirmed open/closed state — see `ShopTodayStatus`. */
  todayStatus: ShopTodayStatus
  /** Only meaningful when `todayStatus === 'CLOSED'`, e.g. "Holiday". */
  todayStatusReason: string | null
  /** Why customers can't order now and until when: "Break till 4:00 PM". Null while open. */
  openNote?: string | null
  /** "7:00 AM – 10:00 PM, break 1:00 PM – 4:00 PM, closed on Sundays". */
  hoursText?: string | null
  /** Closed now, but it takes orders for later: the first hour it can deliver. */
  laterFrom?: string | null
  /**
   * Straight-line distance from the caller's `lat`/`lng` query params to this shop, in km
   * (1 decimal place). Only present when the request included `lat`/`lng` — omitted entirely
   * on an anonymous/no-location request rather than `null`, since there's nothing to compute.
   */
  distanceKm?: number
  latitude?: number | null
  longitude?: number | null
  /** `null` until the shop has at least one review. */
  averageRating?: number | null
  reviewCount?: number
  /** False = close by, but it can't deliver to the chosen address. Missing when the location is
   *  unknown, and on search results, which only cover shops that deliver. */
  deliversToYou?: boolean
}

export interface PublicShopDetail extends PublicShopSummary {
  phone: string
  addressLine1: string
  addressLine2: string | null
  pincode: string
  /** Food licence and GST number, when the shop filled them in. */
  fssaiNumber?: string | null
  gstin?: string | null
  serviceRadiusKm: number | null
  /** `null` until the shop has at least one review. */
  averageRating: number | null
  reviewCount: number
}

export interface PublicShopReview {
  id: string
  rating: number
  comment: string | null
  createdAt: string
  reviewerName: string
  /** What the shop answered. */
  shopReply?: string | null
  shopRepliedAt?: string | null
}

export interface PublicShopReviewsResponse {
  items: PublicShopReview[]
  meta: ApiMeta & {
    source: string
    page: number
    limit: number
    totalItems: number
    totalPages: number
    averageRating: number | null
    reviewCount: number
  }
}

export interface PublicCatalogVariant {
  id: string
  sku: string
  barcode: string | null
  name: string
  imageUrl: string | null
  price: number
  mrp: number | null
  unitLabel: string | null
  isDefault: boolean
  stock: {
    availableQty: number
    stockStatus: StockStatus
    isAvailable: boolean
  }
}

export interface PublicCatalogProduct {
  id: string
  variantId: string
  slug: string
  name: string
  description: string | null
  image: string | null
  category: CatalogNamedValue | null
  brand: CatalogNamedValue | null
  price: number
  mrp: number | null
  stockStatus: StockStatus
  availableQty: number
  /** The shop's own limit; `availableQty` already respects it. */
  maxPerOrder?: number | null
  /** The mark on the pack; null = not food, or the shop didn't say. */
  foodType?: 'VEG' | 'NON_VEG' | null
  /** All photos, the one on the card first; empty when there is only that one. */
  photos?: string[]
  isAvailable: boolean
  unitLabel: string | null
  hasVariants: boolean
  variantCount: number
  translations: ProductTranslationMap
  variants: PublicCatalogVariant[]
}

export interface PublicCatalogFilters {
  categories: Array<{
    id: string
    slug: string
    name: string
  }>
  brands: Array<{
    id: string
    slug: string
    name: string
  }>
}

export interface PublicShopListResponse {
  items: PublicShopSummary[]
  meta: ApiMeta & PagedListMeta & {
    source: string
    total: number
    // Every shop matching the query; `total` is only this page.
    matched?: number
    // The ones among `matched` that deliver to the customer (only with `includeNearby`).
    matchedDelivering?: number
  }
}

export interface PublicShopResponse {
  item: PublicShopDetail
  meta: ApiMeta & {
    source: string
  }
}

export interface PublicCatalogResponse {
  item: PublicShopDetail
  items: PublicCatalogProduct[]
  filters: PublicCatalogFilters
  pagination: {
    page: number
    limit: number
    totalItems: number
    totalPages: number
  }
  inventory: {
    organization: {
      id: string
      name: string
      slug: string
      currencyCode: string
    }
    branch: {
      id: string
      name: string
      code: string | null
      city?: string | null
      type?: string
    }
  }
  meta: ApiMeta & {
    source: string
  }
}

export interface PublicCatalogProductResponse {
  shop: PublicShopDetail
  item: PublicCatalogProduct
  inventory: PublicCatalogResponse['inventory']
  meta: ApiMeta & {
    source: string
  }
}

export interface ValidatedCartItem {
  productId: string
  variantId: string | null
  shopId?: string
  shopName?: string
  name?: string
  description?: string | null
  image?: string | null
  category?: CatalogNamedValue | null
  brand?: CatalogNamedValue | null
  unitLabel?: string | null
  /** What to show the shopper ("5 kg"); unitLabel is the raw unit. */
  packSize?: string | null
  requestedQuantity: number
  quantityAccepted: number
  quantity?: number
  availableQty: number
  maxPerOrder?: number | null
  status: 'VALID' | 'NOT_FOUND' | 'OUT_OF_STOCK' | 'INSUFFICIENT_STOCK'
  /** 'VARIANT_UNAVAILABLE' = the picked option (size/pack) is no longer sold. */
  code?: string | null
  stockStatus: StockStatus
  reason: string | null
  price: number | null
  mrp: number | null
  translations?: ProductTranslationMap
  expectedPrice?: number
  expectedMrp?: number | null
}

export interface PublicCartValidationResponse {
  item: {
    shop: PublicShopDetail
    validItems: ValidatedCartItem[]
    invalidItems: ValidatedCartItem[]
    outOfStockItems: ValidatedCartItem[]
    changedPriceItems: ValidatedCartItem[]
    appliedItems: Array<ValidatedCartItem & { quantity: number }>
    summary: {
      currencyCode: string
      subtotal: number
      deliveryFee: number
      /** Saver delivery (backend a9e13d3). What the server actually applied — SAVER is quietly
       *  downgraded to STANDARD where `saverAvailable` is false. Optional for older backends. */
      deliverySpeed?: DeliverySpeed
      /** False when shop/customer coordinates are missing or delivery is disabled. */
      saverAvailable?: boolean
      /** Whole rupees. Already subtracted from `deliveryFee` when SAVER was applied; otherwise
       *  what choosing Saver WOULD save. */
      saverDiscount?: number
      /** Multi-shop basket (the caller sent `basketShopIds`): non-null when this shop's delivery
       *  shares ONE trip with the other shops listed — `deliveryFee` is then this shop's share of
       *  that single charge, not a full fee. Optional for older backends. */
      deliveryCluster?: { shopIds: string[]; routeKm: number; independentFee: number } | null
      /** 0 / 20 / 40 (rupees) — rain/weather-driven delivery surcharge. */
      weatherSurchargeFee: number
      /** e.g. "Clear" / "Rain" / "Thunderstorm" / "unknown". */
      weatherCondition: string
      /** Now = subtotal + deliveryFee + weatherSurchargeFee. */
      totalAmount: number
      itemCount: number
      validCount: number
      invalidCount: number
      outOfStockCount: number
      changedPriceCount: number
    }
    inventory: PublicCatalogResponse['inventory']
    /** Only when asked with `forLater`: the hours this shop can deliver in. */
    deliverySlots?: DeliverySlot[]
  }
  meta: ApiMeta & {
    source: string
  }
}

/** What NearCart tells customers at a place right now: heavy rain, a curfew. */
export interface ServiceNotice {
  id: string
  title: string
  message: string
  /** New orders to this place aren't taken until it ends. */
  pausesOrders: boolean
  endsAt: string
}

export interface PublicShopCategorySummary {
  category: string
  shopCount: number
}

export interface PublicShopCategoriesResponse {
  items: PublicShopCategorySummary[]
  meta: ApiMeta & {
    source: string
  }
}

export type PublicSearchResultItem = PublicCatalogProduct & {
  shop: PublicShopSummary
}

export interface PublicSearchResponse {
  items: PublicSearchResultItem[]
  meta: ApiMeta & {
    query: string
    limit?: number
    // Shop id -> how many items that shop matched in total. Each shop contributes at most a few
    // items to `items`, so a shop with more matches than shown can link to its own search.
    perShopTotals?: Record<string, number>
    // What was searched for instead, when nothing matched as typed ("colgte" -> "colgate").
    correctedQuery?: string | null
    // Shops eligible for this search; `shopsSearched` is how many were actually fanned out to.
    shopsTotal?: number
    shopsSearched: number
    shopsSucceeded: number
    shopsFailed: number
    strategy: string
    source: string
  }
}

export interface PublicTrendingResponse {
  items: PublicSearchResultItem[]
  meta: ApiMeta & {
    shopsTotal?: number
    shopsQueried: number
    shopsSucceeded: number
    shopsFailed: number
    strategy: string
    source: string
  }
}

/** One delivery charge of a basket: shops close enough together for one trip share it. */
export interface DeliveryQuoteCluster {
  shopIds: string[]
  shopNames: string[]
  fee: number
  routeKm: number
  combined: boolean
  explanation: string
}

export interface DeliveryQuoteShop {
  shopId: string
  shopName: string
  /** This shop's `Order.deliveryFee`. Per-shop fees always add up to exactly `total`. */
  fee: number
  distanceKm: number | null
  clusterIndex: number | null
  /** True when `fee` is the shop's flat default rather than a measured, distance-based amount. */
  isEstimate: boolean
  independentFee: number
}

/** POST /api/public/delivery-quote — the real, distance-based delivery cost of a whole basket. */
export interface DeliveryQuoteResponse {
  item: {
    total: number
    independentTotal: number
    savings: number
    currencyCode: string
    clusters: DeliveryQuoteCluster[]
    perShop: DeliveryQuoteShop[]
    pricedShopIds: string[]
  }
}
