import { create } from 'zustand'

import { getFavoriteShopIds, setFavoriteShop } from '@/api/customer'

interface FavoriteStore {
  // Whose favourites these are, so another account on the same browser never sees them.
  userId: string | null
  shopIds: string[]
  hasLoaded: boolean
  load: (userId: string) => Promise<void>
  toggle: (shopId: string) => Promise<void>
}

export const useFavoriteStore = create<FavoriteStore>()((set, get) => ({
  userId: null,
  shopIds: [],
  hasLoaded: false,
  load: async (userId) => {
    if (get().userId === userId) return
    set({ userId, shopIds: [], hasLoaded: false })

    try {
      const shopIds = await getFavoriteShopIds()
      if (get().userId === userId) set({ shopIds, hasLoaded: true })
    } catch {
      // Hearts stay empty; forgetting the user lets the next screen try again.
      if (get().userId === userId) set({ userId: null })
    }
  },
  // Shown at once, and put back if the server says no.
  toggle: async (shopId) => {
    const isFavorite = !get().shopIds.includes(shopId)
    const apply = (value: boolean) =>
      set((state) => ({
        shopIds: value
          ? [...state.shopIds.filter((id) => id !== shopId), shopId]
          : state.shopIds.filter((id) => id !== shopId),
      }))
    apply(isFavorite)

    try {
      await setFavoriteShop(shopId, isFavorite)
    } catch {
      apply(!isFavorite)
    }
  },
}))
