import type { CartItem } from '@/types/cart'
import type { ApiMeta, DeliverySpeed } from '@/types/api'

export type PaymentMethod = 'COD' | 'ONLINE' | 'PAY_ON_PICKUP'
export type PaymentStatus = 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED'
export type OrderStatus =
  | 'PENDING_CONFIRMATION'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'PREPARING'
  | 'READY_FOR_PICKUP'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED'

/** What the shop does when something isn't there: ask first, or send what it has. */
export type IfMissing = 'ASK' | 'SEND_REST'

export interface CheckoutFormValues {
  addressId: string
  customerName: string
  customerPhone: string
  customerEmail: string
  deliveryAddressLine1: string
  deliveryAddressLine2: string
  country: string
  state: string
  city: string
  area: string
  pincode: string
  landmark: string
  latitude: number | null
  longitude: number | null
  notes: string
  ifMissing: IfMissing
  /** The notes the customer pays with, so the driver brings change. Null = has it exact. */
  paysWith: number | null
  paymentMethod: PaymentMethod
  /** Optional promo code, resolved/re-validated authoritatively server-side inside
   *  `createOrder()` — never trust the client-previewed discount amount for the real charge. */
  couponCode: string
  /** New feature: loyalty-points redemption. How many points the customer asked to redeem — a
   *  request, not a guarantee; the backend clamps this to whatever's actually redeemable (real
   *  balance + per-order cap) and returns the authoritative amount via `loyaltyRedemption` on the
   *  created order. 0 (the default) means "redeem none," unaffected. */
  useLoyaltyPoints: number
}

export interface CreateOrderPayload extends CheckoutFormValues {
  shopId: string
  /** The start of the hour the customer chose. Null = as soon as possible. */
  deliverFrom?: string | null
  photoItems?: Array<{ note?: string; quantity: number; photos: string[] }>
  items: Array<
    Pick<
      CartItem,
      | 'productId'
      | 'variantId'
      | 'shopId'
      | 'quantity'
    > & {
      // Mirrors `expectedPrice`/`expectedMrp` on `validateCart`'s item payload (see
      // `api/shops.ts`) — `POST /orders` (`orders.validation.ts`) now accepts these too and
      // rejects with 400 `CART_PRICE_CHANGED` if they've drifted since this value was captured.
      // Without sending them here, that server-side check was unreachable in practice: the
      // submit-time `validateCart` call in `CheckoutPage.tsx` catches a price change that
      // happened *before* it runs, but a price that changes in the gap between that call
      // returning and this `createOrder` call being sent had nothing to catch it — confirmed
      // live 2026-08-10, a price doubled in that window and the order was created at the new
      // price with a normal 201, no warning anywhere.
      expectedPrice?: number
      expectedMrp?: number | null
    }
  >
  /** Multi-shop basket: every shop checked out together (identifiers only — the server re-derives
   *  the shared delivery and charges this order its share). */
  basketShopIds?: string[]
  /** STANDARD (default) or SAVER. The server ignores SAVER where it isn't available. */
  deliverySpeed?: DeliverySpeed
  /** One random id per checkout attempt, the same on every shop's POST /orders of that checkout.
   *  Must match /^[A-Za-z0-9_-]{8,64}$/. */
  checkoutGroupId?: string
  checkoutRequestId?: string
}

export interface OrderItem {
  id: string
  orderId: string
  storeProductId: string
  inventoryProductId: string | null
  inventoryVariantId: string | null
  name: string
  brand: string | null
  size: string | null
  unitLabel: string | null
  image: string | null
  price: number
  mrp: number | null
  quantity: number
  lineTotal: number
  /** Items added by photo: the pictures and where the price/approval stands. */
  photoUrls: string[]
  photoStatus: 'WAITING' | 'PRICED' | 'UNAVAILABLE' | 'ACCEPTED' | 'DECLINED' | null
}

export interface OrderReviewSummary {
  id: string
  rating: number
  comment: string | null
  createdAt: string
  // Missing = an older server.
  driverRating?: number | null
  avoidDriver?: boolean
  shopReply?: string | null
}

