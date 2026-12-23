import { useLocation, useNavigate } from 'react-router-dom'

import { useFavoriteShops } from '@/hooks/useFavoriteShops'
import { useAuthStore } from '@/store/authStore'
import { useFavoriteStore } from '@/store/favoriteStore'

interface FavoriteButtonProps {
  shopId: string
  shopName: string
  className?: string
}

/** Heart on a shop card. Guests are sent to sign in and come back; shop owners don't see it. */
export function FavoriteButton({ shopId, shopName, className = '' }: FavoriteButtonProps) {
  const navigate = useNavigate()
  const location = useLocation()
  const user = useAuthStore((state) => state.user)
  const { shopIds, canFavorite } = useFavoriteShops()
  const toggle = useFavoriteStore((state) => state.toggle)
  const isFavorite = shopIds.includes(shopId)

  if (user && user.role !== 'CUSTOMER') return null

  return (
    <button
      aria-label={isFavorite ? `Remove ${shopName} from favourites` : `Add ${shopName} to favourites`}
      aria-pressed={isFavorite}
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white shadow-sm ring-1 ring-ink-100 transition hover:scale-105 active:scale-95 ${isFavorite ? 'text-accent-500' : 'text-ink-400'} ${className}`}
      onClick={(event) => {
        event.stopPropagation()
        if (canFavorite) {
          void toggle(shopId)
        } else {
          navigate(`/login?redirect=${encodeURIComponent(location.pathname + location.search)}`)
        }
      }}
      type="button"
    >
      <svg aria-hidden="true" className="h-4.5 w-4.5" fill={isFavorite ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
        <path
          d="M12 20.5S3.5 15.3 3.5 9.2A4.7 4.7 0 0 1 12 6.4a4.7 4.7 0 0 1 8.5 2.8c0 6.1-8.5 11.3-8.5 11.3Z"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  )
}
