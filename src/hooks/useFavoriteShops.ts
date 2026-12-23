import { useEffect } from 'react'

import { useAuthStore } from '@/store/authStore'
import { useFavoriteStore } from '@/store/favoriteStore'

const NO_IDS: string[] = []

/** The signed-in customer's favourite shops; `canFavorite` is false for guests and shop owners. */
export function useFavoriteShops() {
  const user = useAuthStore((state) => state.user)
  const isSignedIn = useAuthStore((state) => state.isAuthenticated)
  const isReady = useAuthStore((state) => state.isAuthenticated && state.hasRestoredSession)
  const customerId = isReady && user?.role === 'CUSTOMER' ? user.id : null
  const ownerId = useFavoriteStore((state) => state.userId)
  const shopIds = useFavoriteStore((state) => state.shopIds)
  const hasLoaded = useFavoriteStore((state) => state.hasLoaded)
  const load = useFavoriteStore((state) => state.load)

  useEffect(() => {
    if (customerId) void load(customerId)
  }, [customerId, load])

  const isMine = customerId != null && ownerId === customerId

  return {
    canFavorite: customerId != null,
    shopIds: isMine ? shopIds : NO_IDS,
    // Also while the session is being restored after a refresh; not after a failed load.
    isLoading: isReady ? isMine && !hasLoaded : isSignedIn,
  }
}
