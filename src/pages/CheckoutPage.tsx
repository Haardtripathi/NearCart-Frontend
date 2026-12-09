import { useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Link, useNavigate } from 'react-router-dom'
import { Country, State, City } from 'country-state-city'

import { getCustomerAddresses, getCustomerLoyalty, getCustomerProfile /* , validateCoupon — COUPONS DISABLED 2026-09-26 (owner) */ } from '@/api/customer'
import { createOrder } from '@/api/orders'
import { validateCart } from '@/api/shops'
import { AddressMapPicker } from '@/components/location/AddressMapPicker'
import type { PickedLocation } from '@/components/location/AddressMapPicker'
import { PageHeader } from '@/components/PageHeader'
import { useAddressStore } from '@/store/addressStore'
import { useAuthStore } from '@/store/authStore'
import { useCartStore } from '@/store/cartStore'
import type { DeliverySpeed, PublicCartValidationResponse, ShopTodayStatus, ValidatedCartItem } from '@/types/api'
import type { Address } from '@/types/customer'
import type { CheckoutFormValues } from '@/types/order'
import { getApiErrorMessage } from '@/utils/api'
import { formatCurrency } from '@/utils/formatCurrency'
import { addGuestOrderId } from '@/utils/guestOrders'
import { formatServiceAreaMessage, getServiceAreaErrorInfo } from '@/utils/serviceArea'
import {
  formatShopNotOpenTodayMessage,
  getShopNotOpenTodayErrorInfo,
  getTodayStatusLabel,
  getTodayStatusMessage,
} from '@/utils/shopAvailability'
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
  paymentMethod: 'COD',
  couponCode: '',
  useLoyaltyPoints: 0,
}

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
    unitLabel: item.unitLabel ?? null,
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
  deliveryFee: number
  weatherSurchargeFee: number
  weatherCondition: string
  totalAmount: number
  todayStatus: ShopTodayStatus
  todayStatusReason: string | null
  /** What the server actually applied — SAVER only where `saverAvailable`. */
  deliverySpeed: DeliverySpeed
  saverAvailable: boolean
  /** Already off `deliveryFee` when SAVER was applied; otherwise what Saver WOULD save. */
  saverDiscount: number
}

function toCheckoutCartSummary(item: PublicCartValidationResponse['item']): CheckoutCartSummary {
  return {
    deliveryFee: item.summary.deliveryFee,
    weatherSurchargeFee: item.summary.weatherSurchargeFee,
    weatherCondition: item.summary.weatherCondition,
    totalAmount: item.summary.totalAmount,
    todayStatus: item.shop.todayStatus,
    todayStatusReason: item.shop.todayStatusReason,
    deliverySpeed: item.summary.deliverySpeed ?? 'STANDARD',
    saverAvailable: item.summary.saverAvailable ?? false,
    saverDiscount: item.summary.saverDiscount ?? 0,
  }
}

