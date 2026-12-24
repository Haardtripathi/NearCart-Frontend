import { useEffect } from 'react'

import { reportSearchMiss } from '@/api/customer'
import { useAuthStore } from '@/store/authStore'

/** Long enough that a half-typed word isn't sent. */
const SETTLED_MS = 2_000

/** Tells the shops nearby (as a number, never a name) that someone looked for this and nobody had it. */
export function useReportSearchMiss(term: string, place: { latitude: number; longitude: number } | null | undefined, foundNothing: boolean) {
  const isCustomer = useAuthStore((state) => state.isAuthenticated && state.hasRestoredSession && state.user?.role === 'CUSTOMER')
  const latitude = place?.latitude
  const longitude = place?.longitude

  useEffect(() => {
    if (!foundNothing || !isCustomer || latitude === undefined || longitude === undefined || term.length < 3) return
    const timer = window.setTimeout(() => {
      // Only a hint for shops: if it fails, the customer doesn't need to know.
      void reportSearchMiss(term, latitude, longitude).catch(() => undefined)
    }, SETTLED_MS)
    return () => window.clearTimeout(timer)
  }, [term, latitude, longitude, foundNothing, isCustomer])
}
