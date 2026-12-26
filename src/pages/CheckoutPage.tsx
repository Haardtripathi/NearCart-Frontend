import { useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Link, useNavigate } from 'react-router-dom'
import { Country, State, City } from 'country-state-city'

import { getCustomerAddresses, getCustomerLoyalty, getCustomerProfile /* , validateCoupon — COUPONS DISABLED 2026-09-26 (owner) */ } from '@/api/customer'
import { getCheckoutRequest, OrderAnswerLostError, placeOrder } from '@/api/orders'
import { validateCart } from '@/api/shops'
import { DeliveryTimeSection } from '@/components/checkout/DeliveryTimeSection'
import { OptionChips } from '@/components/checkout/OptionChips'
import { AddressMapPicker } from '@/components/location/AddressMapPicker'
import type { PickedLocation } from '@/components/location/AddressMapPicker'
import { PageHeader } from '@/components/PageHeader'
import { useServiceNotices } from '@/hooks/useServiceNotices'
import { useAddressStore } from '@/store/addressStore'
import { useAuthStore } from '@/store/authStore'
import { useCartStore, useShopCarts } from '@/store/cartStore'
import type { DeliverySpeed, PublicCartValidationResponse, ValidatedCartItem } from '@/types/api'
import type { Address } from '@/types/customer'
import type { CheckoutFormValues, IfMissing, Order } from '@/types/order'
import { getApiErrorMessage } from '@/utils/api'
import { capitalize, commonSlots, untilText, windowText, type DeliverySlot } from '@/utils/deliveryWindow'
import { hasDeliveryNote, QUICK_DELIVERY_NOTES, toggleDeliveryNote } from '@/utils/deliveryNotes'
import { formatCurrency } from '@/utils/formatCurrency'
import { isOrderNotPlaced, itemsNotInOrder } from '@/utils/checkoutRecovery'
import { addGuestOrderId } from '@/utils/guestOrders'
import { formatServiceAreaMessage, getServiceAreaErrorInfo } from '@/utils/serviceArea'
import {
  formatShopNotOpenTodayMessage,
  getShopNotOpenTodayErrorInfo,
  getShopOpenLabel,
  isShopTakingOrders,
} from '@/utils/shopAvailability'
import { isPhotoItem, toPhotoItemPayload } from '@/utils/photoItems'
import { formatWeatherSurchargeLabel } from '@/utils/weatherSurcharge'

const initialFormValues: CheckoutFormValues = {
  addressId: '',
  customerName: '',
  customerPhone: '',
  customerEmail: '',
  deliveryAddressLine1: '',
  deliveryAddressLine2: '',
  country: '',
  state: '',
  city: '',
  area: '',
  pincode: '',
  landmark: '',
  latitude: null,
  longitude: null,
  notes: '',
  ifMissing: 'ASK',
  paysWith: null,
  paymentMethod: 'COD',
  couponCode: '',
  useLoyaltyPoints: 0,
}

const IF_MISSING_OPTIONS: Array<{ value: IfMissing; label: string }> = [
  { value: 'ASK', label: 'Ask me first' },
  { value: 'SEND_REST', label: 'Send the rest' },
]

const CHANGE_OPTIONS: Array<{ value: number | null; label: string }> = [
  { value: null, label: 'No' },
  { value: 100, label: 'For ₹100 notes' },
  { value: 200, label: 'For ₹200 notes' },
  { value: 500, label: 'For ₹500 notes' },
]

const isTimeGone = (error: unknown) =>
  axios.isAxiosError(error) && error.response?.data?.details?.code === 'DELIVERY_TIME_GONE'

/** Why this shop can't bring anything right away; null when it can. */
const closedNoteOf = (shop: PublicCartValidationResponse['item']['shop']) =>
  isShopTakingOrders(shop) ? null : getShopOpenLabel(shop)

// Bug found via real browser back/forward testing: `formValues` is plain `useState`, so it lives
// only on this component instance. `useCartStore` is persisted (Zustand + localStorage), so the
// cart itself survives a browser-back to /cart and forward again to /checkout — but CheckoutPage
// itself fully unmounts and remounts on that round trip, which reset every typed field (name,
// phone, address lines, city, pincode, notes, payment method) back to blank with zero warning.
// The "Place My Order" button stayed visibly enabled the whole time (it only reflects cart
// validation, not form completeness), so clicking it just silently re-surfaced client-side
// "required" errors next to the now-empty fields instead of doing anything — confusing given nothing
// about the page looked reset. sessionStorage (not localStorage — this is a live in-progress draft,
// not something that should survive after the tab/browser closes) closes the gap: it's read once on
// mount to seed the initial state, and every change is written back below, so back-then-forward
// within the same tab restores exactly what the customer had typed. Cleared on successful order
// placement so a later, unrelated checkout doesn't inherit stale field values.
const CHECKOUT_DRAFT_STORAGE_KEY_PREFIX = 'nearkart:checkout-draft:'

// Scoped by user id so a draft never leaks across accounts sharing one browser tab (e.g. customer
// A abandons checkout mid-way, logs out, and customer B logs into the same tab afterwards — B must
// never see A's half-typed name/phone/address auto-filled in).
function draftStorageKey(userId: string): string {
  return `${CHECKOUT_DRAFT_STORAGE_KEY_PREFIX}${userId}`
}

function readCheckoutDraft(userId: string | undefined): CheckoutFormValues {
  if (!userId) {
    return initialFormValues
  }

  try {
    const raw = window.sessionStorage.getItem(draftStorageKey(userId))

    if (!raw) {
      return initialFormValues
    }

    return { ...initialFormValues, ...(JSON.parse(raw) as Partial<CheckoutFormValues>) }
  } catch {
    // Corrupt JSON, storage disabled (private browsing), or any other read failure — fall back to
    // a blank form rather than let this crash checkout entirely.
    return initialFormValues
  }
}

function writeCheckoutDraft(userId: string | undefined, values: CheckoutFormValues): void {
  if (!userId) {
    return
  }

  try {
    window.sessionStorage.setItem(draftStorageKey(userId), JSON.stringify(values))
  } catch {
    // Storage full/disabled — the draft simply won't survive a remount, no worse than before this
    // fix existed.
  }
}

function clearCheckoutDraft(userId: string | undefined): void {
  if (!userId) {
    return
  }

  try {
    window.sessionStorage.removeItem(draftStorageKey(userId))
  } catch {
    // Nothing to do if storage access itself throws.
  }
}

// `Address` (backend `prisma/schema.prisma`) has no country/state columns at all — the address
// form never asks for them and the checkout payload schema
// (`backend/src/validation/orders.validation.ts`) doesn't accept them either, so they're
// presentation-only fields of THIS form. That left a saved address unable to satisfy the two
// selects it is required to fill, which is what `deriveCountryAndStateForCity` and the
// `addressId` carve-out in `validateCheckoutForm` below are for: best-effort recover the ISO
// codes from the address's own city so the selects show where the order is going (and so the
// City select, disabled until a state is picked, becomes usable at all).
const DEFAULT_COUNTRY_ISO = 'IN'

// Built once, on first use, and only ever for a customer who actually has a saved address to
// resolve: `country-state-city` parses its city dataset lazily, and that parse is ~0.5s of
// synchronous work (the page already pays it the moment anyone opens the City dropdown). A
// per-lookup scan over every state's city list would pay it again and again.
let cityToStateIso: Map<string, string> | null = null

function getCityToStateIso(): Map<string, string> {
  if (!cityToStateIso) {
    cityToStateIso = new Map()

    for (const city of City.getCitiesOfCountry(DEFAULT_COUNTRY_ISO) ?? []) {
      const key = city.name.toLowerCase()

      // First writer wins. A handful of city names repeat across states and nothing on the saved
      // address can disambiguate them — this is a prefill for two selects the customer can still
      // change, and neither field is persisted or sent anywhere, so a rare wrong-state guess
      // costs nothing.
      if (!cityToStateIso.has(key)) {
        cityToStateIso.set(key, city.stateCode)
      }
    }
  }

  return cityToStateIso
}

function deriveCountryAndStateForCity(city: string | null | undefined) {
  const target = city?.trim().toLowerCase()

  if (!target) {
    return null
  }

  const stateIso = getCityToStateIso().get(target)

  return stateIso ? { country: DEFAULT_COUNTRY_ISO, state: stateIso } : null
}

function validateCheckoutForm(values: CheckoutFormValues) {
  const errors: Partial<Record<keyof CheckoutFormValues, string>> = {}

  if (!values.customerName.trim()) {
    errors.customerName = 'Full name is required.'
  }

  if (!values.customerPhone.trim()) {
    errors.customerPhone = 'Phone number is required.'
  }

  if (values.customerEmail.trim() && !/\S+@\S+\.\S+/.test(values.customerEmail)) {
    errors.customerEmail = 'Enter a valid email address.'
  }

  if (!values.deliveryAddressLine1.trim()) {
    errors.deliveryAddressLine1 = 'Address line 1 is required.'
  }

  // Only demanded for an ad-hoc address the customer is typing/pinning themselves. A saved
  // address has no country/state to prefill from (see above), so requiring them here blocked
  // checkout on two values the customer never entered and cannot get from their saved address.
  if (!values.addressId.trim()) {
    if (!values.country.trim()) {
      errors.country = 'Country is required.'
    }

    if (!values.state.trim()) {
      errors.state = 'State is required.'
    }
  }

  if (!values.city.trim()) {
    errors.city = 'City is required.'
  }

  if (!values.pincode.trim()) {
    errors.pincode = 'Pincode is required.'
  }

  if (!values.paymentMethod) {
    errors.paymentMethod = 'Select a payment method.'
  }

  // Every order needs a pinned delivery location (the server refuses one without it) — it is
  // what proves the shop delivers there.
  if (values.latitude === null || values.longitude === null) {
    errors.latitude = values.addressId.trim()
      ? 'This saved address has no map pin. Drop the pin on the map above, or set it under Addresses.'
      : 'Set your delivery location on the map above.'
  }

  return errors
}

function buildCartItemFromValidatedItem(
  shopId: string,
  shopName: string,
  item: ValidatedCartItem & { quantity: number },
) {
  return {
    cartItemId: `${item.productId}:${item.variantId ?? 'default'}`,
    productId: item.productId,
    variantId: item.variantId,
    shopId,
    shopName,
    name: item.name ?? 'Unavailable item',
    description: item.description ?? null,
    brand: item.brand?.name ?? null,
    category: item.category?.name ?? null,
    unitLabel: item.packSize ?? null,
    image: item.image ?? null,
    price: item.price ?? 0,
    mrp: item.mrp ?? null,
    stockQty: item.availableQty,
    stockStatus: item.stockStatus,
    quantity: item.quantity,
  }
}

const GROUP_ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'

/**
 * One random id per checkout attempt, sent on every shop's `POST /orders` of that checkout so the
 * server can keep a combined basket on one driver. 24 chars of [A-Za-z0-9] from the browser's
 * CSPRNG (Math.random fallback) — inside the server's /^[A-Za-z0-9_-]{8,64}$/. Not a secret.
 */
function newCheckoutGroupId(): string {
  const bytes = new Uint8Array(24)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256)
  }
  return Array.from(bytes, (byte) => GROUP_ID_ALPHABET[byte % GROUP_ID_ALPHABET.length]).join('')
}