/** Something the shop offers in place of a missing item. */
export interface OrderReplacement {
  itemId: string
  forName: string
  name: string
  variantName: string | null
  size: string | null
  brand: string | null
  imageUrl: string | null
  quantity: number
  unitPrice: number
  mrp: number | null
  lineTotal: number
  /** Null until the customer has answered. */
  accepted: boolean | null
}

export type PartialFulfilmentState =
  | 'AWAITING_CUSTOMER'
  | 'CUSTOMER_ACCEPTED'
  | 'ACCEPTED'
  | 'DECLINED'
  | 'EXPIRED'

/**
 * A shop that can't supply the whole order can propose a reduced one; the customer approves or
 * declines it (`POST /orders/:id/partial-response`). Read live over the inventory bridge and
 * fail-soft — absent when the bridge was unreachable, so every field is treated defensively.
 * Mirrors mobile's `OrderPartialFulfilment` (mobile/src/types/order.ts).
 */
export interface OrderPartialFulfilment {
  state: PartialFulfilmentState
  proposedAt: string
  respondedAt?: string | null
  expiresAt: string
  note?: string | null
  removedItems?: Array<{
    itemId: string
    name: string
    variantName?: string | null
    quantity: number
    lineTotal: number
    reason?: string | null
  }>
  reducedItems?: Array<{
    itemId: string
    name: string
    variantName?: string | null
    fromQuantity: number
    toQuantity: number
    lineTotal: number
  }>
  /** Not in the totals below until the customer has taken them. */
  replacements?: OrderReplacement[]
  originalTotal: number
  proposedTotal: number
  proposedAmountPayable: number | null
}

