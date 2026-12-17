import { useMemo } from 'react'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

import type { CartAddResult, CartItem, CartSnapshot, ShopCart } from '@/types/cart'

/**
 * MULTI-SHOP BASKET — parity with NearCart/mobile's store/cart.store.ts (2026-12-10).
 *
 * This used to be a single-shop cart: adding a product from a second shop asked to WIPE the
 * existing cart, so the web could never place the multi-shop baskets the mobile app supports
 * (one checkout, one `checkoutGroupId`, combined delivery / Saver). The container is now a basket
 * of per-shop carts keyed by shopId.
 *
 * What did NOT change: each shop is still its own order. `POST /public/cart/validate` and
 * `POST /orders` are per-shop; the checkout places one order per shop, all carrying the same
 * `basketShopIds` + `checkoutGroupId` so the server prices the shared delivery and can keep them on
 * one driver. This store only groups them on the client.
 *
 * Item-level rules are unchanged: items are keyed `${productId}:${variantId}` within a shop, and
 * every quantity write goes through `clampQuantity`.
 */

export interface BasketState {
  /** Keyed by shopId. A shop with no items left is deleted from the map, never kept empty. */
  carts: Record<string, ShopCart>
}

interface CartStore extends BasketState {
  addItem: (item: CartItem) => CartAddResult
  removeItem: (shopId: string, cartItemId: string) => void
  increaseQty: (shopId: string, cartItemId: string) => void
  decreaseQty: (shopId: string, cartItemId: string) => void
  updateQty: (shopId: string, cartItemId: string, quantity: number) => void
  /** Replaces ONE shop's section wholesale, leaving every other shop's section untouched. */
  replaceShopCart: (snapshot: CartSnapshot) => void
  setCheckoutRequestId: (shopId: string, requestId?: string) => void
  removeShop: (shopId: string) => void
  /** Clears only the listed shops — the partial-success path after a multi-shop checkout. */
  clearShops: (shopIds: string[]) => void
  clearCart: () => void
  /** On logout: photo items belong to the account that uploaded them; ordinary products stay. */
  removePhotoItems: () => void
  /** Whole-basket totals (every shop). */
  getCartCount: () => number
  getCartSubtotal: () => number
}

const initialBasketState: BasketState = { carts: {} }

function clampQuantity(item: Pick<CartItem, 'stockQty'>, quantity: number) {
  const normalizedQuantity = Number.isFinite(quantity) ? Math.floor(quantity) : 1
  // Cap at whatever stock actually remains — when an item has gone out of stock (stockQty 0)
  // since it was added, the floor must drop to 0 too, not stay pinned at 1, or an unavailable
  // item stays "active" in the cart forever.
  const maxQuantity = Math.max(0, item.stockQty)
  const minQuantity = maxQuantity > 0 ? 1 : 0

  return Math.min(Math.max(minQuantity, normalizedQuantity), maxQuantity)
}

/** Rebuilds one shop's section with `items`, dropping the section entirely when nothing is left. */
function withShopItems(carts: Record<string, ShopCart>, shopId: string, items: CartItem[]): Record<string, ShopCart> {
  const existing = carts[shopId]
  if (!existing) return carts

  const next = { ...carts }
  if (items.length === 0) {
    delete next[shopId]
    return next
  }
  next[shopId] = { ...existing, items }
  return next
}

function mapShopItemQuantity(items: CartItem[], cartItemId: string, updater: (item: CartItem) => number): CartItem[] {
  return items.map((item) =>
    item.cartItemId === cartItemId ? { ...item, quantity: clampQuantity(item, updater(item)) } : item,
  )
}

function shopCartSubtotal(cart: ShopCart | undefined): number {
  return (cart?.items ?? []).reduce((subtotal, item) => subtotal + item.price * item.quantity, 0)
}

export function selectShopCarts(state: BasketState): ShopCart[] {
  return Object.values(state.carts).sort((a, b) => a.addedAt - b.addedAt)
}

export function selectBasketCount(state: BasketState): number {
  return Object.values(state.carts).reduce(
    (total, cart) => total + cart.items.reduce((sum, item) => sum + item.quantity, 0),
    0,
  )
}

export function selectBasketSubtotal(state: BasketState): number {
  return Object.values(state.carts).reduce((total, cart) => total + shopCartSubtotal(cart), 0)
}

export function getShopCartSubtotal(cart: ShopCart | undefined): number {
  return shopCartSubtotal(cart)
}

