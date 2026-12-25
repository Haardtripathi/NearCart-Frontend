import { useEffect, useState } from 'react'

import { getServiceNotices } from '@/api/notices'
import type { ServiceNotice } from '@/types/api'

const CHECK_EVERY_MS = 60_000

/** What NearCart tells customers at this place right now, asked again every minute. */
export function useServiceNotices(latitude: number | null | undefined, longitude: number | null | undefined) {
  // Two decimals (about 1 km): a slightly moved pin isn't a new place.
  const place = latitude != null && longitude != null ? `${latitude.toFixed(2)},${longitude.toFixed(2)}` : ''
  const [state, setState] = useState<{ place: string; items: ServiceNotice[] }>({ place: '', items: [] })

  useEffect(() => {
    let cancelled = false
    const [lat, lng] = place ? place.split(',').map(Number) : []

    const load = () => {
      if (document.hidden) return
      getServiceNotices(lat, lng)
        .then((items) => {
          if (!cancelled) setState({ place, items })
        })
        // The server refuses orders during a pause anyway, so a failed check only hides the note.
        .catch(() => undefined)
    }

    load()
    const timer = window.setInterval(load, CHECK_EVERY_MS)
    document.addEventListener('visibilitychange', load)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
    }
  }, [place])

  return state.place === place ? state.items : []
}