type CheckoutCartSummary = {
  shopName: string
  /** Non-null when this shop's delivery shares ONE trip with the other basket shops listed —
   *  `deliveryFee` is then this shop's share of that single charge. */
  deliveryCluster: { shopIds: string[]; routeKm: number; independentFee: number } | null
  deliveryFee: number
  weatherSurchargeFee: number
  weatherCondition: string
  totalAmount: number
  /** "Opens at 8:00 AM"; null while the shop takes orders for right away. */
  closedNote: string | null
  /** The hours this shop can deliver in. */
  slots: DeliverySlot[]
  /** What the server actually applied — SAVER only where `saverAvailable`. */
  deliverySpeed: DeliverySpeed
  saverAvailable: boolean
  /** Already off `deliveryFee` when SAVER was applied; otherwise what Saver WOULD save. */
  saverDiscount: number
}

function toCheckoutCartSummary(item: PublicCartValidationResponse['item']): CheckoutCartSummary {
  return {
    shopName: item.shop.name,
    deliveryCluster: item.summary.deliveryCluster ?? null,
    deliveryFee: item.summary.deliveryFee,
    weatherSurchargeFee: item.summary.weatherSurchargeFee,
    weatherCondition: item.summary.weatherCondition,
    totalAmount: item.summary.totalAmount,
    closedNote: closedNoteOf(item.shop),
    slots: item.deliverySlots ?? [],
    deliverySpeed: item.summary.deliverySpeed ?? 'STANDARD',
    saverAvailable: item.summary.saverAvailable ?? false,
    saverDiscount: item.summary.saverDiscount ?? 0,
  }
}

/**
 * The whole basket's bill from each shop's own priced summary — only once EVERY shop is priced
 * (a partial sum would show a total nobody will be charged).
 */
function aggregateBasketSummary(
  shopIds: string[],
  summaries: Record<string, CheckoutCartSummary>,
): Omit<CheckoutCartSummary, 'closedNote' | 'slots'> | null {
  const parts = shopIds.map((shopId) => summaries[shopId])
  if (parts.length === 0 || parts.some((part) => !part)) {
    return null
  }
  const priced = parts as CheckoutCartSummary[]
  const weather = priced.find((part) => part.weatherSurchargeFee > 0) ?? priced[0]!
  return {
    shopName: priced.map((part) => part.shopName).join(', '),
    deliveryCluster: null,
    deliveryFee: priced.reduce((total, part) => total + part.deliveryFee, 0),
    weatherSurchargeFee: priced.reduce((total, part) => total + part.weatherSurchargeFee, 0),
    weatherCondition: weather.weatherCondition,
    totalAmount: priced.reduce((total, part) => total + part.totalAmount, 0),
    deliverySpeed: priced.some((part) => part.deliverySpeed === 'SAVER') ? 'SAVER' : 'STANDARD',
    saverAvailable: priced.some((part) => part.saverAvailable),
    saverDiscount: priced.reduce((total, part) => total + (part.saverAvailable ? part.saverDiscount : 0), 0),
  }
}

/** One shop's outcome of a multi-shop submit that did not fully succeed. */
type PlacedShopOrder = { shopId: string; shopName: string; order: Order }
type FailedShopOrder = { shopId: string; shopName: string; message: string }

