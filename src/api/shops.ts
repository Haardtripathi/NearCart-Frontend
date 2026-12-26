import { httpClient } from '@/api/http'
import type {
  DeliveryQuoteResponse,
  DeliverySpeed,
  PublicCartValidationResponse,
  PublicCatalogProductResponse,
  PublicCatalogResponse,
  PublicSearchResponse,
  PublicShopCategoriesResponse,
  PublicShopListResponse,
  PublicShopResponse,
  PublicShopReviewsResponse,
  PublicTrendingResponse,
} from '@/types/api'

export interface ShopCatalogQuery {
  search?: string
  category?: string
  brand?: string
  inStockOnly?: boolean
  vegOnly?: boolean
  page?: number
  limit?: number
  sort?: 'featured' | 'name-asc' | 'price-asc' | 'price-desc' | 'newest'
  lang?: string
  lat?: number
  lng?: number
}

export interface ShopGeoQuery {
  lat?: number
  lng?: number
  search?: string
  category?: string
  city?: string
  page?: number
  limit?: number
  // With lat/lng: also return shops close by that can't deliver here (`deliversToYou: false`).
  includeNearby?: 1
}

// `lat`/`lng` scope search/trending/categories to shops that can deliver to the customer — the
// same service-radius rule as `GET /public/shops`. Omit when the delivery location is unknown.
export interface CrossShopQuery {
  vegOnly?: boolean
  category?: string
  city?: string
  limit?: number
  lang?: string
  lat?: number
  lng?: number
}

export async function getShops(query: ShopGeoQuery = {}) {
  const { data } = await httpClient.get<PublicShopListResponse>('/public/shops', {
    params: query,
  })

  return data
}

export async function getShopDetails(shopIdOrSlug: string, query: ShopGeoQuery = {}) {
  const { data } = await httpClient.get<PublicShopResponse>(
    `/public/shops/${shopIdOrSlug}`,
    {
      params: query,
    },
  )

  return data
}

export async function getShopCatalog(
  shopIdOrSlug: string,
  query: ShopCatalogQuery = {},
) {
  const { data } = await httpClient.get<PublicCatalogResponse>(
    `/public/shops/${shopIdOrSlug}/catalog`,
    {
      params: query,
    },
  )

  return data
}

export async function getShopCatalogProduct(
  shopIdOrSlug: string,
  productId: string,
  lang?: string,
) {
  const { data } = await httpClient.get<PublicCatalogProductResponse>(
    `/public/shops/${shopIdOrSlug}/catalog/${productId}`,
    {
      params: lang ? { lang } : undefined,
    },
  )

  return data
}

export async function getShopReviews(
  shopIdOrSlug: string,
  query: { page?: number; limit?: number } = {},
) {
  const { data } = await httpClient.get<PublicShopReviewsResponse>(
    `/public/shops/${shopIdOrSlug}/reviews`,
    { params: query },
  )

  return data
}

export type ReviewReportReason = 'RUDE' | 'PRIVATE' | 'NOT_TRUE' | 'OTHER'

export async function reportReview(reviewId: string, reason: ReviewReportReason) {
  await httpClient.post(`/reviews/${encodeURIComponent(reviewId)}/report`, { reason })
}

export async function getShopCategories(query: { lat?: number; lng?: number } = {}) {
  const { data } = await httpClient.get<PublicShopCategoriesResponse>(
    '/public/categories',
    { params: query },
  )

  return data
}

export async function searchCatalog(q: string, query: CrossShopQuery = {}) {
  const { data } = await httpClient.get<PublicSearchResponse>('/public/search', {
    params: { q, ...query },
  })

  return data
}

export async function getTrendingProducts(query: CrossShopQuery = {}) {
  const { data } = await httpClient.get<PublicTrendingResponse>('/public/trending', {
    params: query,
  })

  return data
}

export async function validateCart(payload: {
  shopId: string
  items: Array<{
    productId: string
    variantId?: string | null
    quantity: number
    expectedPrice?: number
    expectedMrp?: number | null
  }>
  lang?: string
  // Optional ad-hoc customer coordinates — when present, the backend also enforces the shop's
  // service-radius check at validate-time (previously only enforced at checkout), matching the
  // 403/400 error shapes `getShopNotOpenTodayErrorInfo`/`getServiceAreaErrorInfo` already know
  // how to render. Omit if the caller has no coordinates yet (e.g. before an address is chosen)
  // — the backend skips only the radius check in that case, not the shop-open check.
  latitude?: number | null
  longitude?: number | null
  // Saver delivery — applied only where the shop reports `saverAvailable`; the summary echoes
  // what was actually applied.
  deliverySpeed?: DeliverySpeed
  // Multi-shop basket: every shop being checked out together, so the summary quotes this shop's
  // share of a combined delivery exactly as `POST /orders` will charge it.
  basketShopIds?: string[]
  // Also answer for a closed shop, with the hours it can deliver in.
  forLater?: boolean
  /** The start of the chosen hour. Omitted = as soon as possible. */
  deliverFrom?: string
}) {
  const { data } = await httpClient.post<PublicCartValidationResponse>(
    '/public/cart/validate',
    payload,
  )

  return data
}

/** POST /api/public/delivery-quote — what a multi-shop basket costs to deliver to one location,
 *  with shops close to each other charged as one trip. */
export async function getDeliveryQuote(shopIds: string[], lat: number, lng: number) {
  const { data } = await httpClient.post<DeliveryQuoteResponse>('/public/delivery-quote', {
    shopIds: [...shopIds].sort(),
    lat,
    lng,
  })

  return data
}
