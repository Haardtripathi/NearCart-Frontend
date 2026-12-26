import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

import { getAreaRequest, removeAreaRequest, saveAreaRequest } from '@/api/customer'
import type { GeolocationCoordinates } from '@/hooks/useGeolocation'
import { useAddressStore } from '@/store/addressStore'
import { useAuthStore } from '@/store/authStore'
import { getApiErrorMessage } from '@/utils/api'

/** The server rounds the place, and a pin moves a little every time. About 1 km. */
const SAME_PLACE_DEGREES = 0.01

/** No shop delivers here yet: hear about it when one does. */
export function TellMeButton({ className, coordinates }: { className: string; coordinates: GeolocationCoordinates }) {
  const isCustomer = useAuthStore((state) => state.user?.role === 'CUSTOMER')
  const isSignedIn = useAuthStore((state) => state.isAuthenticated)
  const selected = useAddressStore((state) => state.selectedAddress)
  const [saved, setSaved] = useState<{ latitude: number; longitude: number } | null>(null)
  const [isOffered, setIsOffered] = useState(false)
  const [isBusy, setIsBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!isCustomer) return
    let isMounted = true
    getAreaRequest()
      .then((response) => {
        if (!isMounted) return
        setSaved(response.item)
        setIsOffered(true)
      })
      // A server without this: no button.
      .catch(() => undefined)
    return () => {
      isMounted = false
    }
  }, [isCustomer])

  if (!isSignedIn) {
    return (
      <Link className={className} to="/login?redirect=%2Fshops">
        Log in, and we tell you when a shop delivers here
      </Link>
    )
  }
  if (!isCustomer || !isOffered) return null

  const isWaiting = Boolean(
    saved && Math.abs(saved.latitude - coordinates.latitude) <= SAME_PLACE_DEGREES && Math.abs(saved.longitude - coordinates.longitude) <= SAME_PLACE_DEGREES,
  )
  // The neighbourhood, never the street: an admin reads it to know where to look for shops.
  const area = (selected?.source === 'searched' ? selected.label : selected?.city) || undefined

  async function change() {
    setIsBusy(true)
    setError(null)
    try {
      const response = isWaiting ? await removeAreaRequest() : await saveAreaRequest({ lat: coordinates.latitude, lng: coordinates.longitude, area })
      setSaved(response.item)
    } catch (failure) {
      setError(getApiErrorMessage(failure, 'Could not save this. Please try again.'))
    } finally {
      setIsBusy(false)
    }
  }

  return (
    <div className="space-y-2">
      {isWaiting ? (
        <p className="text-sm font-semibold text-emerald-700" role="status">
          We’ll tell you as soon as a shop delivers here.
        </p>
      ) : null}
      <button className={className} disabled={isBusy} onClick={() => void change()} type="button">
        {isWaiting ? 'Don’t tell me any more' : 'Tell me when you’re here'}
      </button>
      {error ? (
        <p className="text-sm font-medium text-rose-700" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  )
}