export function CheckoutPage() {
  const navigate = useNavigate()
  const prefersReducedMotion = useReducedMotion()
  const user = useAuthStore((state) => state.user)
  // Multi-shop basket (parity with the mobile app, 2026-12-10): every shop is priced and ordered on
  // its own, but all of them carry the same `basketShopIds` + `checkoutGroupId`, so the server
  // charges each its share of a combined delivery and can keep them on one driver.
  const carts = useShopCarts()
  const { getCartCount, getCartSubtotal, replaceShopCart, clearShops, removeShop } = useCartStore((state) => state)
  const items = useMemo(() => carts.flatMap((cart) => cart.items), [carts])
  const [formValues, setFormValues] = useState<CheckoutFormValues>(() =>
    readCheckoutDraft(user?.id),
  )
  const [savedAddresses, setSavedAddresses] = useState<Address[]>([])
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<keyof CheckoutFormValues, string>>
  >({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [serviceAreaMessage, setServiceAreaMessage] = useState<string | null>(null)
  const [validationMessage, setValidationMessage] = useState<string | null>(null)
  const [isValidatingCart, setIsValidatingCart] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  // Populated from the live cart-validation response's `summary` (plus the shop's current daily
  // status, off `item.shop`) — the delivery fee, weather surcharge, and real total are only known
  // server-side (shop delivery config + live weather), so until the first successful validation
  // completes we have nothing to show for them but the item subtotal.
  const [shopSummaries, setShopSummaries] = useState<Record<string, CheckoutCartSummary>>({})
  // Orders already placed by a multi-shop submit that did not fully succeed — never re-placed.
  const [placedOrders, setPlacedOrders] = useState<PlacedShopOrder[]>([])
  const [failedOrders, setFailedOrders] = useState<FailedShopOrder[]>([])
  // Every shop this checkout is pricing as one basket. Only ever GROWS while the page is open: if one
  // shop's order fails and is retried (or removed after another was placed), the rest keep the
  // combined delivery price the customer was quoted. Identifiers only — the server re-derives all.
  const [basketShopIds, setBasketShopIds] = useState<string[]>(() => carts.map((cart) => cart.shopId))
  // Grown during render (React's "adjust state when props change" pattern) — no extra effect pass.
  const missingBasketShopIds = carts.map((cart) => cart.shopId).filter((shopId) => !basketShopIds.includes(shopId))
  if (missingBasketShopIds.length > 0) {
    setBasketShopIds([...basketShopIds, ...missingBasketShopIds])
  }
  const cartShopIdsKey = carts.map((cart) => cart.shopId).join('|')
  const cartSummary = useMemo(
    () => aggregateBasketSummary(cartShopIdsKey ? cartShopIdsKey.split('|') : [], shopSummaries),
    [cartShopIdsKey, shopSummaries],
  )
  // Saver delivery is opt-in; Standard is the default (owner decision 2026-09-26).
  const [deliverySpeed, setDeliverySpeed] = useState<DeliverySpeed>('STANDARD')
  // NearCart stopped new orders there for a while (heavy rain, a curfew).
  const pause = useServiceNotices(formValues.latitude, formValues.longitude).find((notice) => notice.pausesOrders)
  // "When do you want it?" One hour for the whole basket, so only the hours every shop can do.
  // A closed shop, or a pause, leaves only the later hours; the first one is then set already.
  const [wantedFrom, setWantedFrom] = useState<string | null>(null)
  const slots = commonSlots(carts.map((cart) => shopSummaries[cart.shopId]?.slots ?? [])).filter(
    (slot) => !pause || Date.parse(slot.from) >= Date.parse(pause.endsAt),
  )
  const closedShops = carts.filter((cart) => shopSummaries[cart.shopId]?.closedNote)
  /** Closed, and no hour to offer for later either. */
  const shutShop = closedShops.find((cart) => shopSummaries[cart.shopId]!.slots.length === 0)
  const notNow = pause
    ? `${pause.title}: no deliveries until ${untilText(pause.endsAt)}. ${pause.message}`
    : closedShops.length > 0
      ? `${closedShops.map((cart) => `${cart.shopName}: ${shopSummaries[cart.shopId]!.closedNote}`).join('. ')}. Choose when you want it.`
      : null
  const chosenSlot =
    slots.find((slot) => slot.from === wantedFrom) ?? (wantedFrom === null && notNow ? slots[0] : undefined)
  const deliverFrom = chosenSlot?.from
  const needsTime = !chosenSlot && (notNow !== null || wantedFrom !== null)
  // Raised to price the basket again although nothing in it changed (a shop closed meanwhile).
  const [validationRound, setValidationRound] = useState(0)
  // Generated once per checkout attempt (this page's lifetime) and sent with the order.
  const [checkoutGroupId] = useState(newCheckoutGroupId)

  // Coupon UI state, deliberately separate from `formValues.couponCode` (the box the customer is
  // typing into vs. the code that's actually been confirmed-applied and will be sent with the
  // order). `couponPreview.discountAmount` is advisory only — see `api/customer.ts`'s
  // `validateCoupon` doc comment — the authoritative discount always comes back on the created
  // `Order` itself; this is purely to show "You saved ₹X" before submitting.
  const [couponInput, setCouponInput] = useState('')
  const [couponPreview, setCouponPreview] = useState<{ discountAmount: number; description: string | null } | null>(null)
  const [couponError, setCouponError] = useState<string | null>(null)
  const [isApplyingCoupon, setIsApplyingCoupon] = useState(false)

  // New feature: loyalty-points redemption. `loyaltyBalance` is the customer's real, live
  // balance (fetched alongside profile/addresses below); `loyaltyInput` is the raw text the
  // customer is typing (kept separate from `formValues.useLoyaltyPoints`, same "typing box vs.
  // confirmed-applied value" split the coupon fields above already use) so a stray keystroke
  // can't silently change what gets submitted until "Apply" is actually pressed.
  // LOYALTY DISABLED 2026-09-26 (owner): the setter is unused while rewards are off.
  const [loyaltyBalance] = useState(0)
  const [loyaltyInput, setLoyaltyInput] = useState('')
  const [loyaltyError, setLoyaltyError] = useState<string | null>(null)
  // LOYALTY DISABLED 2026-09-26 (owner): kept (not deleted) so rewards can be switched back on;
  // referenced here only so the unused-locals check passes while the points box is commented out.
  void loyaltyError

  const hasItems = carts.length > 0
  const subtotal = getCartSubtotal()
  const cartCount = getCartCount()
  // Client-side mirror of the backend's own per-order redemption ceiling
  // (`loyalty.service.ts`'s `MAX_REDEMPTION_FRACTION_OF_SUBTOTAL`) — purely for an accurate live
  // preview; the authoritative cap is always re-applied server-side regardless of what this
  // computes. 1 point = ₹1 (`POINT_REDEMPTION_VALUE_RUPEES` on the backend).
  const maxRedeemablePoints = Math.max(0, Math.min(loyaltyBalance, Math.floor(subtotal * 0.5)))
  const loyaltyDiscountAmount = formValues.useLoyaltyPoints
  // Drives the animated "Total Estimate" number below — recomputed whenever the live cart
  // validation summary, an applied coupon, or redeemed loyalty points change, same inputs the
  // static total already used.
  const totalEstimate = Math.max(
    0,
    (cartSummary?.totalAmount ?? subtotal) - (couponPreview?.discountAmount ?? 0) - loyaltyDiscountAmount,
  )
  const cartValidationKey = useMemo(
    () =>
      items
        .map((item) =>
          [
            item.shopId,
            item.productId,
            item.variantId ?? 'default',
            item.quantity,
            item.price,
            item.mrp ?? '',
          ].join(':'),
        )
        .join('|'),
    [items],
  )
  const lastValidatedCartKeyRef = useRef<string | null>(null)
  // Correcting the cart starts another check, which finds nothing wrong: it must not wipe the note.
  const keepNoticeRef = useRef(false)
  // "Latest items" ref, read inside the validation effect instead of `items` directly. `items` is
  // NOT a dependency of that effect (see its deps array below) on purpose: `replaceCart()` inside
  // the effect's own success branch produces a brand-new `items` array reference every time (even
  // when the content is logically identical, echoed straight back from the server response) —
  // with `items` as a direct dependency, every successful validation retriggered the exact same
  // effect again, which called replaceCart again, forever. Confirmed live: 19 back-to-back
  // /cart/validate requests firing in an unbroken loop, hammering the backend (and the live
  // weather API it calls) continuously. `cartValidationKey` is what should gate re-runs — it's a
  // content-derived string (stable primitive equality across replaceCart's new-but-equal arrays),
  // not an object reference.
  const cartsRef = useRef(carts)
  // Kept current in an effect (not during render). It is declared before the validation effect,
  // so it has always run by the time that effect reads it.
  useEffect(() => {
    cartsRef.current = carts
  })

  // Same "ref, not a dependency" reasoning as `itemsRef` above — read fresh inside the
  // validation effect (for the optional latitude/longitude sent to `validateCart`) without
  // making the effect re-run on every keystroke/field edit, which `formValues` as a direct
  // dependency would do.
  const formValuesRef = useRef(formValues)
  // Kept current in an effect (not during render). It is declared before the validation effect,
  // so it has always run by the time that effect reads it.
  useEffect(() => {
    formValuesRef.current = formValues
  })

  // Persist every change so a mid-checkout unmount/remount (e.g. browser back to /cart, then
  // forward again — see readCheckoutDraft's comment above) doesn't silently discard what the
  // customer already typed.
  useEffect(() => {
    writeCheckoutDraft(user?.id, formValues)
  }, [formValues, user?.id])

  useEffect(() => {
    let isMounted = true

    async function loadCustomerContext() {
      if (user?.role !== 'CUSTOMER') {
        return
      }

      try {
        const [profileResponse, addressesResponse, loyaltyResponse] = await Promise.all([
          getCustomerProfile(),
          getCustomerAddresses(),
          // New feature: loyalty-points redemption — failure here shouldn't block checkout from
          // loading (it just means the redemption control stays hidden/at 0 balance), so it's
          // deliberately inside the same try/catch as the other two rather than a separate call
          // with its own error handling.
          getCustomerLoyalty(),
        ])

        if (!isMounted) {
          return
        }

        // LOYALTY DISABLED 2026-09-26 (owner): balance kept at 0 so the points box never shows.
        // setLoyaltyBalance(loyaltyResponse.item.balance)
        void loyaltyResponse

        // Which address this checkout defaults to, most specific first:
        //  1. the one the header location bar is already set to, when that's a SAVED address —
        //     the customer picked it, so checkout must not quietly deliver somewhere else;
        //  2. the account's explicit default (`CustomerProfile.defaultAddress`, then the
        //     `isDefault` flag on the list itself, which can disagree if one was set without the
        //     other);
        //  3. failing any default at all, the first saved address — `GET /customer/addresses`
        //     orders `isDefault desc, createdAt desc`, so that's the most recently added one.
        // Read off the store imperatively rather than as a hook value so this loader keeps its
        // `[user]` dependency and can't re-run (and re-prefill) every time the location bar moves.
        const barSelection = useAddressStore.getState().selectedAddress
        const barSavedAddress =
          barSelection?.source === 'saved' && barSelection.addressId
            ? addressesResponse.items.find((address) => address.id === barSelection.addressId)
            : undefined

        const defaultAddress =
          barSavedAddress ||
          profileResponse.item.profile.defaultAddress ||
          addressesResponse.items.find((address) => address.isDefault) ||
          addressesResponse.items[0] ||
          null

        // A saved address carries no country/state, so recover them from its city — otherwise the
        // Country/State selects sit blank next to a fully prefilled address and the City select
        // stays disabled with the real city invisible inside it.
        const derivedRegion = deriveCountryAndStateForCity(defaultAddress?.city)

        setSavedAddresses(addressesResponse.items)
        setFormValues((currentState) => ({
          ...currentState,
          // `currentState` first, like every other field here: a restored draft (or an address the
          // customer already picked from the dropdown) is a choice, and this effect re-runs
          // whenever the `user` object identity changes.
          addressId: currentState.addressId || defaultAddress?.id || '',
          // The recipient details saved WITH the address come first — `Address.fullName`/`.phone`
          // are required, while `User.phone` is optional at registration, so a customer who signed
          // up without a phone number used to reach this page with an empty, required Phone field.
          customerName:
            currentState.customerName ||
            defaultAddress?.fullName ||
            profileResponse.item.user.fullName,
          customerPhone:
            currentState.customerPhone ||
            defaultAddress?.phone ||
            profileResponse.item.user.phone ||
            '',
          customerEmail: currentState.customerEmail || profileResponse.item.user.email,
          deliveryAddressLine1:
            currentState.deliveryAddressLine1 || defaultAddress?.line1 || '',
          deliveryAddressLine2:
            currentState.deliveryAddressLine2 || defaultAddress?.line2 || '',
          country: currentState.country || derivedRegion?.country || '',
          state: currentState.state || derivedRegion?.state || '',
          city: currentState.city || defaultAddress?.city || '',
          area: currentState.area || defaultAddress?.area || '',
          pincode: currentState.pincode || defaultAddress?.pincode || '',
          landmark: currentState.landmark || defaultAddress?.landmark || '',
          latitude: currentState.latitude ?? defaultAddress?.latitude ?? null,
          longitude: currentState.longitude ?? defaultAddress?.longitude ?? null,
        }))
      } catch {
        if (isMounted) {
          setSavedAddresses([])
        }
      }
    }

    void loadCustomerContext()

    return () => {
      isMounted = false
    }
  }, [user])

  // Delivery coordinates, as a primitive key. Saver is only quoted once the server knows where the
  // order is going, so the validation below re-runs when the address resolves (it used to only run
  // on cart changes, i.e. typically once, before the saved address had even loaded).
  const coordinatesKey = `${formValues.latitude ?? ''},${formValues.longitude ?? ''}`

  useEffect(() => {
    let isMounted = true

    async function runInitialCartValidation() {
      const currentCarts = cartsRef.current
      const runKey = `${cartValidationKey}::${deliverySpeed}::${coordinatesKey}::${basketShopIds.join('|')}::${deliverFrom ?? ''}::${validationRound}`

      if (currentCarts.length === 0) {
        lastValidatedCartKeyRef.current = null
        setIsValidatingCart(false)
        return
      }

      if (lastValidatedCartKeyRef.current === runKey) {
        return
      }

      lastValidatedCartKeyRef.current = runKey

      setIsValidatingCart(true)

      // One validate call per shop, in parallel. Each sends the whole basket's shop ids so its
      // summary quotes this shop's share of a combined delivery, exactly as `POST /orders` will.
      const settled = await Promise.all(
        currentCarts.map(async (cart) => {
          try {
            const check = (forHour?: string) => validateCart({
              shopId: cart.shopId,
              items: cart.items.filter((item) => !isPhotoItem(item)).map((item) => ({
                productId: item.productId,
                variantId: item.variantId,
                quantity: item.quantity,
                expectedPrice: item.price,
                expectedMrp: item.mrp,
              })),
              // Send whatever coordinates are already known (saved default address, or a
              // previously-dropped pin) so an out-of-radius cart is caught here instead of only at
              // final submit — the server skips just the radius check when they're missing.
              latitude: formValuesRef.current.latitude,
              longitude: formValuesRef.current.longitude,
              // Re-validated on every speed change so the fee and total shown are the server's own.
              deliverySpeed,
              basketShopIds,
              forLater: true,
              deliverFrom: forHour,
            })
            // The hour has just passed: ask again for the hours that are left.
            const response = await check(deliverFrom).catch((error: unknown) =>
              isTimeGone(error) ? check() : Promise.reject(error),
            )
            return { cart, response, error: null as unknown }
          } catch (error) {
            return { cart, response: null, error }
          }
        }),
      )

      if (!isMounted) {
        return
      }

      const nextSummaries: Record<string, CheckoutCartSummary> = {}
      const notices: string[] = []
      let serviceArea: string | null = null
      let failure: string | null = null
      const multiShop = currentCarts.length > 1

      settled.forEach(({ cart, response, error }) => {
        if (response) {
          replaceShopCart({
            shopId: response.item.shop.id,
            shopName: response.item.shop.name,
            items: [
              ...response.item.appliedItems.map((item) =>
                buildCartItemFromValidatedItem(response.item.shop.id, response.item.shop.name, item),
              ),
              ...cart.items.filter(isPhotoItem),
            ],
          })
          nextSummaries[cart.shopId] = toCheckoutCartSummary(response.item)

          // A line whose picked option (size/pack) the shop no longer sells is dropped from the
          // cart by the replaceShopCart above — name it, so it doesn't just silently disappear.
          const goneOptionNames = response.item.invalidItems
            .filter((item) => item.code === 'VARIANT_UNAVAILABLE')
            .map((item) => item.name ?? 'An item')

          // Say so by name: "quantities changed" doesn't explain why four became two.
          const limited = [...response.item.invalidItems, ...response.item.outOfStockItems].filter(
            (item) => item.quantityAccepted > 0 && item.maxPerOrder === item.quantityAccepted,
          )
          limited.forEach((item) =>
            notices.push(`${response.item.shop.name} sells at most ${item.quantityAccepted} of ${item.name ?? 'an item'} per order. We changed it to ${item.quantityAccepted}.`),
          )

          if (goneOptionNames.length > 0) {
            notices.push(
              `${goneOptionNames.join(', ')}: the option you picked is no longer available, so ${goneOptionNames.length === 1 ? 'it was' : 'they were'} removed from your cart. Add ${goneOptionNames.length === 1 ? 'it' : 'them'} again from the shop to choose another option.`,
            )
          } else if (
            response.item.invalidItems.length + response.item.outOfStockItems.length > limited.length ||
            response.item.changedPriceItems.length > 0
          ) {
            notices.push(
              multiShop
                ? `${response.item.shop.name}: your items were refreshed with live stock and pricing. Please review the updated quantities before placing the order.`
                : 'Your cart was refreshed with live stock and pricing. Please review the updated quantities before placing the order.',
            )
          }
          return
        }

        const prefix = multiShop ? `${cart.shopName}: ` : ''
        const shopNotOpenInfo = getShopNotOpenTodayErrorInfo(error)
        const serviceAreaInfo = getServiceAreaErrorInfo(error)
        if (shopNotOpenInfo) {
          failure = failure ?? `${prefix}${formatShopNotOpenTodayMessage(shopNotOpenInfo)}`
        } else if (serviceAreaInfo) {
          serviceArea = serviceArea ?? `${prefix}${formatServiceAreaMessage(serviceAreaInfo)}`
        } else {
          failure = failure ?? `${prefix}${getApiErrorMessage(error, 'Unable to validate the live cart right now.')}`
        }
      })

      if (Object.keys(nextSummaries).length < currentCarts.length) {
        // Something failed — let the next change (or a remount) try again.
        lastValidatedCartKeyRef.current = null
      }

      setShopSummaries(nextSummaries)
      if (notices.length > 0) setValidationMessage(notices.join(' '))
      else if (!keepNoticeRef.current) setValidationMessage(null)
      keepNoticeRef.current = notices.length > 0
      // This run also fires when the delivery coordinates change, so a service-area warning from a
      // previous address no longer applies once this one validates cleanly.
      setServiceAreaMessage(serviceArea)
      if (failure) {
        setSubmitError(failure)
      }
      setIsValidatingCart(false)
    }

    void runInitialCartValidation()

    return () => {
      isMounted = false
      // Bug found via live testing: without this, React StrictMode's dev-mode double-invoke
      // (mount -> cleanup -> remount) leaves the UI stuck on "Validating.../Calculating..."
      // forever. The first invocation's in-flight validateCart() response gets discarded by
      // the `isMounted` guard once cleanup flips it to false, but lastValidatedCartKeyRef was
      // never reset — so the second (real) invocation sees the same key already marked
      // "validated" and skips re-fetching entirely, and cartSummary/isValidatingCart never
      // recover. Resetting the ref here only affects genuine unmount/remount cycles (a
      // same-render dependency-unchanged case never runs this cleanup), so it's safe.
      lastValidatedCartKeyRef.current = null
    }
  }, [cartValidationKey, coordinatesKey, deliverySpeed, replaceShopCart, basketShopIds, deliverFrom, validationRound])

  // Saver is offered only when the shop supports it for this address and it actually saves money.
  const saverOffered = Boolean(cartSummary?.saverAvailable && cartSummary.saverDiscount > 0)
  const saverAppliedSaving = Object.values(shopSummaries).reduce(
    (total, summary) => total + (summary.deliverySpeed === 'SAVER' ? summary.saverDiscount : 0),
    0,
  )

  // If Saver stops making sense (new address, nothing to save), fall back to Standard rather than
  // placing a slower order that saves nothing.
  // (Adjusted during render rather than in an effect — same outcome, no extra render pass.)
  if (deliverySpeed === 'SAVER' && cartSummary && !isValidatingCart && !saverOffered) {
    setDeliverySpeed('STANDARD')
  }

  // A coupon's eligibility (min order amount, discount ceiling) was only checked against the
  // subtotal at the moment it was applied — if the cart changes afterwards (qty edit, an item
  // dropping out of stock during re-validation, etc.) that preview is stale. Rather than risk
  // showing a discount that `createOrder`'s authoritative re-check would then reject, clear it
  // and make the customer re-apply against the new subtotal.
  // (Adjusted during render with the previous key held in state, not in an effect.)
  const [previousCartValidationKey, setPreviousCartValidationKey] = useState(cartValidationKey)
  {
    if (previousCartValidationKey !== cartValidationKey) {
      setPreviousCartValidationKey(cartValidationKey)
      setCouponPreview(null)
      setCouponError(null)
      setFormValues((currentState) =>
        currentState.couponCode ? { ...currentState, couponCode: '' } : currentState,
      )
      // New feature: loyalty-points redemption — same reasoning as the coupon reset just above
      // (the per-order redemption cap is checked against the subtotal at apply time, so a cart
      // change can make a previously-applied point count stale).
      setLoyaltyInput('')
      setLoyaltyError(null)
      setFormValues((currentState) =>
        currentState.useLoyaltyPoints > 0 ? { ...currentState, useLoyaltyPoints: 0 } : currentState,
      )
    }
  }

  function handleApplyLoyaltyPoints() {
    const requested = Math.floor(Number(loyaltyInput))

    if (!Number.isFinite(requested) || requested <= 0) {
      setLoyaltyError('Enter how many points to redeem.')
      return
    }

    if (requested > maxRedeemablePoints) {
      setLoyaltyError(
        maxRedeemablePoints > 0
          ? `You can redeem at most ${maxRedeemablePoints} points on this order.`
          : 'No points are redeemable on this order right now.',
      )
      return
    }

    setLoyaltyError(null)
    setFormValues((currentState) => ({ ...currentState, useLoyaltyPoints: requested }))
  }

  function handleRemoveLoyaltyPoints() {
    setLoyaltyInput('')
    setLoyaltyError(null)
    setFormValues((currentState) => ({ ...currentState, useLoyaltyPoints: 0 }))
  }
  // LOYALTY DISABLED 2026-09-26 (owner): see `void loyaltyError` above.
  void handleApplyLoyaltyPoints
  void handleRemoveLoyaltyPoints

  // COUPONS DISABLED 2026-09-26 (owner): coupons are off for now — uncomment to bring back.
  /*
  async function handleApplyCoupon() {
    const code = couponInput.trim()

    if (!code) {
      setCouponError('Enter a coupon code.')
      return
    }

    setIsApplyingCoupon(true)
    setCouponError(null)

    try {
      const response = await validateCoupon(code, subtotal)

      if (!response.item.valid) {
        setCouponPreview(null)
        setFormValues((currentState) => ({ ...currentState, couponCode: '' }))
        setCouponError(response.item.reason || 'This coupon cannot be applied.')
        return
      }

      setCouponPreview({
        discountAmount: response.item.discountAmount,
        description: response.item.description,
      })
      setFormValues((currentState) => ({ ...currentState, couponCode: code }))
    } catch (error) {
      setCouponPreview(null)
      setFormValues((currentState) => ({ ...currentState, couponCode: '' }))
      setCouponError(getApiErrorMessage(error, 'Unable to check that coupon right now.'))
    } finally {
      setIsApplyingCoupon(false)
    }
  }

  function handleRemoveCoupon() {
    setCouponInput('')
    setCouponPreview(null)
    setCouponError(null)
    setFormValues((currentState) => ({ ...currentState, couponCode: '' }))
  }
  */
  // Referenced only so the unused-locals check passes while the coupon box is commented out.
  void couponInput
  void setCouponInput
  void isApplyingCoupon
  void setIsApplyingCoupon
  void couponError

  function updateField<Key extends keyof CheckoutFormValues>(
    field: Key,
    value: CheckoutFormValues[Key],
  ) {
    setFormValues((currentState) => ({
      ...currentState,
      [field]: value,
    }))

    setFieldErrors((currentState) => ({
      ...currentState,
      [field]: undefined,
    }))
  }

  function handleLocationChange(location: PickedLocation) {
    setFormValues((currentState) => ({
      ...currentState,
      // Dropping/searching a pin picks a specific ad-hoc location — no longer "the saved
      // address" even if one was selected from the dropdown, since the pin may have moved it.
      addressId: '',
      latitude: location.latitude,
      longitude: location.longitude,
      // Only fill in text fields the user hasn't already typed something into — the pin/search
      // result is a convenience prefill, not an override of manual edits.
      deliveryAddressLine1:
        currentState.deliveryAddressLine1 ||
        location.formattedAddress ||
        currentState.deliveryAddressLine1,
      country: currentState.country || '',
      state: currentState.state || '',
      city: currentState.city || location.addressComponents?.city || currentState.city,
      area: currentState.area || location.addressComponents?.area || currentState.area,
      pincode:
        currentState.pincode || location.addressComponents?.pincode || currentState.pincode,
    }))
    setFieldErrors((currentState) => ({
      ...currentState,
      deliveryAddressLine1: undefined,
      city: undefined,
      pincode: undefined,
      latitude: undefined,
    }))
  }

  /** Everything placed so far is final: hand off to the success page (with every order of the
   *  basket when there was more than one). Never called with an empty list. */
  function finalizeCheckout(orders: PlacedShopOrder[]) {
    const first = orders[0]
    if (!first) return
    clearCheckoutDraft(user?.id)
    navigate(`/order-success/${first.order.id}`, {
      state: { order: first.order, orders: orders.map((entry) => entry.order) },
    })
  }

  /** Abandons a shop that could not be ordered from. Emptying the basket after other shops' orders
   *  were already placed finishes the checkout. */
  function abandonShop(shopId: string) {
    removeShop(shopId)
    setFailedOrders((previous) => previous.filter((entry) => entry.shopId !== shopId))
    const remaining = cartsRef.current.filter((cart) => cart.shopId !== shopId)
    if (remaining.length === 0 && placedOrders.length > 0) {
      finalizeCheckout(placedOrders)
    }
  }

  /**
   * Places one `POST /orders` per shop, SEQUENTIALLY, each preceded by its own authoritative
   * `validateCart` (same two-step flow as before, and as the mobile app). Partial failure is a
   * first-class outcome: a shop that succeeded leaves the basket and is never retried; a shop that
   * failed stays in the basket with its reason, so "Place order" again retries just that shop.
   */
  async function handleSubmit(event?: React.FormEvent<HTMLFormElement>, recoverOnly = false) {
    event?.preventDefault()

    const nextErrors = validateCheckoutForm(formValues)
    if (!recoverOnly) setFieldErrors(nextErrors)

    if ((!recoverOnly && Object.keys(nextErrors).length > 0) || carts.length === 0 || isSubmitting) {
      return
    }

    setIsSubmitting(true)
    setSubmitError(null)
    setServiceAreaMessage(null)
    setFailedOrders([])

    const shopsToPlace = cartsRef.current
    const multiShop = shopsToPlace.length > 1 || placedOrders.length > 0
    const succeeded: PlacedShopOrder[] = []
    const failed: FailedShopOrder[] = []
    // Loyalty points can only belong to ONE order (each shop's is priced on its own server-side):
    // the largest shop by subtotal. (Rewards are switched off today; kept wired for when they return.)
    const offerShopId = [...shopsToPlace].sort(
      (a, b) =>
        b.items.reduce((sum, item) => sum + item.price * item.quantity, 0) -
        a.items.reduce((sum, item) => sum + item.price * item.quantity, 0),
    )[0]?.shopId

    // Records an order the server holds for a shop. Anything added to the cart since that order
    // was sent stays in the cart for the customer to review; it is never ordered automatically.
    const settlePlacedShop = (shopId: string, shopName: string, order: Order) => {
      succeeded.push({ shopId, shopName: order.shopName ?? shopName, order })
      const leftover = itemsNotInOrder(useCartStore.getState().carts[shopId]?.items ?? [], order)
      if (leftover.length === 0) {
        clearShops([shopId])
        return
      }
      replaceShopCart({ shopId, shopName, items: leftover })
      useCartStore.getState().setCheckoutRequestId(shopId, undefined)
      failed.push({
        shopId,
        shopName,
        message: `${shopName}: order #${order.orderNumber} was already placed, so its items have left your cart. What's still there is not part of that order. Place it only if you want it as well.`,
      })
    }

    for (const cart of shopsToPlace) {
      const prefix = multiShop ? `${cart.shopName}: ` : ''
      // What this shop's part of the bill showed the moment "Place My Order" was clicked.
      const previouslyDisplayedTotal = shopSummaries[cart.shopId]?.totalAmount ?? null

      try {
        if (cart.checkoutRequestId && user?.role === 'CUSTOMER') {
          const { item } = await getCheckoutRequest(cart.shopId, cart.checkoutRequestId)
          if (item && !isOrderNotPlaced(item)) {
            settlePlacedShop(cart.shopId, cart.shopName, item)
            continue
          }
          if (item) {
            useCartStore.getState().setCheckoutRequestId(cart.shopId, undefined)
            if (recoverOnly) {
              failed.push({
                shopId: cart.shopId,
                shopName: cart.shopName,
                message: `${cart.shopName}: your earlier order #${item.orderNumber} was ${item.status.toLowerCase()}. Your items are still in your cart.`,
              })
              continue
            }
          }
        }
        if (recoverOnly) continue

        const validationResponse = await validateCart({
          shopId: cart.shopId,
          items: cart.items.filter((item) => !isPhotoItem(item)).map((item) => ({
            productId: item.productId,
            variantId: item.variantId,
            quantity: item.quantity,
            expectedPrice: item.price,
            expectedMrp: item.mrp,
          })),
          // Final pre-submit re-validation — send the address the customer actually settled on,
          // so an out-of-radius address surfaces here, one call before `createOrder`.
          latitude: formValues.latitude,
          longitude: formValues.longitude,
          deliverySpeed,
          basketShopIds,
          forLater: true,
          deliverFrom,
        })

        replaceShopCart({
          shopId: validationResponse.item.shop.id,
          shopName: validationResponse.item.shop.name,
          items: [
            ...validationResponse.item.appliedItems.map((item) =>
              buildCartItemFromValidatedItem(validationResponse.item.shop.id, validationResponse.item.shop.name, item),
            ),
            ...cart.items.filter(isPhotoItem),
          ],
        })
        setShopSummaries((previous) => ({
          ...previous,
          [cart.shopId]: toCheckoutCartSummary(validationResponse.item),
        }))

        if (validationResponse.item.appliedItems.length === 0 && !cart.items.some(isPhotoItem)) {
          failed.push({ shopId: cart.shopId, shopName: cart.shopName, message: `Nothing from ${cart.shopName} is available any more.` })
          continue
        }

        if (validationResponse.item.invalidItems.length > 0 || validationResponse.item.outOfStockItems.length > 0) {
          failed.push({
            shopId: cart.shopId,
            shopName: cart.shopName,
            message: `${prefix}Some items are no longer available in the quantities you picked. Review the updated cart before placing your order.`,
          })
          continue
        }

        if (validationResponse.item.changedPriceItems.length > 0) {
          failed.push({
            shopId: cart.shopId,
            shopName: cart.shopName,
            message: `${prefix}Prices changed for one or more items. Your cart has been refreshed with the latest prices — please review the updated total and place your order again.`,
          })
          continue
        }

        // Bug found via live testing 2026-08-19: the delivery fee / weather surcharge part of the
        // total depends on the address and can change between the page-load validation and this
        // submit-time call. If the freshly validated total differs from what was on screen, stop
        // and make the customer review it (the refreshed summary is already shown) rather than
        // silently placing an order at a total they never saw.
        if (previouslyDisplayedTotal !== null && previouslyDisplayedTotal !== validationResponse.item.summary.totalAmount) {
          failed.push({
            shopId: cart.shopId,
            shopName: cart.shopName,
            message: `${prefix}Your delivery fee or total changed since this page loaded — your order summary has been refreshed. Please review it and place your order again.`,
          })
          continue
        }

        // Belt-and-braces: the backend refuses this on `POST /orders` too.
        const justClosed = deliverFrom ? null : closedNoteOf(validationResponse.item.shop)
        if (justClosed) {
          failed.push({
            shopId: cart.shopId,
            shopName: cart.shopName,
            message: `${cart.shopName} has just closed (${justClosed}). Check the delivery time and place the order again.`,
          })
          setValidationRound((round) => round + 1)
          continue
        }

        const checkoutRequestId = useCartStore.getState().carts[cart.shopId]?.checkoutRequestId ?? newCheckoutGroupId()
        useCartStore.getState().setCheckoutRequestId(cart.shopId, checkoutRequestId)
        const response = await placeOrder({
          checkoutRequestId,
          shopId: validationResponse.item.shop.id,
          addressId: formValues.addressId,
          customerName: formValues.customerName,
          customerPhone: formValues.customerPhone,
          customerEmail: formValues.customerEmail,
          deliveryAddressLine1: formValues.deliveryAddressLine1,
          deliveryAddressLine2: formValues.deliveryAddressLine2,
          country: formValues.country,
          state: formValues.state,
          city: formValues.city,
          area: formValues.area,
          pincode: formValues.pincode,
          landmark: formValues.landmark,
          latitude: formValues.latitude,
          longitude: formValues.longitude,
          notes: formValues.notes,
          ifMissing: formValues.ifMissing,
          paysWith: formValues.paymentMethod === 'COD' ? formValues.paysWith : null,
          deliverFrom: deliverFrom ?? null,
          paymentMethod: formValues.paymentMethod,
          // COUPONS DISABLED 2026-09-26 (owner): no coupon is sent (the server ignores one anyway).
          couponCode: '',
          useLoyaltyPoints: cart.shopId === offerShopId ? formValues.useLoyaltyPoints : 0,
          // The server re-derives the shared delivery from these ids and charges this order its
          // share — the number the validate call above just confirmed. Same speed, and the SAME
          // group id on every shop's order of this checkout so they can go on one trip.
          basketShopIds,
          deliverySpeed,
          checkoutGroupId,
          photoItems: toPhotoItemPayload(cart.items),
          items: validationResponse.item.appliedItems.map((item) => ({
            productId: item.productId,
            variantId: item.variantId,
            shopId: validationResponse.item.shop.id,
            quantity: item.quantity,
            // Lock in the price this exact submit-time `validateCart` call just confirmed, so
            // `POST /orders`'s own price-change check has something to compare against.
            // `expectedPrice` is optional-but-not-nullable server-side, so coerce null away.
            expectedPrice: item.price ?? undefined,
            expectedMrp: item.mrp,
          })),
        })

        if (user?.role !== 'CUSTOMER') {
          addGuestOrderId(response.item.id)
        }

        // The server answers a repeated request ID with the original order, so check this too.
        settlePlacedShop(cart.shopId, cart.shopName, response.item)
      } catch (error) {
        if (axios.isAxiosError(error) && error.response?.data?.details?.code === 'SHOP_REFUSED_ORDER') {
          useCartStore.getState().setCheckoutRequestId(cart.shopId, undefined)
        }
        if (isTimeGone(error)) setValidationRound((round) => round + 1)
        const shopNotOpenInfo = getShopNotOpenTodayErrorInfo(error)
        const serviceAreaInfo = getServiceAreaErrorInfo(error)
        const message = shopNotOpenInfo
          ? formatShopNotOpenTodayMessage(shopNotOpenInfo)
          : serviceAreaInfo
            ? formatServiceAreaMessage(serviceAreaInfo)
            : axios.isAxiosError(error)
              ? getApiErrorMessage(error, 'Unable to place order.')
              : error instanceof OrderAnswerLostError
                ? error.message
                : 'Unable to place order.'
        if (serviceAreaInfo && !multiShop) {
          setServiceAreaMessage(message)
        }
        failed.push({ shopId: cart.shopId, shopName: cart.shopName, message: serviceAreaInfo && !multiShop ? '' : `${prefix}${message}` })
      }
    }

    const allPlaced = [...placedOrders, ...succeeded]
    setPlacedOrders(allPlaced)
    setIsSubmitting(false)

    if (failed.length === 0 && allPlaced.length > 0) {
      finalizeCheckout(allPlaced)
      return
    }

    if (recoverOnly && allPlaced.length === 0 && failed.length === 0) {
      setSubmitError('No previous order was found. Review your checkout before placing a new order.')
      return
    }

    if (allPlaced.length === 0 && failed.length === 1) {
      // A plain single-shop checkout that failed keeps the familiar one-line banner.
      if (failed[0]!.message) setSubmitError(failed[0]!.message)
      return
    }

    setFailedOrders(failed)
  }

  if (user && !user.isVerified) {
    return (
      <div className="space-y-8">
        <PageHeader
          eyebrow="Checkout"
          title="Verify your email to continue."
          description="For order confirmations and delivery updates to reach you reliably, verify your email address before placing an order."
        />

        <article className="rounded-[1.75rem] border border-amber-200 bg-amber-50/90 p-8 text-center shadow-[0_20px_70px_-45px_rgba(17,33,23,0.45)]">
          <p className="text-sm leading-7 text-amber-900">
            Your account isn&apos;t verified yet. It only takes a minute — we&apos;ll send a
            6-digit code to your email.
          </p>
          <Link
            className="mt-6 inline-flex rounded-full bg-amber-900 px-5 py-3 text-sm font-semibold text-white transition hover:bg-amber-800"
            to="/verify-email?redirect=/checkout"
          >
            Verify email now
          </Link>
        </article>
      </div>
    )
  }

  if (!hasItems && placedOrders.length === 0) {
    return (
      <div className="space-y-8">
        <PageHeader
          eyebrow="Checkout"
          title="Your cart is empty."
          description="Add products from a shop before moving into checkout."
        />

        <article className="rounded-[1.75rem] border border-white/80 bg-white/90 p-8 text-center shadow-[0_20px_70px_-45px_rgba(17,33,23,0.45)]">
          <p className="text-sm leading-7 text-slate-600">
            {submitError ?? validationMessage ?? 'Add items to your cart to place an order.'}
          </p>
          <Link
            className="mt-6 inline-flex rounded-full bg-nearkart-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-nearkart-700"
            to="/cart"
          >
            Go to cart
          </Link>
        </article>
      </div>
    )
  }

  // The first two steps (who, where) are always there; the others depend on the basket.
  let step = 2
  const nextStep = () => ++step

  return (
    <div className="space-y-12">
      <PageHeader
        eyebrow="Checkout"
        title="Finalize your order"
        description="Enter your delivery details and choose a payment method to complete your purchase."
      />

      {/* Each of these banners mounts/unmounts independently as validation state changes (a new
          service-area rejection, a shop closing mid-session, a live cart refresh, a submit
          failure) — AnimatePresence lets each one animate in/out instead of just popping,
          collapsing to an instant show/hide under prefers-reduced-motion. `initial={false}` skips
          replaying entrance motion for whichever of these already happen to be visible on the
          very first render, since the page-level `PageTransition` already covers that mount. */}
      <AnimatePresence initial={false}>
        {serviceAreaMessage ? (
          <motion.section
            animate={{ opacity: 1, height: 'auto', y: 0 }}
            className="overflow-hidden rounded-[1.75rem] border border-rose-200 bg-rose-50/90 p-6 text-sm text-rose-800"
            exit={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, height: 0, y: -8 }}
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, height: 0, y: -8 }}
            key="service-area-message"
            transition={{ duration: prefersReducedMotion ? 0 : 0.3, ease: [0.16, 1, 0.3, 1] }}
          >
            <p className="font-semibold text-rose-900">This shop can&apos;t deliver here.</p>
            <p className="mt-1">{serviceAreaMessage}</p>
            <div className="mt-4 flex flex-wrap gap-3">
              <Link
                className="inline-flex rounded-full border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-700 transition hover:bg-rose-50"
                to="/dashboard/customer/addresses"
              >
                Update delivery address
              </Link>
              <Link
                className="inline-flex rounded-full border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-700 transition hover:bg-rose-50"
                to="/shops"
              >
                Browse other shops
              </Link>
            </div>
          </motion.section>
        ) : null}

        {shutShop ? (
          <motion.section
            animate={{ opacity: 1, height: 'auto', y: 0 }}
            className="overflow-hidden rounded-[1.75rem] border border-amber-200 bg-amber-50/90 p-6 text-sm text-amber-900"
            exit={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, height: 0, y: -8 }}
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, height: 0, y: -8 }}
            key="shop-not-open-message"
            transition={{ duration: prefersReducedMotion ? 0 : 0.3, ease: [0.16, 1, 0.3, 1] }}
          >
            <p className="font-semibold">
              {carts.length > 1
                ? `${shutShop.shopName} can't take orders right now. Remove it from your basket to order from the other shops.`
                : "This shop can't take orders right now."}
            </p>
            <p className="mt-1">{shopSummaries[shutShop.shopId]!.closedNote}</p>
            <div className="mt-4">
              <Link
                className="inline-flex rounded-full border border-amber-300 bg-white px-4 py-2 text-sm font-semibold text-amber-800 transition hover:bg-amber-50"
                to="/shops"
              >
                Browse other shops
              </Link>
            </div>
          </motion.section>
        ) : null}

        {validationMessage ? (
          <motion.section
            animate={{ opacity: 1, height: 'auto', y: 0 }}
            className="overflow-hidden rounded-2xl border border-sun-100 bg-sun-50/50 p-4 text-sm text-sun-700"
            exit={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, height: 0, y: -8 }}
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, height: 0, y: -8 }}
            key="validation-message"
            transition={{ duration: prefersReducedMotion ? 0 : 0.3, ease: [0.16, 1, 0.3, 1] }}
          >
            {validationMessage}
          </motion.section>
        ) : null}

        {submitError ? (
          <motion.section
            animate={{ opacity: 1, height: 'auto', y: 0 }}
            className="overflow-hidden rounded-2xl border border-accent-100 bg-accent-50/60 p-4 text-sm text-accent-700"
            exit={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, height: 0, y: -8 }}
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, height: 0, y: -8 }}
            key="submit-error"
            transition={{ duration: prefersReducedMotion ? 0 : 0.3, ease: [0.16, 1, 0.3, 1] }}
          >
            {submitError}
          </motion.section>
        ) : null}

        {placedOrders.length > 0 || failedOrders.length > 0 ? (
          <motion.section
            animate={{ opacity: 1, height: 'auto', y: 0 }}
            className="overflow-hidden rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-sm text-amber-900"
            data-testid="basket-partial-result"
            exit={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, height: 0, y: -8 }}
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, height: 0, y: -8 }}
            key="basket-partial-result"
            transition={{ duration: prefersReducedMotion ? 0 : 0.3, ease: [0.16, 1, 0.3, 1] }}
          >
            {placedOrders.length > 0 ? (
              <p className="font-semibold">
                Placed: {placedOrders.map((entry) => `${entry.shopName} (#${entry.order.orderNumber})`).join(', ')} — these
                won&apos;t be placed again.
              </p>
            ) : null}
            {failedOrders.length > 0 ? (
              <ul className="mt-2 space-y-2">
                {failedOrders.map((entry) => (
                  <li key={entry.shopId} className="flex flex-wrap items-center justify-between gap-2">
                    <span>{entry.message || `${entry.shopName}: could not be placed.`}</span>
                    <button
                      className="rounded-full border border-amber-300 bg-white px-3 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-50"
                      onClick={() => abandonShop(entry.shopId)}
                      type="button"
                    >
                      Remove {entry.shopName}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {failedOrders.length > 0 ? (
              <p className="mt-2 text-xs">Fix the above and press &quot;Place My Order&quot; again to retry just those shops.</p>
            ) : placedOrders.length > 0 ? (
              <button
                className="mt-2 rounded-full bg-ink-900 px-4 py-2 text-xs font-semibold text-white"
                onClick={() => finalizeCheckout(placedOrders)}
                type="button"
              >
                View placed orders
              </button>
            ) : null}
          </motion.section>
        ) : null}
      </AnimatePresence>

      <div className="grid gap-12 lg:grid-cols-[1fr_350px]">
        <form
          className="space-y-8"
          id="checkout-form"
          onSubmit={handleSubmit}
        >
          {/* Section 1: Identity */}
          <div className="rounded-[2.5rem] border border-ink-100 bg-white p-8 sm:p-10 shadow-sm">
            <div className="mb-8 flex items-center gap-4">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-ink-900 text-sm font-bold text-white">1</div>
              <h3 className="font-display text-xl font-bold text-ink-900">Your Identity</h3>
            </div>

            <div className="grid gap-6 sm:grid-cols-2">
              <label className="space-y-2">
                <span className="text-xs font-bold uppercase tracking-wider text-ink-400">Full Name</span>
                <input
                  className="w-full rounded-2xl border border-ink-100 bg-ink-50/30 px-5 py-3.5 text-sm font-medium text-ink-900 outline-none transition focus:border-nearkart-200 focus:bg-white focus:ring-4 focus:ring-nearkart-50"
                  onChange={(event) => updateField('customerName', event.target.value)}
                  placeholder="John Doe"
                  value={formValues.customerName}
                />
                {fieldErrors.customerName && <p className="text-xs font-medium text-rose-500">{fieldErrors.customerName}</p>}
              </label>
              <label className="space-y-2">
                <span className="text-xs font-bold uppercase tracking-wider text-ink-400">Phone Number</span>
                <input
                  className="w-full rounded-2xl border border-ink-100 bg-ink-50/30 px-5 py-3.5 text-sm font-medium text-ink-900 outline-none transition focus:border-nearkart-200 focus:bg-white focus:ring-4 focus:ring-nearkart-50"
                  onChange={(event) => updateField('customerPhone', event.target.value)}
                  placeholder="+91 00000 00000"
                  value={formValues.customerPhone}
                />
                {fieldErrors.customerPhone && <p className="text-xs font-medium text-rose-500">{fieldErrors.customerPhone}</p>}
              </label>
              <label className="space-y-2 sm:col-span-2">
                <span className="text-xs font-bold uppercase tracking-wider text-ink-400">Email Address (Optional)</span>
                <input
                  className="w-full rounded-2xl border border-ink-100 bg-ink-50/30 px-5 py-3.5 text-sm font-medium text-ink-900 outline-none transition focus:border-nearkart-200 focus:bg-white focus:ring-4 focus:ring-nearkart-50"
                  onChange={(event) => updateField('customerEmail', event.target.value)}
                  placeholder="john@example.com"
                  type="email"
                  value={formValues.customerEmail}
                />
              </label>
            </div>
          </div>

          {/* Section 2: Delivery */}
          <div className="rounded-[2.5rem] border border-ink-100 bg-white p-8 sm:p-10 shadow-sm">
            <div className="mb-8 flex items-center justify-between">
              <div className="flex items-center gap-4">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-ink-900 text-sm font-bold text-white">2</div>
                <h3 className="font-display text-xl font-bold text-ink-900">Delivery Address</h3>
              </div>
              {savedAddresses.length > 0 && (
                <div className="hidden sm:block">
                  <select
                    className="rounded-xl border border-ink-100 bg-ink-50 px-4 py-2 text-xs font-bold text-ink-700 outline-none transition focus:border-nearkart-200"
                    onChange={(event) => {
                      const selectedAddress = savedAddresses.find(
                        (address) => address.id === event.target.value,
                      )
                      updateField('addressId', event.target.value)
                      if (selectedAddress) {
                        // The city below is overwritten outright, so the country/state that scope
                        // its dropdown follow the picked address too — leaving a previous state
                        // selected would render an empty City select next to a real city.
                        const derivedRegion = deriveCountryAndStateForCity(selectedAddress.city)

                        setFormValues((currentState) => ({
                          ...currentState,
                          addressId: selectedAddress.id,
                          customerName: currentState.customerName || selectedAddress.fullName,
                          customerPhone: currentState.customerPhone || selectedAddress.phone,
                          deliveryAddressLine1: selectedAddress.line1,
                          deliveryAddressLine2: selectedAddress.line2 || '',
                          country: derivedRegion?.country || currentState.country || '',
                          state: derivedRegion?.state || currentState.state || '',
                          city: selectedAddress.city,
                          area: selectedAddress.area || '',
                          pincode: selectedAddress.pincode,
                          landmark: selectedAddress.landmark || '',
                          latitude: selectedAddress.latitude,
                          longitude: selectedAddress.longitude,
                        }))
                      }
                    }}
                    value={formValues.addressId}
                  >
                    <option value="">Use a saved address</option>
                    {savedAddresses.map((address) => (
                      <option key={address.id} value={address.id}>
                        {address.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="mb-6">
              <AddressMapPicker
                latitude={formValues.latitude}
                longitude={formValues.longitude}
                onLocationChange={handleLocationChange}
              />
              {formValues.addressId && (formValues.latitude === null || formValues.longitude === null) ? (
                <p className="mt-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900">
                  This saved address has no map pin, so we can&apos;t check that the shop delivers there.
                  Drop the pin on the map above, or{' '}
                  <Link className="font-bold underline" to="/dashboard/customer/addresses">
                    set it in your saved addresses
                  </Link>
                  .
                </p>
              ) : fieldErrors.latitude ? (
                <p className="mt-3 text-xs font-medium text-rose-500">{fieldErrors.latitude}</p>
              ) : null}
            </div>

            <div className="grid gap-6 sm:grid-cols-2">
              <label className="space-y-2 sm:col-span-2">
                <span className="text-xs font-bold uppercase tracking-wider text-ink-400">Address Line 1</span>
                <input
                  className="w-full rounded-2xl border border-ink-100 bg-ink-50/30 px-5 py-3.5 text-sm font-medium text-ink-900 outline-none transition focus:border-nearkart-200 focus:bg-white focus:ring-4 focus:ring-nearkart-50"
                  onChange={(event) => updateField('deliveryAddressLine1', event.target.value)}
                  placeholder="Street name, house/flat number"
                  value={formValues.deliveryAddressLine1}
                />
                {fieldErrors.deliveryAddressLine1 && <p className="text-xs font-medium text-rose-500">{fieldErrors.deliveryAddressLine1}</p>}
              </label>
              <label className="space-y-2 sm:col-span-2">
                <span className="text-xs font-bold uppercase tracking-wider text-ink-400">Address Line 2 (Optional)</span>
                <input
                  className="w-full rounded-2xl border border-ink-100 bg-ink-50/30 px-5 py-3.5 text-sm font-medium text-ink-900 outline-none transition focus:border-nearkart-200 focus:bg-white focus:ring-4 focus:ring-nearkart-50"
                  onChange={(event) => updateField('deliveryAddressLine2', event.target.value)}
                  placeholder="Apartment, suite, unit, etc."
                  value={formValues.deliveryAddressLine2}
                />
              </label>
              <label className="space-y-2">
                <span className="text-xs font-bold uppercase tracking-wider text-ink-400">Country</span>
                <select
                  className="w-full rounded-2xl border border-ink-100 bg-ink-50/30 px-5 py-3.5 text-sm font-medium text-ink-900 outline-none transition focus:border-nearkart-200 focus:bg-white focus:ring-4 focus:ring-nearkart-50"
                  onChange={(event) => {
                    updateField('country', event.target.value)
                    updateField('state', '')
                    updateField('city', '')
                  }}
                  value={formValues.country}
                >
                  <option value="">Select a country</option>
                  {Country.getAllCountries().map((c) => (
                    <option key={c.isoCode} value={c.isoCode}>
                      {c.name}
                    </option>
                  ))}
                </select>
                {fieldErrors.country && <p className="text-xs font-medium text-rose-500">{fieldErrors.country}</p>}
              </label>
              <label className="space-y-2">
                <span className="text-xs font-bold uppercase tracking-wider text-ink-400">State</span>
                <select
                  className="w-full rounded-2xl border border-ink-100 bg-ink-50/30 px-5 py-3.5 text-sm font-medium text-ink-900 outline-none transition focus:border-nearkart-200 focus:bg-white focus:ring-4 focus:ring-nearkart-50"
                  onChange={(event) => {
                    updateField('state', event.target.value)
                    updateField('city', '')
                  }}
                  value={formValues.state}
                  disabled={!formValues.country}
                >
                  <option value="">Select a state</option>
                  {formValues.country && State.getStatesOfCountry(formValues.country).map((s) => (
                    <option key={s.isoCode} value={s.isoCode}>
                      {s.name}
                    </option>
                  ))}
                </select>
                {fieldErrors.state && <p className="text-xs font-medium text-rose-500">{fieldErrors.state}</p>}
              </label>
              <label className="space-y-2">
                <span className="text-xs font-bold uppercase tracking-wider text-ink-400">City</span>
                <select
                  className="w-full rounded-2xl border border-ink-100 bg-ink-50/30 px-5 py-3.5 text-sm font-medium text-ink-900 outline-none transition focus:border-nearkart-200 focus:bg-white focus:ring-4 focus:ring-nearkart-50"
                  onChange={(event) => updateField('city', event.target.value)}
                  value={formValues.city}
                  disabled={!formValues.state}
                >
                  <option value="">Select a city</option>
                  {formValues.country && formValues.state && City.getCitiesOfState(formValues.country, formValues.state).map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
                {fieldErrors.city && <p className="text-xs font-medium text-rose-500">{fieldErrors.city}</p>}
              </label>
              <label className="space-y-2">
                <span className="text-xs font-bold uppercase tracking-wider text-ink-400">Pincode</span>
                <input
                  className="w-full rounded-2xl border border-ink-100 bg-ink-50/30 px-5 py-3.5 text-sm font-medium text-ink-900 outline-none transition focus:border-nearkart-200 focus:bg-white focus:ring-4 focus:ring-nearkart-50"
                  onChange={(event) => updateField('pincode', event.target.value)}
                  value={formValues.pincode}
                />
              </label>
              <label className="space-y-2">
                <span className="text-xs font-bold uppercase tracking-wider text-ink-400">Landmark</span>
                <input
                  className="w-full rounded-2xl border border-ink-100 bg-ink-50/30 px-5 py-3.5 text-sm font-medium text-ink-900 outline-none transition focus:border-nearkart-200 focus:bg-white focus:ring-4 focus:ring-nearkart-50"
                  onChange={(event) => updateField('landmark', event.target.value)}
                  placeholder="Near big hospital..."
                  value={formValues.landmark}
                />
              </label>
              <label className="space-y-2">
                <span className="text-xs font-bold uppercase tracking-wider text-ink-400">Notes for delivery</span>
                <input
                  className="w-full rounded-2xl border border-ink-100 bg-ink-50/30 px-5 py-3.5 text-sm font-medium text-ink-900 outline-none transition focus:border-nearkart-200 focus:bg-white focus:ring-4 focus:ring-nearkart-50"
                  onChange={(event) => updateField('notes', event.target.value)}
                  placeholder="Ring twice, etc."
                  maxLength={1000}
                  value={formValues.notes}
                />
              </label>
              <div aria-label="Quick notes for the driver" className="flex flex-wrap gap-2 sm:col-span-2" role="group">
                {QUICK_DELIVERY_NOTES.map((note) => {
                  const isOn = hasDeliveryNote(formValues.notes, note)
                  return (
                    <button
                      aria-pressed={isOn}
                      className={`min-h-10 rounded-full border px-4 py-2 text-sm font-semibold transition ${isOn ? 'border-nearkart-600 bg-nearkart-50 text-nearkart-800' : 'border-ink-200 bg-white text-ink-600 hover:border-nearkart-300'}`}
                      key={note}
                      onClick={() => updateField('notes', toggleDeliveryNote(formValues.notes, note))}
                      type="button"
                    >
                      {note}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {slots.length > 0 || notNow ? (
            <div className="rounded-[2.5rem] border border-ink-100 bg-white p-8 sm:p-10 shadow-sm" data-testid="delivery-time">
              <div className="mb-8 flex items-center gap-4">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-ink-900 text-sm font-bold text-white">{nextStep()}</div>
                <h3 className="font-display text-xl font-bold text-ink-900">When do you want it?</h3>
              </div>
              <DeliveryTimeSection
                disabled={isSubmitting}
                notNow={notNow}
                onChange={setWantedFrom}
                slots={slots}
                value={deliverFrom ?? wantedFrom}
              />
            </div>
          ) : null}

          {/* Delivery speed — only when Saver is available for this shop + address. */}
          {saverOffered || deliverySpeed === 'SAVER' ? (
            <div className="rounded-[2.5rem] border border-ink-100 bg-white p-8 sm:p-10 shadow-sm">
              <div className="mb-8 flex items-center gap-4">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-ink-900 text-sm font-bold text-white">{nextStep()}</div>
                <h3 className="font-display text-xl font-bold text-ink-900">Delivery Speed</h3>
              </div>

              <div className="grid gap-4 sm:grid-cols-2" role="radiogroup" aria-label="Delivery speed">
                {(['STANDARD', 'SAVER'] as const).map((speed) => {
                  const selected = deliverySpeed === speed
                  const isSaver = speed === 'SAVER'
                  return (
                    <button
                      key={speed}
                      aria-checked={selected}
                      className={`flex flex-col items-start gap-1 rounded-3xl border-2 p-5 text-left transition-all disabled:cursor-not-allowed disabled:opacity-60 ${selected
                        ? 'border-nearkart-500 bg-nearkart-50 shadow-sm'
                        : 'border-ink-100 bg-white hover:border-ink-200 hover:bg-ink-50/50'
                        }`}
                      disabled={isSubmitting}
                      onClick={() => setDeliverySpeed(speed)}
                      role="radio"
                      type="button"
                    >
                      <span className={`text-sm font-bold ${selected ? 'text-nearkart-700' : 'text-ink-900'}`}>
                        {isSaver ? (
                          <>
                            Saver · <span className="text-emerald-600">save {formatCurrency(cartSummary?.saverDiscount ?? 0)}</span>
                          </>
                        ) : (
                          'Standard'
                        )}
                      </span>
                      <span className="text-xs font-medium leading-relaxed text-ink-500">
                        {isSaver
                          ? `Cheaper.${chosenSlot ? '' : ' May take about 10 min longer.'} Your driver may carry other orders on the way.`
                          : 'Delivered at the usual speed.'}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          ) : null}

          {/* With one single thing in the basket there is no "rest" to send. */}
          {items.length > 1 || items.some((item) => item.quantity > 1) ? (
            <div className="rounded-[2.5rem] border border-ink-100 bg-white p-8 sm:p-10 shadow-sm" data-testid="if-missing">
              <div className="mb-8 flex items-center gap-4">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-ink-900 text-sm font-bold text-white">{nextStep()}</div>
                <h3 className="font-display text-xl font-bold text-ink-900">If something is not available</h3>
              </div>
              <OptionChips
                disabled={isSubmitting}
                hint={
                  formValues.ifMissing === 'SEND_REST'
                    ? 'You get what the shop has and pay only for that. If more than half is missing, we still ask you.'
                    : 'The shop waits for your answer. Your order is cancelled if you do not answer in time.'
                }
                label="What should the shop do?"
                onChange={(value) => updateField('ifMissing', value)}
                options={IF_MISSING_OPTIONS}
                value={formValues.ifMissing}
              />
            </div>
          ) : null}

          <div className="rounded-[2.5rem] border border-ink-100 bg-white p-8 sm:p-10 shadow-sm">
            <div className="mb-8 flex items-center gap-4">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-ink-900 text-sm font-bold text-white">
                {nextStep()}
              </div>
              <h3 className="font-display text-xl font-bold text-ink-900">Payment Method</h3>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              {/* ONLINE PAYMENT DISABLED 2026-09-26 (owner): no payment gateway yet — was ['COD', 'ONLINE']; Pay on
                  pickup removed (delivery-only). Add 'ONLINE' back once a gateway is integrated. */}
              {(['COD'] as const).map((method) => (
                <button
                  key={method}
                  className={`flex flex-col items-center justify-center gap-3 rounded-3xl border-2 p-6 transition-all ${formValues.paymentMethod === method
                    ? 'border-nearkart-500 bg-nearkart-50 shadow-sm'
                    : 'border-ink-100 bg-white hover:border-ink-200 hover:bg-ink-50/50'
                    }`}
                  onClick={() => updateField('paymentMethod', method)}
                  type="button"
                >
                  <span className="text-2xl">
                    {method === 'COD' ? '💵' : method === 'ONLINE' ? '💳' : '🏪'}
                  </span>
                  <span className="text-xs font-bold text-ink-900">
                    {method === 'COD' ? 'Cash on Delivery' : method === 'ONLINE' ? 'Online' : 'Pay on Pickup'}
                  </span>
                </button>
              ))}
            </div>
            {formValues.paymentMethod === 'COD' ? (
              <div className="mt-6">
                <OptionChips
                  disabled={isSubmitting}
                  hint={formValues.paysWith ? `Your driver brings change for ₹${formValues.paysWith} notes.` : undefined}
                  label="Do you need change?"
                  onChange={(value) => updateField('paysWith', value)}
                  options={CHANGE_OPTIONS}
                  value={formValues.paysWith}
                />
              </div>
            ) : null}
          </div>
        </form>

        <aside className="relative">
          <div className="sticky top-28 space-y-6">
            <article className="overflow-hidden rounded-[2.5rem] border border-ink-100 bg-white shadow-glass">
              <div className="border-b border-ink-50 bg-ink-50/30 px-8 py-6">
                <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-nearkart-600">
                  Order Summary
                </p>
                <h2 className="mt-1 font-display text-2xl font-bold text-ink-900">
                  {cartCount} {cartCount === 1 ? 'item' : 'items'}
                </h2>
              </div>

              <div className="space-y-6 p-8">
                <div className="space-y-3">
                  {carts.map((cart) => {
                    const summary = shopSummaries[cart.shopId]
                    return (
                      <div key={cart.shopId} className="text-sm" data-testid="checkout-shop-line">
                        <div className="flex justify-between">
                          <span className="text-ink-400">{carts.length > 1 ? cart.shopName : 'Shop'}</span>
                          <span className="font-bold text-ink-900">
                            {carts.length > 1
                              ? formatCurrency(cart.items.reduce((sum, item) => sum + item.price * item.quantity, 0))
                              : cart.shopName}
                          </span>
                        </div>
                        {carts.length > 1 && summary ? (
                          <p className="mt-0.5 text-[11px] text-ink-400">
                            Delivery {summary.deliveryFee > 0 ? formatCurrency(summary.deliveryFee) : 'free'}
                            {summary.deliveryCluster && summary.deliveryCluster.shopIds.length > 1
                              ? ` · shares one trip (${summary.deliveryCluster.routeKm} km) with ${summary.deliveryCluster.shopIds.length - 1} other shop${summary.deliveryCluster.shopIds.length > 2 ? 's' : ''}`
                              : ''}
                          </p>
                        ) : null}
                      </div>
                    )
                  })}
                  {chosenSlot ? (
                    <div className="flex justify-between gap-3 text-sm">
                      <span className="text-ink-400">Delivery</span>
                      <span className="text-right font-bold text-ink-900">
                        {capitalize(windowText({ deliverFrom: chosenSlot.from, deliverUntil: chosenSlot.until }) ?? '')}
                      </span>
                    </div>
                  ) : null}
                  <div className="flex justify-between text-sm">
                    <span className="text-ink-400">Subtotal</span>
                    <span className="font-bold text-ink-900">{formatCurrency(subtotal)}</span>
                  </div>
                  {items.some(isPhotoItem) ? (
                    <div className="space-y-3 rounded-2xl bg-amber-50 p-3" data-testid="checkout-photo-note">
                      {items.filter(isPhotoItem).map((item) => (
                        <div key={item.productId} className="flex items-center gap-3">
                          <img alt="" className="h-11 w-11 shrink-0 rounded-xl object-cover" src={item.photo?.urls[0]} />
                          <span className="min-w-0 flex-1 truncate text-sm font-bold text-ink-900">
                            {item.quantity} × {item.name}
                          </span>
                          <span className="shrink-0 text-xs font-bold text-amber-800">Shop sets price</span>
                        </div>
                      ))}
                      <p className="text-xs font-semibold text-amber-800">
                        Not in this total. Nothing is added until you accept the shop’s price.
                      </p>
                    </div>
                  ) : null}
                  <div className="flex justify-between text-sm">
                    <span className="text-ink-400">
                      {cartSummary?.deliverySpeed === 'SAVER' ? 'Delivery Fee · Saver' : 'Delivery Fee'}
                    </span>
                    <span className="inline-flex overflow-hidden font-bold text-ink-900">
                      <motion.span
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        initial={prefersReducedMotion ? false : { opacity: 0, y: -6, scale: 0.92 }}
                        key={cartSummary ? cartSummary.deliveryFee : 'delivery-fee-loading'}
                        transition={{ duration: prefersReducedMotion ? 0 : 0.25, ease: [0.16, 1, 0.3, 1] }}
                      >
                        {cartSummary
                          ? cartSummary.deliveryFee > 0
                            ? formatCurrency(cartSummary.deliveryFee)
                            : 'Free'
                          : 'Calculating...'}
                      </motion.span>
                    </span>
                  </div>
                  {/* Informational — already taken off the delivery fee above. */}
                  {saverAppliedSaving > 0 ? (
                    <div className="flex justify-between text-sm">
                      <span className="text-emerald-600">Saver saving (included)</span>
                      <span className="font-bold text-emerald-600">−{formatCurrency(saverAppliedSaving)}</span>
                    </div>
                  ) : null}
                  {cartSummary && cartSummary.weatherSurchargeFee > 0 ? (
                    <div className="flex justify-between text-sm">
                      <span className="text-ink-400">
                        {formatWeatherSurchargeLabel(cartSummary.weatherCondition)}
                      </span>
                      <span className="inline-flex overflow-hidden font-bold text-ink-900">
                        <motion.span
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          initial={prefersReducedMotion ? false : { opacity: 0, y: -6, scale: 0.92 }}
                          key={cartSummary.weatherSurchargeFee}
                          transition={{ duration: prefersReducedMotion ? 0 : 0.25, ease: [0.16, 1, 0.3, 1] }}
                        >
                          {formatCurrency(cartSummary.weatherSurchargeFee)}
                        </motion.span>
                      </span>
                    </div>
                  ) : null}
                  {/* COUPONS DISABLED 2026-09-26 (owner): coupons are off for now — uncomment to bring back.
                  {couponPreview ? (
                    <div className="flex justify-between text-sm">
                      <span className="text-emerald-600">
                        Coupon ({formValues.couponCode})
                      </span>
                      <span className="inline-flex overflow-hidden font-bold text-emerald-600">
                        <motion.span
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          initial={prefersReducedMotion ? false : { opacity: 0, y: -6, scale: 0.92 }}
                          key={couponPreview.discountAmount}
                          transition={{ duration: prefersReducedMotion ? 0 : 0.25, ease: [0.16, 1, 0.3, 1] }}
                        >
                          -{formatCurrency(couponPreview.discountAmount)}
                        </motion.span>
                      </span>
                    </div>
                  ) : null} */}
                  {/* LOYALTY DISABLED 2026-09-26 (owner): rewards are off for now — uncomment to bring back.
                  {loyaltyDiscountAmount > 0 ? (
                    <div className="flex justify-between text-sm">
                      <span className="text-amber-600">
                        Loyalty points ({formValues.useLoyaltyPoints})
                      </span>
                      <span className="inline-flex overflow-hidden font-bold text-amber-600">
                        <motion.span
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          initial={prefersReducedMotion ? false : { opacity: 0, y: -6, scale: 0.92 }}
                          key={loyaltyDiscountAmount}
                          transition={{ duration: prefersReducedMotion ? 0 : 0.25, ease: [0.16, 1, 0.3, 1] }}
                        >
                          -{formatCurrency(loyaltyDiscountAmount)}
                        </motion.span>
                      </span>
                    </div>
                  ) : null} */}
                </div>

                {/* COUPONS DISABLED 2026-09-26 (owner): coupons are off for now — uncomment to bring back.
                <div className="space-y-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-ink-400">
                    Coupon code
                  </span>
                  {couponPreview ? (
                    <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                      <div>
                        <p className="text-sm font-bold text-emerald-700">{formValues.couponCode} applied</p>
                        {couponPreview.description ? (
                          <p className="text-xs text-emerald-600">{couponPreview.description}</p>
                        ) : null}
                      </div>
                      <button
                        className="text-xs font-bold text-emerald-700 underline underline-offset-2 hover:text-emerald-800"
                        onClick={handleRemoveCoupon}
                        type="button"
                      >
                        Remove
                      </button>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <input
                        className="w-full rounded-xl border border-ink-100 bg-ink-50/30 px-4 py-2.5 text-sm font-medium uppercase text-ink-900 outline-none transition focus:border-nearkart-200 focus:bg-white focus:ring-4 focus:ring-nearkart-50"
                        onChange={(event) => {
                          setCouponInput(event.target.value.toUpperCase())
                          setCouponError(null)
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault()
                            void handleApplyCoupon()
                          }
                        }}
                        placeholder="Enter code"
                        value={couponInput}
                      />
                      <button
                        className="shrink-0 rounded-xl border border-ink-200 bg-white px-4 py-2.5 text-xs font-bold text-ink-700 transition hover:bg-ink-50 disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={isApplyingCoupon || !couponInput.trim()}
                        onClick={() => void handleApplyCoupon()}
                        type="button"
                      >
                        {isApplyingCoupon ? 'Checking...' : 'Apply'}
                      </button>
                    </div>
                  )}
                  {couponError ? (
                    <p className="text-xs font-medium text-rose-500">{couponError}</p>
                  ) : null}
                </div> */}

                {/* LOYALTY DISABLED 2026-09-26 (owner): rewards are off for now — uncomment to bring back.
                {loyaltyBalance > 0 ? (
                  <div className="space-y-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-ink-400">
                      Loyalty points
                    </span>
                    {formValues.useLoyaltyPoints > 0 ? (
                      <div className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
                        <div>
                          <p className="text-sm font-bold text-amber-700">
                            {formValues.useLoyaltyPoints} points applied
                          </p>
                          <p className="text-xs text-amber-600">
                            -{formatCurrency(loyaltyDiscountAmount)} off this order
                          </p>
                        </div>
                        <button
                          className="text-xs font-bold text-amber-700 underline underline-offset-2 hover:text-amber-800"
                          onClick={handleRemoveLoyaltyPoints}
                          type="button"
                        >
                          Remove
                        </button>
                      </div>
                    ) : (
                      <div className="flex gap-2">
                        <input
                          className="w-full rounded-xl border border-ink-100 bg-ink-50/30 px-4 py-2.5 text-sm font-medium text-ink-900 outline-none transition focus:border-nearkart-200 focus:bg-white focus:ring-4 focus:ring-nearkart-50"
                          inputMode="numeric"
                          onChange={(event) => {
                            setLoyaltyInput(event.target.value.replace(/[^0-9]/g, ''))
                            setLoyaltyError(null)
                          }}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault()
                              handleApplyLoyaltyPoints()
                            }
                          }}
                          placeholder="Points to redeem"
                          value={loyaltyInput}
                        />
                        <button
                          className="shrink-0 rounded-xl border border-ink-200 bg-white px-4 py-2.5 text-xs font-bold text-ink-700 transition hover:bg-ink-50 disabled:cursor-not-allowed disabled:opacity-50"
                          disabled={!loyaltyInput.trim()}
                          onClick={handleApplyLoyaltyPoints}
                          type="button"
                        >
                          Apply
                        </button>
                      </div>
                    )}
                    {loyaltyError ? (
                      <p className="text-xs font-medium text-rose-500">{loyaltyError}</p>
                    ) : null}
                    {!loyaltyError && formValues.useLoyaltyPoints === 0 ? (
                      <p className="text-xs font-medium text-ink-400">
                        You have {loyaltyBalance} points available (up to {maxRedeemablePoints} can
                        be used on this order).
                      </p>
                    ) : null}
                  </div>
                ) : null} */}

                <div className="rounded-2xl bg-ink-900 p-6 text-white shadow-lg">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold">Total Estimate</span>
                    <span className="inline-flex overflow-hidden text-xl font-bold">
                      <motion.span
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        initial={prefersReducedMotion ? false : { opacity: 0, y: -8, scale: 0.9 }}
                        key={totalEstimate}
                        transition={{ duration: prefersReducedMotion ? 0 : 0.3, ease: [0.16, 1, 0.3, 1] }}
                      >
                        {formatCurrency(totalEstimate)}
                      </motion.span>
                    </span>
                  </div>
                  {!cartSummary && (
                    <p className="mt-3 text-[10px] font-medium opacity-60 leading-relaxed">
                      Delivery fee is confirmed after live cart validation, before you can place
                      the order.
                    </p>
                  )}
                  {/* COUPONS DISABLED 2026-09-26 (owner): coupons are off for now — uncomment to bring back.
                  {couponPreview && (
                    <p className="mt-3 text-[10px] font-medium opacity-60 leading-relaxed">
                      Coupon savings shown here are an estimate — the exact discount is confirmed
                      when your order is placed.
                    </p>
                  )} */}
                </div>

                <button
                  className="flex w-full h-14 items-center justify-center rounded-xl bg-nearkart-600 text-sm font-bold text-white shadow-md shadow-nearkart-600/20 transition hover:bg-nearkart-700 active:scale-95 disabled:grayscale disabled:opacity-50"
                  disabled={
                    isSubmitting ||
                    isValidatingCart ||
                    needsTime
                  }
                  form="checkout-form"
                  type="submit"
                >
                  {isSubmitting
                    ? 'Placing Order...'
                    : isValidatingCart
                      ? 'Validating...'
                      : chosenSlot
                        ? 'Order for later'
                        : 'Place My Order'}
                </button>
                {needsTime && cartSummary && !isValidatingCart ? (
                  <p className="text-center text-xs font-semibold leading-relaxed text-amber-800" role="alert">
                    {pause
                      ? `${pause.title}: no new orders until ${untilText(pause.endsAt)}. ${pause.message} Your cart stays as it is.`
                      : shutShop
                        ? `${shutShop.shopName} can't take orders right now.`
                        : wantedFrom
                          ? 'The time you chose is not available any more. Choose another one.'
                          : 'These shops have no delivery time in common. Remove one and order from it separately.'}
                  </p>
                ) : null}

                {user?.role === 'CUSTOMER' && carts.some((cart) => cart.checkoutRequestId) ? (
                  <button type="button" className="flex h-12 items-center justify-center rounded-xl border border-ink-100 bg-white text-sm font-bold text-ink-700" disabled={isSubmitting} onClick={() => void handleSubmit(undefined, true)}>
                    Check previous checkout
                  </button>
                ) : null}

                <Link
                  className="flex h-12 items-center justify-center rounded-xl border border-ink-100 bg-white text-sm font-bold text-ink-700 transition hover:bg-ink-50"
                  to="/cart"
                >
                  Edit Cart
                </Link>
              </div>
            </article>

            <div className="rounded-2xl border border-ink-100 bg-ink-50/50 p-4">
              <div className="flex gap-3">
                <span className="text-xl">🛡️</span>
                <p className="text-[10px] font-medium leading-relaxed text-ink-400">
                  Checkout is safe and secure. Your order goes directly to the shop.
                </p>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  )
}