export interface Order {
  id: string
  orderNumber: string
  customerUserId: string | null
  shopId: string
  shopRecordId: string | null
  shopName: string
  status: OrderStatus
  paymentStatus: PaymentStatus
  paymentMethod: PaymentMethod
  customerName: string
  customerPhone: string
  customerEmail: string | null
  deliveryAddressId: string | null
  deliveryAddressLabel: string | null
  deliveryAddressLine1: string
  deliveryAddressLine2: string | null
  city: string
  area: string | null
  pincode: string
  landmark: string | null
  latitude: number | null
  longitude: number | null
  notes: string | null
  // Missing = an older server.
  deliverFrom?: string | null
  deliverUntil?: string | null
  ifMissing?: IfMissing
  paysWith?: number | null
  subtotal: number
  deliveryFee: number
  /** Saver delivery (backend a9e13d3) — optional for older backends. `saverDiscount` is already
   *  reflected in `deliveryFee`. */
  deliverySpeed?: DeliverySpeed
  saverDiscount?: number
  checkoutGroupId?: string | null
  inventorySyncStatus?: 'SYNCED' | 'PENDING' | 'FAILED' | 'NOT_APPLICABLE' | null
  /** True when this order was priced as one shared trip with other shops' orders. */
  combinedDelivery?: boolean
  /** 0 / 20 / 40 (rupees), snapshotted at order-placement time. */
  weatherSurchargeFee: number
  /** e.g. "Clear" / "Rain" / "Thunderstorm" / "unknown", snapshotted at order-placement time. */
  weatherCondition: string
  platformFee: number
  totalAmount: number
  placedAt: string
  acceptedAt: string | null
  deliveredAt: string | null
  /** Delivery-proof photo URL (Cloudinary), relayed from NearCart-Inventory's driver app on a
   *  DELIVERED event/poll. Null for orders delivered before this field existed, or when the
   *  driver didn't capture a photo. */
  deliveryProofPhotoUrl: string | null
  /** All delivery photos; the one above is the first. */
  deliveryProofPhotoUrls?: string[]
  /** Coupon applied at checkout, if any — backend already resolves/validates this at order-creation time. */
  couponCode: string | null
  discountAmount: number
  /** Set once the order reaches DELIVERED and loyalty points are credited; null until then. */
  loyaltyPointsEarned: number | null
  /** New feature: loyalty-points redemption — null when none were redeemed against this order,
   *  otherwise how many points (and their rupee value, already folded into `discountAmount`
   *  above) the customer spent at checkout. Computed server-side from the `LoyaltyLedgerEntry`
   *  table, not a stored column — see backend's `getLoyaltyRedemptionForOrder`. */
  loyaltyRedemption: { pointsRedeemed: number; discountAmount: number } | null
  /** Populated once a driver is assigned (typically at/after READY_FOR_PICKUP) — mirrors
   *  `mapOrder()` in the backend's `utils/serializers.ts`. All null together until assignment. */
  driverName: string | null
  /** Order detail only: cancellable because it has waited too long for a driver or to be packed. */
  cancelReason?: 'NO_DRIVER' | 'NOT_PACKED' | 'ITEMS_MISSING'
  /** Order detail only: what the shop found missing after it accepted. The order is already smaller. */
  /** For the bill. */
  seller?: { fssaiNumber: string | null; gstin: string | null }
  takenOff?: {
    items: Array<{ itemId: string; name: string; variantName: string | null; fromQuantity: number; toQuantity: number }>
    amountPayable: number | null
    customerMayCancel: boolean
  } | null
  driverPhone: string | null
  driverVehicleType: string | null
  driverAssignedAt: string | null
  /** Order detail only. When the driver accepted the delivery; null while the offer is still
   *  unanswered (show "Finding a driver…", not the offered driver's name). Undefined on an older
   *  backend. */
  driverAcceptedAt?: string | null
  /** Order detail only. The reason the shop gave for rejecting the order, if any. */
  rejectionReason?: string | null
  /** Order detail only. Remaining delivery time when an estimate is available. */
  tracking?: { deliveryEtaMinutes: number | null } | null
  createdAt: string
  updatedAt: string
  /** True only while `status === 'PENDING_CONFIRMATION'` — drives whether a cancel button shows. */
  isCancellable: boolean
  items: OrderItem[]
  /** Null until the customer has rated this (necessarily `DELIVERED`) order. */
  review: OrderReviewSummary | null
  /** The shop's live partial-fulfilment proposal, if any — see `OrderPartialFulfilment`. */
  partialFulfilment?: OrderPartialFulfilment | null
  /** "Add more items" right after checkout; null when it isn't possible (any more). */
  addItems?:
    | { state: 'AVAILABLE' | 'ADDING'; secondsLeft: number }
    | { state: 'ADDED'; addedTotal: number }
    | null
  /** Order detail only: what the driver reported from the road. Null/absent = nothing. */
  road?: {
    atDoorSince: string | null
    delay: { reason: string; minutes: number; at: string; until: string } | null
    late: boolean
    shopClosed: boolean
    /** Only while the driver is at the door and there is something to pay. */
    payByUpi: { upiId: string; payeeName: string; amount: number } | null
  } | null
  /** Order detail only: the customer's other orders the same driver brings along, and the cash for
   *  all of them together (null once there is nothing left to add up). */
  sameTrip?: {
    orders: Array<{ id: string; orderNumber: string; shopName: string; status: OrderStatus; totalAmount: number }>
    cashToPay: number | null
    ordersToPay: number
  } | null
  /** Set by `POST /orders/:id/partial-response` when the shop had already closed or moved the
   *  order, so the answer changed nothing. */
  responseIgnored?: boolean
}

export interface OrderPreview {
  id: string
  orderNumber: string
  customerUserId: string | null
  shopId: string
  shopName: string
  inventorySyncStatus?: Order['inventorySyncStatus']
  status: OrderStatus
  paymentStatus: PaymentStatus
  paymentMethod: PaymentMethod
  totalAmount: number
  customerName: string
  placedAt: string
  deliveredAt: string | null
  deliverFrom?: string | null
  deliverUntil?: string | null
  /** Present on the newest pending orders when the shop is waiting on the customer's answer. */
  partialFulfilment?: OrderPartialFulfilment | null
  /** The shop priced this order's photo items and is waiting for the customer. */
  photoApprovalNeeded?: boolean
}

export interface OrderResponse {
  item: Order
  meta: ApiMeta & {
    source: string
  }
}

export interface OrderListResponse {
  items: OrderPreview[]
  meta: ApiMeta & {
    source: string
  }
}

export interface CouponPreview {
  valid: boolean
  discountAmount: number
  reason: string | null
  description: string | null
}

export interface CouponPreviewResponse {
  item: CouponPreview
}

export interface CreateOrderReviewPayload {
  rating: number
  driverRating?: number
  avoidDriver?: boolean
  comment?: string
}

export interface OrderReviewResponse {
  item: OrderReviewSummary
  meta: ApiMeta & {
    source: string
  }
}
