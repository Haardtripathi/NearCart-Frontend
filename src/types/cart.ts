import type { StockStatus } from '@/types/api'

export interface CartItem {
  cartItemId: string
  productId: string
  variantId: string | null
  shopId: string
  shopName: string
  name: string
  description: string | null
  brand: string | null
  category: string | null
  unitLabel: string | null
  image: string | null
  price: number
  mrp: number | null
  stockQty: number
  stockStatus: StockStatus
  quantity: number
  /** Set for items added by photo: no price until the shop sets one (see utils/photoItems.ts). */
  photo?: { urls: string[]; note: string }
}

/** One shop's section of the multi-shop basket (see store/cartStore.ts). */
export interface ShopCart {
  shopId: string
  shopName: string
  /** When this shop first entered the basket — sections are listed oldest first. */
  addedAt: number
  checkoutRequestId?: string
  items: CartItem[]
}

/** A whole replacement for ONE shop's section. */
export interface CartSnapshot {
  shopId: string
  shopName: string
  items: CartItem[]
}

export interface CartAddResult {
  added: boolean
  /** The shop section the item landed in; null when nothing was added (out of stock). */
  shopId: string | null
}