export function CheckoutPage() {
  const navigate = useNavigate()
  const prefersReducedMotion = useReducedMotion()
  const user = useAuthStore((state) => state.user)
  const {
    shopId,
    shopName,
    items,
    getCartCount,
    getCartSubtotal,
    clearCart,
    replaceCart,
  } = useCartStore((state) => state)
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
  const [cartSummary, setCartSummary] = useState<CheckoutCartSummary | null>(null)
  // Saver delivery is opt-in; Standard is the default (owner decision 2026-09-26).
  const [deliverySpeed, setDeliverySpeed] = useState<DeliverySpeed>('STANDARD')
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

  const hasItems = items.length > 0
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
  const itemsRef = useRef(items)
  itemsRef.current = items

  // Same "ref, not a dependency" reasoning as `itemsRef` above — read fresh inside the
  // validation effect (for the optional latitude/longitude sent to `validateCart`) without
  // making the effect re-run on every keystroke/field edit, which `formValues` as a direct
  // dependency would do.
  const formValuesRef = useRef(formValues)
  formValuesRef.current = formValues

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
      const currentItems = itemsRef.current
      const runKey = `${cartValidationKey}::${deliverySpeed}::${coordinatesKey}`

      if (!shopId || !shopName || currentItems.length === 0) {
        lastValidatedCartKeyRef.current = null
        setIsValidatingCart(false)
        return
      }

      if (lastValidatedCartKeyRef.current === runKey) {
        return
      }

      lastValidatedCartKeyRef.current = runKey

      setIsValidatingCart(true)

      try {
        const response = await validateCart({
          shopId,
          items: currentItems.map((item) => ({
            productId: item.productId,
            variantId: item.variantId,
            quantity: item.quantity,
            expectedPrice: item.price,
            expectedMrp: item.mrp,
          })),
          // Send whatever coordinates are already known (saved default address, or a
          // previously-dropped pin) so an out-of-radius cart is caught here instead of only at
          // final submit — falls back to skipping just the radius check server-side if neither
          // is set yet (e.g. first render, before the address effect above has resolved).
          latitude: formValuesRef.current.latitude,
          longitude: formValuesRef.current.longitude,
          // Re-validated on every speed change so the fee and total shown are the server's own.
          deliverySpeed,
        })

        if (!isMounted) {
          return
        }

        replaceCart({
          shopId: response.item.shop.id,
          shopName: response.item.shop.name,
          items: response.item.appliedItems.map((item) =>
            buildCartItemFromValidatedItem(
              response.item.shop.id,
              response.item.shop.name,
              item,
            ),
          ),
        })

        setCartSummary(toCheckoutCartSummary(response.item))
        // This run now also fires when the delivery coordinates change, so a service-area warning
        // from a previous address no longer applies once this one validates cleanly.
        setServiceAreaMessage(null)

        // A line whose picked option (size/pack) the shop no longer sells is dropped from the
        // cart by the replaceCart above — name it, so it doesn't just silently disappear.
        const goneOptionNames = response.item.invalidItems
          .filter((item) => item.code === 'VARIANT_UNAVAILABLE')
          .map((item) => item.name ?? 'An item')

        if (goneOptionNames.length > 0) {
          setValidationMessage(
            `${goneOptionNames.join(', ')}: the option you picked is no longer available, so ${goneOptionNames.length === 1 ? 'it was' : 'they were'} removed from your cart. Add ${goneOptionNames.length === 1 ? 'it' : 'them'} again from the shop to choose another option.`,
          )
        } else if (
          response.item.invalidItems.length > 0 ||
          response.item.outOfStockItems.length > 0 ||
          response.item.changedPriceItems.length > 0
        ) {
          setValidationMessage(
            'Your cart was refreshed with live stock and pricing. Please review the updated quantities before placing the order.',
          )
        } else {
          setValidationMessage(null)
        }
      } catch (error) {
        lastValidatedCartKeyRef.current = null
        setCartSummary(null)

        if (isMounted) {
          const shopNotOpenInfo = getShopNotOpenTodayErrorInfo(error)
          const serviceAreaInfo = getServiceAreaErrorInfo(error)

          if (shopNotOpenInfo) {
            setSubmitError(formatShopNotOpenTodayMessage(shopNotOpenInfo))
          } else if (serviceAreaInfo) {
            setServiceAreaMessage(formatServiceAreaMessage(serviceAreaInfo))
          } else {
            setSubmitError(
              getApiErrorMessage(error, 'Unable to validate the live cart right now.'),
            )
          }
        }
      } finally {
        if (isMounted) {
          setIsValidatingCart(false)
        }
      }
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
  }, [cartValidationKey, coordinatesKey, deliverySpeed, replaceCart, shopId, shopName])

  // Saver is offered only when the shop supports it for this address and it actually saves money.
  const saverOffered = Boolean(cartSummary?.saverAvailable && cartSummary.saverDiscount > 0)
  const saverAppliedSaving = cartSummary?.deliverySpeed === 'SAVER' ? cartSummary.saverDiscount : 0

  // If Saver stops making sense (new address, nothing to save), fall back to Standard rather than
  // placing a slower order that saves nothing.
  useEffect(() => {
    if (deliverySpeed === 'SAVER' && cartSummary && !isValidatingCart && !saverOffered) {
      setDeliverySpeed('STANDARD')
    }
  }, [deliverySpeed, cartSummary, isValidatingCart, saverOffered])

  // A coupon's eligibility (min order amount, discount ceiling) was only checked against the
  // subtotal at the moment it was applied — if the cart changes afterwards (qty edit, an item
  // dropping out of stock during re-validation, etc.) that preview is stale. Rather than risk
  // showing a discount that `createOrder`'s authoritative re-check would then reject, clear it
  // and make the customer re-apply against the new subtotal.
  const previousCartValidationKeyRef = useRef(cartValidationKey)
  useEffect(() => {
    if (previousCartValidationKeyRef.current !== cartValidationKey) {
      previousCartValidationKeyRef.current = cartValidationKey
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
  }, [cartValidationKey])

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

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const nextErrors = validateCheckoutForm(formValues)
    setFieldErrors(nextErrors)

    if (Object.keys(nextErrors).length > 0 || !shopId || items.length === 0) {
      return
    }

    setIsSubmitting(true)
    setSubmitError(null)
    setServiceAreaMessage(null)

    try {
      const validationResponse = await validateCart({
        shopId,
        items: items.map((item) => ({
          productId: item.productId,
          variantId: item.variantId,
          quantity: item.quantity,
          expectedPrice: item.price,
          expectedMrp: item.mrp,
        })),
        // Final pre-submit re-validation — send the address the customer actually settled on,
        // so an out-of-radius address surfaces here as the same `serviceAreaMessage` UI already
        // used for `createOrder`'s 400, one call earlier than before.
        latitude: formValues.latitude,
        longitude: formValues.longitude,
        deliverySpeed,
      })

      // Capture what the customer actually had on screen *before* this submit-time validate call
      // overwrites `cartSummary` below — `cartSummary` here is the value from the render that
      // this `handleSubmit` closure was created in, i.e. exactly what was visible the moment
      // "Place My Order" was clicked.
      const previouslyDisplayedTotal = cartSummary?.totalAmount ?? null

      replaceCart({
        shopId: validationResponse.item.shop.id,
        shopName: validationResponse.item.shop.name,
        items: validationResponse.item.appliedItems.map((item) =>
          buildCartItemFromValidatedItem(
            validationResponse.item.shop.id,
            validationResponse.item.shop.name,
            item,
          ),
        ),
      })

      setCartSummary(toCheckoutCartSummary(validationResponse.item))

      if (validationResponse.item.appliedItems.length === 0) {
        setSubmitError('Your cart is empty after live validation. Please add items again.')
        return
      }

      // Bug found via live testing 2026-08-19: the `changedPriceItems` guard just below only
      // covers a changed catalog item price/mrp — it says nothing about the delivery fee /
      // weather surcharge portion of `summary.totalAmount`, which is computed from the
      // customer's coordinates. The page-load validation effect (`runInitialCartValidation`
      // above) fires on mount using whatever `formValuesRef.current.latitude/longitude` holds at
      // that instant — before the async `loadCustomerContext` effect has had a chance to prefill
      // the saved default address's coordinates — and its effect is keyed off
      // `cartValidationKey`, which is derived only from cart items, not lat/long. So once that
      // first validation runs (typically with no coordinates yet, giving a flat/default delivery
      // fee), it never re-runs when the address's real coordinates load moments later, even
      // though this submit-time call *does* use them and can return a very different
      // distance/weather-based fee. Confirmed live: the page displayed "Total Estimate ₹260"
      // (flat ₹15 delivery fee, validated before the saved address loaded) but the order that
      // got silently created charged ₹319 (real ₹74 delivery fee) — the customer never saw ₹319
      // anywhere before the order existed. Guard this the same way `changedPriceItems` already
      // guards item-price drift: if the freshly validated total differs from what was on screen,
      // stop here (the refreshed summary is already visible via `setCartSummary` above) and make
      // the customer review and resubmit instead of silently placing the order at a total they
      // never agreed to.
      if (
        previouslyDisplayedTotal !== null &&
        previouslyDisplayedTotal !== validationResponse.item.summary.totalAmount
      ) {
        setSubmitError(
          'Your delivery fee or total changed since this page loaded — your order summary has been refreshed below. Please review it and place your order again.',
        )
        return
      }

      // Bug found via live cross-repo testing 2026-08-09: this final pre-submit `validateCart`
      // call already computes `changedPriceItems` (same signal the page-load validation above
      // warns about via `validationMessage`), but this submit-time call used to silently ignore
      // it and proceed straight to `createOrder` with the cart already replaced at the new price
      // — a customer who reviewed the cart on page load, then took a minute to fill in the
      // address/payment form, could have an item's price change in that window and be charged
      // the new amount with zero visible warning (confirmed live: a 100% price increase went
      // through as a normal 201, no warning field anywhere in the response). `POST /orders` now
      // also accepts `expectedPrice`/`expectedMrp` per item (see the `createOrder` call below)
      // and enforces the same check server-side, closing the gap between this validate call
      // returning and that request being sent — but this earlier, cheaper client-side check
      // still fires first so we don't make a doomed network call, the same way the shop-closed
      // check just below already does, rather than letting the customer pay a price they never
      // saw or agreed to.
      if (validationResponse.item.changedPriceItems.length > 0) {
        setSubmitError(
          'Prices changed for one or more items in your cart. Your cart has been refreshed with the latest prices — please review the updated total below and place your order again.',
        )
        return
      }

      // Belt-and-braces client-side check — the backend still rejects this with a 403 on
      // `POST /orders` (caught below), but there's no reason to fire that request when we
      // already know the shop's daily status flipped to non-OPEN mid-session.
      if (validationResponse.item.shop.todayStatus !== 'OPEN') {
        setSubmitError(
          formatShopNotOpenTodayMessage({
            message: 'This shop is not open today.',
            todayStatus: validationResponse.item.shop.todayStatus,
            reason: validationResponse.item.shop.todayStatusReason,
          }),
        )
        return
      }

      const response = await createOrder({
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
        paymentMethod: formValues.paymentMethod,
        // COUPONS DISABLED 2026-09-26 (owner): no coupon is sent (the server ignores one anyway) — uncomment to bring back.
        // couponCode: formValues.couponCode,
        couponCode: '',
        useLoyaltyPoints: formValues.useLoyaltyPoints,
        // Same speed the validate call above priced; the group id is shared by every shop's order
        // of this checkout (the web cart is single-shop, so it's one call here).
        deliverySpeed,
        checkoutGroupId,
        items: validationResponse.item.appliedItems.map((item) => ({
          productId: item.productId,
          variantId: item.variantId,
          shopId: validationResponse.item.shop.id,
          quantity: item.quantity,
          // Lock in the price this exact submit-time `validateCart` call just confirmed, so
          // `POST /orders`'s own `changedPriceItems` check (see `orders.validation.ts` /
          // `getAuthoritativeCheckoutSnapshot`) has something to compare against if the price
          // changes again in the brief gap between this validate call and the request below —
          // closes the race the client-side-only `changedPriceItems.length > 0` check above
          // can't cover by itself.
          //
          // `expectedPrice` (unlike `expectedMrp`) is optional-but-not-nullable server-side
          // (`public.validation.ts`: `z.number().min(0).optional()` vs. `.nullable()` for mrp) —
          // sending `null` would be rejected as a validation error, so coerce to `undefined`
          // (which the price-change check simply skips, same as never having sent it).
          expectedPrice: item.price ?? undefined,
          expectedMrp: item.mrp,
        })),
      })

      if (user?.role !== 'CUSTOMER') {
        addGuestOrderId(response.item.id)
      }

      clearCart()
      clearCheckoutDraft(user?.id)
      navigate(`/order-success/${response.item.id}`, {
        state: {
          order: response.item,
        },
      })
    } catch (error) {
      const shopNotOpenInfo = getShopNotOpenTodayErrorInfo(error)
      const serviceAreaInfo = getServiceAreaErrorInfo(error)

      if (shopNotOpenInfo) {
        setSubmitError(formatShopNotOpenTodayMessage(shopNotOpenInfo))
      } else if (serviceAreaInfo) {
        setServiceAreaMessage(formatServiceAreaMessage(serviceAreaInfo))
      } else if (axios.isAxiosError(error)) {
        setSubmitError(getApiErrorMessage(error, 'Unable to place order.'))
      } else {
        setSubmitError('Unable to place order.')
      }
    } finally {
      setIsSubmitting(false)
    }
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

  if (!hasItems || !shopId || !shopName) {
    return (
      <div className="space-y-8">
        <PageHeader
          eyebrow="Checkout"
          title="Your cart is empty."
          description="Add products from a shop before moving into checkout."
        />

        <article className="rounded-[1.75rem] border border-white/80 bg-white/90 p-8 text-center shadow-[0_20px_70px_-45px_rgba(17,33,23,0.45)]">
          <p className="text-sm leading-7 text-slate-600">
            There is nothing to place yet. Add a few items first and then come back here to finish your order.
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

        {cartSummary && cartSummary.todayStatus !== 'OPEN' ? (
          <motion.section
            animate={{ opacity: 1, height: 'auto', y: 0 }}
            className="overflow-hidden rounded-[1.75rem] border border-amber-200 bg-amber-50/90 p-6 text-sm text-amber-900"
            exit={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, height: 0, y: -8 }}
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, height: 0, y: -8 }}
            key="shop-not-open-message"
            transition={{ duration: prefersReducedMotion ? 0 : 0.3, ease: [0.16, 1, 0.3, 1] }}
          >
            <p className="font-semibold">
              {getTodayStatusLabel(cartSummary.todayStatus)} — this shop can&apos;t take orders right now.
            </p>
            <p className="mt-1">
              {getTodayStatusMessage({
                todayStatus: cartSummary.todayStatus,
                todayStatusReason: cartSummary.todayStatusReason,
              })}
            </p>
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
                  value={formValues.notes}
                />
              </label>
            </div>
          </div>

          {/* Section 3: Delivery speed — only when Saver is available for this shop + address. */}
          {saverOffered || deliverySpeed === 'SAVER' ? (
            <div className="rounded-[2.5rem] border border-ink-100 bg-white p-8 sm:p-10 shadow-sm">
              <div className="mb-8 flex items-center gap-4">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-ink-900 text-sm font-bold text-white">3</div>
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
                          ? 'Cheaper, may take ~10 min longer — your driver may carry other orders on the way.'
                          : 'Delivered at the usual speed.'}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          ) : null}

          {/* Section 4 (3 without Saver): Payment */}
          <div className="rounded-[2.5rem] border border-ink-100 bg-white p-8 sm:p-10 shadow-sm">
            <div className="mb-8 flex items-center gap-4">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-ink-900 text-sm font-bold text-white">
                {saverOffered || deliverySpeed === 'SAVER' ? 4 : 3}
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
                  {cartCount} Items
                </h2>
              </div>

              <div className="space-y-6 p-8">
                <div className="space-y-3">
                  <div className="flex justify-between text-sm">
                    <span className="text-ink-400">Shop</span>
                    <span className="font-bold text-ink-900">{shopName}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-ink-400">Subtotal</span>
                    <span className="font-bold text-ink-900">{formatCurrency(subtotal)}</span>
                  </div>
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
                    Boolean(cartSummary && cartSummary.todayStatus !== 'OPEN')
                  }
                  form="checkout-form"
                  type="submit"
                >
                  {isSubmitting
                    ? 'Placing Order...'
                    : isValidatingCart
                      ? 'Validating...'
                      : cartSummary && cartSummary.todayStatus !== 'OPEN'
                        ? getTodayStatusLabel(cartSummary.todayStatus)
                        : 'Place My Order'}
                </button>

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
                  Checkout is safe and secure. Your order is sent directly to the local shop owner for immediate fulfillment.
                </p>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  )
}
