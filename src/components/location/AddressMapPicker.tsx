import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import { GoogleMap, Marker, useJsApiLoader } from '@react-google-maps/api'

import {
  geocodePlaceId,
  getAddressPredictions,
  reverseGeocode,
} from '@/api/location'
import type { AddressPrediction, GeocodeResult } from '@/types/location'
import { getApiErrorMessage } from '@/utils/api'
import { GOOGLE_MAPS_API_KEY, GOOGLE_MAPS_LOADER_OPTIONS } from '@/utils/googleMaps'

const DEFAULT_CENTER = { lat: 20.5937, lng: 78.9629 } // India, used until a location is picked
const DEFAULT_ZOOM = 5
const DEVICE_ZOOM = 14
const PICKED_ZOOM = 16
const SEARCH_DEBOUNCE_MS = 350
const mapContainerStyle = { width: '100%', height: '280px', borderRadius: '1.35rem' }

export interface PickedLocation {
  latitude: number
  longitude: number
  formattedAddress?: string
  addressComponents?: GeocodeResult['components']
}

interface AddressMapPickerProps {
  latitude: number | null
  longitude: number | null
  onLocationChange: (location: PickedLocation) => void
}

// Memoized so the live embedded <GoogleMap> (which react-google-maps/api fully re-diffs and
// re-registers all event listeners for on every update — see the `mapOptions` comment below)
// doesn't re-render every time the surrounding address form's state changes on an unrelated
// field. Effective only when the parent also keeps `onLocationChange`'s identity stable (see
// `CustomerAddressesPage.tsx`'s `useCallback`-wrapped `handleLocationChange`) — otherwise a new
// callback identity every render would defeat this memoization the same way the old inline
// `options` object did.
export const AddressMapPicker = memo(function AddressMapPicker({
  latitude,
  longitude,
  onLocationChange,
}: AddressMapPickerProps) {
  const apiKey = GOOGLE_MAPS_API_KEY
  const { isLoaded: isMapScriptLoaded, loadError: mapScriptError } = useJsApiLoader(GOOGLE_MAPS_LOADER_OPTIONS)

  // `useJsApiLoader`'s `loadError` only fires when the Maps JS *script itself* fails to fetch —
  // it does NOT fire for key-level auth failures (ApiTargetBlockedMapError,
  // RefererNotAllowedMapError, InvalidKeyMapError, etc). Those happen *after* the script has
  // already loaded successfully, when the Maps runtime tries to actually stand up a map
  // instance — Google's own JS then renders its own "Oops! Something went wrong" placeholder
  // directly inside the map container, bypassing React entirely. Confirmed live via Playwright:
  // with a key that's restricted away from the Maps JavaScript API, `isMapScriptLoaded` was
  // true and `mapScriptError` stayed null, so the code below rendered `<GoogleMap>`, which then
  // silently mounted Google's raw error box inside the checkout flow. The one hook Google
  // provides for this is the documented global `window.gm_authFailure` callback, invoked for any
  // key-auth-related failure — wiring it lets the friendly fallback (below) cover this case too,
  // and manual address entry keeps working either way since it never depended on the map.
  const [hasMapAuthFailure, setHasMapAuthFailure] = useState(false)

  useEffect(() => {
    window.gm_authFailure = () => setHasMapAuthFailure(true)

    return () => {
      delete window.gm_authFailure
    }
  }, [])

  const [searchInput, setSearchInput] = useState('')
  const [predictions, setPredictions] = useState<AddressPrediction[]>([])
  const [isSearching, setIsSearching] = useState(false)
  const [isLocating, setIsLocating] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const searchAbortControllerRef = useRef<AbortController | null>(null)
  // Groups a "typing session" of autocomplete calls for Google's session-based billing; reset
  // once the session ends (a prediction is picked or the search is cleared).
  const sessionTokenRef = useRef<string | null>(null)

  const hasPin = latitude !== null && longitude !== null
  // Where the browser says the user is — only used to decide where an empty picker opens, never
  // written as the address pin (that still needs an explicit search/tap/drag/"use my location").
  const [deviceCenter, setDeviceCenter] = useState<{ lat: number; lng: number } | null>(null)
  const center = useMemo(
    () => (hasPin ? { lat: latitude as number, lng: longitude as number } : deviceCenter ?? DEFAULT_CENTER),
    [hasPin, latitude, longitude, deviceCenter],
  )

  useEffect(() => {
    if (hasPin || typeof navigator === 'undefined' || !navigator.geolocation) return
    let cancelled = false
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (!cancelled) setDeviceCenter({ lat: position.coords.latitude, lng: position.coords.longitude })
      },
      () => {
        // Denied/unavailable: stay on the country-wide default.
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 5 * 60_000 },
    )
    return () => {
      cancelled = true
    }
    // Mount-only: where the picker first opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current)
      }

      searchAbortControllerRef.current?.abort()
    }
  }, [])

  function applyGeocodeResult(result: GeocodeResult) {
    onLocationChange({
      latitude: result.latitude,
      longitude: result.longitude,
      formattedAddress: result.formattedAddress,
      addressComponents: result.components,
    })
  }

  function getSessionToken() {
    if (!sessionTokenRef.current) {
      sessionTokenRef.current =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`
    }

    return sessionTokenRef.current
  }

  function handleSearchInputChange(value: string) {
    setSearchInput(value)
    setErrorMessage(null)

    if (debounceRef.current) {
      clearTimeout(debounceRef.current)
    }

    if (!value.trim() || value.trim().length < 3) {
      // Abort any in-flight search so a slow, now-irrelevant response can't repopulate the
      // dropdown after the user has cleared the input.
      searchAbortControllerRef.current?.abort()
      setPredictions([])
      setIsSearching(false)
      return
    }

    debounceRef.current = setTimeout(async () => {
      // Cancel the previous request before starting a new one — without this, a slow early
      // response can resolve after a faster later one and overwrite it with stale predictions.
      searchAbortControllerRef.current?.abort()
      const controller = new AbortController()
      searchAbortControllerRef.current = controller

      setIsSearching(true)

      try {
        const results = await getAddressPredictions(value, {
          signal: controller.signal,
          sessionToken: getSessionToken(),
          // Bias around the pin if one is already placed — same rationale as the mobile picker.
          origin: hasPin ? { latitude: latitude as number, longitude: longitude as number } : null,
        })

        if (controller.signal.aborted) {
          return
        }

        setPredictions(results)
      } catch (error) {
        if (axios.isCancel(error) || controller.signal.aborted) {
          return
        }

        setPredictions([])
        setErrorMessage(
          getApiErrorMessage(error, 'Unable to search for addresses right now.'),
        )
      } finally {
        if (!controller.signal.aborted) {
          setIsSearching(false)
        }
      }
    }, SEARCH_DEBOUNCE_MS)
  }

  async function handleSelectPrediction(prediction: AddressPrediction) {
    setPredictions([])
    setSearchInput(prediction.description)
    setStatusMessage(null)
    setErrorMessage(null)
    // The autocomplete session (and its session token) ends once a prediction is resolved.
    searchAbortControllerRef.current?.abort()
    sessionTokenRef.current = null

    try {
      // By place id, not by the suggestion's text: re-geocoding the label re-parses a string
      // Google had already resolved exactly, and for a short or repeated locality name it can
      // resolve to a different city (reported on-device 2026-09-20 in the mobile app; identical
      // code path here).
      const result = await geocodePlaceId(prediction.placeId)

      if (!result) {
        setErrorMessage('Could not resolve coordinates for that address. Try dragging the pin instead.')
        return
      }

      applyGeocodeResult(result)
      setStatusMessage('Location set from search. Drag the pin to fine-tune it if needed.')
    } catch (error) {
      setErrorMessage(getApiErrorMessage(error, 'Unable to look up that address right now.'))
    }
  }

  function handleUseCurrentLocation() {
    setErrorMessage(null)
    setStatusMessage(null)

    if (!('geolocation' in navigator)) {
      setErrorMessage('Geolocation is not supported by this browser.')
      return
    }

    setIsLocating(true)

    // Root-cause fix for "spinner never resolves": on some browser/OS combinations (confirmed
    // Chromium-on-Linux behavior with `enableHighAccuracy: true`, where the platform location
    // provider — e.g. geoclue — can stall) `getCurrentPosition` neither calls its success nor
    // its error callback within the requested `timeout`, so the browser's own timeout cannot be
    // relied on. This app-level watchdog guarantees the button always resolves to a visible
    // error within a bounded time instead of spinning forever, independent of whether the
    // browser honors its PositionOptions timeout.
    let settled = false
    const watchdog = window.setTimeout(() => {
      if (settled) {
        return
      }

      settled = true
      setIsLocating(false)
      setErrorMessage('Location detection is taking too long. Search or drag the pin instead.')
    }, 12000)

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        if (settled) {
          return
        }

        settled = true
        window.clearTimeout(watchdog)

        // The device's own GPS reading is the source of truth for "current location" — reverse
        // geocoding is only used to fill in the address text. Using the geocode result's
        // (possibly snapped-to-nearest-known-address) coordinates instead would silently move
        // the saved pin away from where the device actually is.
        const { latitude: deviceLatitude, longitude: deviceLongitude } = position.coords

        try {
          const result = await reverseGeocode(deviceLatitude, deviceLongitude)

          onLocationChange({
            latitude: deviceLatitude,
            longitude: deviceLongitude,
            formattedAddress: result?.formattedAddress,
            addressComponents: result?.components,
          })

          if (result) {
            setSearchInput(result.formattedAddress)
            setStatusMessage('Using your current location. Drag the pin to confirm the exact spot.')
          } else {
            setStatusMessage(
              'Using your current location, but we could not resolve an address for it. Drag the pin to confirm.',
            )
          }
        } catch (error) {
          onLocationChange({ latitude: deviceLatitude, longitude: deviceLongitude })
          setErrorMessage(
            getApiErrorMessage(
              error,
              'Found your coordinates, but could not turn them into an address yet. Drag the pin to confirm.',
            ),
          )
        } finally {
          setIsLocating(false)
        }
      },
      (geoError) => {
        if (settled) {
          return
        }

        settled = true
        window.clearTimeout(watchdog)
        setIsLocating(false)
        setErrorMessage(
          geoError.code === geoError.PERMISSION_DENIED
            ? 'Location permission was denied. Search or drag the pin instead.'
            : 'Unable to detect your current location. Search or drag the pin instead.',
        )
      },
      { enableHighAccuracy: true, timeout: 10000 },
    )
  }

  const handleMarkerDragEnd = useCallback(
    async (event: google.maps.MapMouseEvent) => {
      const nextLatitude = event.latLng?.lat()
      const nextLongitude = event.latLng?.lng()

      if (nextLatitude === undefined || nextLongitude === undefined) {
        return
      }

      setErrorMessage(null)

      // Same principle as "use my current location": the dragged/clicked point is the source of
      // truth for the saved pin. Reverse geocoding only supplies the address text — using its
      // (possibly snapped) coordinates instead would leave the visible pin and the saved
      // latitude/longitude out of sync.
      try {
        const result = await reverseGeocode(nextLatitude, nextLongitude)

        onLocationChange({
          latitude: nextLatitude,
          longitude: nextLongitude,
          formattedAddress: result?.formattedAddress,
          addressComponents: result?.components,
        })

        if (result) {
          setSearchInput(result.formattedAddress)
          setStatusMessage('Pin updated. This exact spot will be saved with your address.')
        } else {
          setStatusMessage(
            'Pin updated, but we could not resolve an address for it — the coordinates are still saved.',
          )
        }
      } catch {
        onLocationChange({ latitude: nextLatitude, longitude: nextLongitude })
        setStatusMessage(
          'Pin updated, but we could not refresh the address text — the coordinates are still saved.',
        )
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  const handleMapClick = useCallback(
    (event: google.maps.MapMouseEvent) => {
      void handleMarkerDragEnd(event)
    },
    [handleMarkerDragEnd],
  )

  // ROOT-CAUSE FIX for the "add address screen lags a lot" bug: `@react-google-maps/api`'s
  // <GoogleMap> diffs every prop *by reference* in `componentDidUpdate` and, for `options`
  // specifically, calls the real `google.maps.Map#setOptions()` whenever the reference changed
  // (see node_modules/@react-google-maps/api/dist/esm.js — `updaterMap$i.options` /
  // `componentDidUpdate`). It also unconditionally unregisters + re-registers *every* map event
  // listener on *every* update, regardless of whether anything actually changed. This component
  // isn't memoized, so it re-renders on every keystroke into ANY field of the surrounding address
  // form (label, phone, line1, ...) — not just map-related changes. A fresh `{...}` object literal
  // passed as `options` on every render meant a real, expensive `setOptions()` call (plus a full
  // listener unbind/rebind) fired on every single keystroke anywhere in the form, which is what
  // produced the typing lag/jank. Memoizing it to a stable reference stops all of that from firing
  // except when the map is actually mounted.
  const mapOptions = useMemo<google.maps.MapOptions>(
    () => ({
      streetViewControl: false,
      mapTypeControl: false,
      fullscreenControl: false,
    }),
    [],
  )

  return (
    <div className="space-y-3 rounded-[1.35rem] border border-nearkart-100 bg-nearkart-50/40 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-sm font-bold text-ink-800">
          📍 Confirm the exact location
        </span>
        <button
          className="inline-flex items-center gap-2 rounded-full border border-nearkart-300 bg-white px-3 py-1.5 text-xs font-bold text-nearkart-700 shadow-sm transition hover:bg-nearkart-600 hover:text-white disabled:cursor-not-allowed disabled:opacity-60"
          disabled={isLocating}
          onClick={handleUseCurrentLocation}
          type="button"
        >
          {isLocating ? 'Locating…' : 'Use my current location'}
        </button>
      </div>

      <div className="relative">
        <input
          className="field-input"
          onChange={(event) => handleSearchInputChange(event.target.value)}
          placeholder="Search for your address, area, or landmark"
          value={searchInput}
        />
        {isSearching ? (
          <span className="absolute right-4 top-3.5 text-xs text-slate-400">Searching…</span>
        ) : null}

        {predictions.length > 0 ? (
          <ul className="absolute z-10 mt-2 w-full space-y-1 rounded-2xl border border-slate-200 bg-white p-2 shadow-lg">
            {predictions.map((prediction) => (
              <li key={prediction.placeId}>
                <button
                  className="w-full rounded-xl px-3 py-2 text-left text-sm text-slate-700 transition hover:bg-nearkart-50"
                  onClick={() => void handleSelectPrediction(prediction)}
                  type="button"
                >
                  {prediction.mainText ? (
                    <>
                      <span className="font-medium text-ink-900">
                        {prediction.mainText}
                      </span>
                      {prediction.secondaryText ? (
                        <span className="block text-xs text-slate-500">
                          {prediction.secondaryText}
                        </span>
                      ) : null}
                    </>
                  ) : (
                    prediction.description
                  )}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {apiKey && !mapScriptError && !hasMapAuthFailure ? (
        isMapScriptLoaded ? (
          <div className="overflow-hidden rounded-[1.35rem]">
            <GoogleMap
              center={center}
              mapContainerStyle={mapContainerStyle}
              onClick={handleMapClick}
              options={mapOptions}
              zoom={hasPin ? PICKED_ZOOM : deviceCenter ? DEVICE_ZOOM : DEFAULT_ZOOM}
            >
              {hasPin ? (
                <Marker
                  draggable
                  onDragEnd={handleMarkerDragEnd}
                  position={{ lat: latitude as number, lng: longitude as number }}
                />
              ) : null}
            </GoogleMap>
          </div>
        ) : (
          <div className="flex h-40 items-center justify-center rounded-[1.35rem] border border-dashed border-slate-300 bg-white text-sm text-slate-500">
            Loading map…
          </div>
        )
      ) : (
        <div className="rounded-[1.35rem] border border-dashed border-slate-300 bg-white px-4 py-5 text-sm text-slate-500">
          {hasMapAuthFailure
            ? 'Map preview is temporarily unavailable. You can still search or use your current location — coordinates will be saved without the visual pin.'
            : mapScriptError
              ? 'The map failed to load. You can still search or use your current location — coordinates will be saved without the visual pin.'
              : 'Map preview is unavailable (no VITE_GOOGLE_MAPS_API_KEY configured). Search or use your current location to set coordinates without the pin map.'}
        </div>
      )}

      {hasPin ? (
        <p className="text-xs text-slate-500">
          Pin location: {(latitude as number).toFixed(6)}, {(longitude as number).toFixed(6)}
          {apiKey && isMapScriptLoaded && !hasMapAuthFailure ? ' — drag the pin above to nudge it.' : ''}
        </p>
      ) : (
        <p className="text-xs text-slate-500">
          No location set yet. Search above or use your current location to drop a pin.
        </p>
      )}

      {statusMessage ? (
        <p className="rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
          {statusMessage}
        </p>
      ) : null}

      {errorMessage ? (
        <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">{errorMessage}</p>
      ) : null}
    </div>
  )
})