export const useCartStore = create<CartStore>()(
  persist(
    (set, get) => ({
      ...initialBasketState,
      addItem: (item) => {
        if (item.stockStatus === 'OUT_OF_STOCK' || item.stockQty <= 0) {
          return { added: false, shopId: null }
        }

        const nextItem = { ...item, quantity: clampQuantity(item, item.quantity) }

        set((state) => {
          const existingCart = state.carts[nextItem.shopId]
          // No cross-shop conflict any more: a product from a shop that isn't in the basket yet
          // simply opens that shop's own section.
          const baseItems = existingCart?.items ?? []
          const existingItem = baseItems.find((cartItem) => cartItem.cartItemId === nextItem.cartItemId)

          const items = existingItem
            ? baseItems.map((cartItem) =>
                cartItem.cartItemId === nextItem.cartItemId
                  ? { ...cartItem, ...nextItem, quantity: clampQuantity(nextItem, cartItem.quantity + nextItem.quantity) }
                  : cartItem,
              )
            : [...baseItems, nextItem]

          return {
            carts: {
              ...state.carts,
              [nextItem.shopId]: {
                ...existingCart,
                shopId: nextItem.shopId,
                shopName: nextItem.shopName,
                addedAt: existingCart?.addedAt ?? Date.now(),
                items,
              },
            },
          }
        })

        return { added: true, shopId: nextItem.shopId }
      },
      removeItem: (shopId, cartItemId) => {
        set((state) => ({
          carts: withShopItems(
            state.carts,
            shopId,
            (state.carts[shopId]?.items ?? []).filter((item) => item.cartItemId !== cartItemId),
          ),
        }))
      },
      increaseQty: (shopId, cartItemId) => {
        set((state) => ({
          carts: withShopItems(
            state.carts,
            shopId,
            mapShopItemQuantity(state.carts[shopId]?.items ?? [], cartItemId, (item) =>
              Math.min(item.quantity + 1, item.stockQty),
            ),
          ),
        }))
      },
      decreaseQty: (shopId, cartItemId) => {
        set((state) => ({
          carts: withShopItems(
            state.carts,
            shopId,
            (state.carts[shopId]?.items ?? []).flatMap((item) =>
              item.cartItemId !== cartItemId ? [item] : item.quantity > 1 ? [{ ...item, quantity: item.quantity - 1 }] : [],
            ),
          ),
        }))
      },
      updateQty: (shopId, cartItemId, quantity) => {
        set((state) => ({
          carts: withShopItems(
            state.carts,
            shopId,
            mapShopItemQuantity(state.carts[shopId]?.items ?? [], cartItemId, () => quantity),
          ),
        }))
      },
      replaceShopCart: (snapshot) => {
        set((state) => {
          const items = snapshot.items
            .map((item) => ({ ...item, quantity: clampQuantity(item, item.quantity) }))
            .filter((item) => item.quantity > 0)
          if (items.length === 0) {
            const next = { ...state.carts }
            delete next[snapshot.shopId]
            return { carts: next }
          }
          return {
            carts: {
              ...state.carts,
              [snapshot.shopId]: {
                ...state.carts[snapshot.shopId],
                shopId: snapshot.shopId,
                shopName: snapshot.shopName,
                addedAt: state.carts[snapshot.shopId]?.addedAt ?? Date.now(),
                items,
              },
            },
          }
        })
      },
      setCheckoutRequestId: (shopId, checkoutRequestId) => {
        set((state) => {
          const cart = state.carts[shopId]
          if (!cart) return state
          return { carts: { ...state.carts, [shopId]: { ...cart, checkoutRequestId } } }
        })
      },
      removeShop: (shopId) => {
        set((state) => {
          if (!state.carts[shopId]) return state
          const next = { ...state.carts }
          delete next[shopId]
          return { carts: next }
        })
      },
      clearShops: (shopIds) => {
        set((state) => {
          const next = { ...state.carts }
          shopIds.forEach((shopId) => delete next[shopId])
          return { carts: next }
        })
      },
      clearCart: () => set({ carts: {} }),
      removePhotoItems: () =>
        set((state) => ({
          carts: Object.fromEntries(
            Object.entries(state.carts)
              .map(([shopId, cart]) => [shopId, { ...cart, items: cart.items.filter((item) => !item.photo) }] as const)
              .filter(([, cart]) => cart.items.length > 0),
          ),
        })),
      getCartCount: () => selectBasketCount(get()),
      getCartSubtotal: () => selectBasketSubtotal(get()),
    }),
    {
      name: 'nearkart-cart',
      storage: createJSONStorage(() => localStorage),
      // v2 = multi-shop basket. Anything below is the old single-shop `{shopId, shopName, items}`
      // snapshot (v0 = the original unversioned store), folded into the basket by `migrate` so a
      // deploy never drops a cart a customer already built.
      version: 2,
      partialize: (state) => ({ carts: state.carts }),
      migrate: (persistedState, version) => {
        if (version >= 2) {
          return persistedState as BasketState
        }

        const legacy = persistedState as
          | Partial<{ shopId: string | null; shopName: string | null; items: CartItem[] }>
          | undefined
        const legacyItems = Array.isArray(legacy?.items) ? legacy.items : []
        const shopId = legacy?.shopId ?? legacyItems[0]?.shopId ?? null
        if (!shopId || legacyItems.length === 0) {
          return initialBasketState
        }

        return {
          carts: {
            [shopId]: {
              shopId,
              shopName: legacy?.shopName ?? legacyItems[0]?.shopName ?? 'Shop',
              addedAt: Date.now(),
              items: legacyItems,
            },
          },
        } satisfies BasketState
      },
    },
  ),
)

/** Every shop section, oldest-added first. */
export function useShopCarts(): ShopCart[] {
  const carts = useCartStore((state) => state.carts)
  return useMemo(() => selectShopCarts({ carts }), [carts])
}

/** One shop's section (undefined when that shop has nothing in the basket). */
export function useShopCart(shopId: string | null | undefined): ShopCart | undefined {
  return useCartStore((state) => (shopId ? state.carts[shopId] : undefined))
}

/** Every item across every shop. */
export function useBasketItems(): CartItem[] {
  const carts = useCartStore((state) => state.carts)
  return useMemo(() => selectShopCarts({ carts }).flatMap((cart) => cart.items), [carts])
}
