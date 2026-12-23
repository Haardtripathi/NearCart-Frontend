import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { GoogleMap, OVERLAY_MOUSE_TARGET, OverlayViewF, useJsApiLoader } from '@react-google-maps/api'

import type { ShopEntry } from '@/hooks/useShopDirectory'
import type { GeolocationCoordinates } from '@/hooks/useGeolocation'
import { getCategoryIcon } from '@/utils/categoryIcons'
import { getNoDeliveryLabel } from '@/utils/deliveryEta'
import { formatCurrency } from '@/utils/formatCurrency'
import { GOOGLE_MAPS_LOADER_OPTIONS } from '@/utils/googleMaps'
import { groupPins, zoomToSplit, type MapPoint } from '@/utils/mapPins'
import { canDeliverHere, getShownEta } from '@/utils/shopFilters'
import { getShopOpenLabel, isShopTakingOrders } from '@/utils/shopAvailability'

const ADDRESS_ZOOM = 15
const CLOSEST_FIT_ZOOM = 16
// Offline or blocked, the script may never report an error of its own.
const LOAD_TIMEOUT_MS = 12_000
const INDIA = { lat: 20.5937, lng: 78.9629 }

const MAP_CONTAINER_STYLE = { width: '100%', height: '100%' }
const MAP_OPTIONS: google.maps.MapOptions = {
  disableDefaultUI: true,
  zoomControl: true,
  clickableIcons: false,
  gestureHandling: 'greedy',
  maxZoom: 20,
  // Other businesses' own pins would drown the shops.
  styles: [
    { featureType: 'poi.business', stylers: [{ visibility: 'off' }] },
    { featureType: 'transit', elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  ],
}

// The tip of a pin, not its corner, marks the place. Kept outside the component: a new function
// would rebuild every pin.
const tipOffset = (width: number, height: number) => ({ x: -width / 2, y: -height })
const centreOffset = (width: number, height: number) => ({ x: -width / 2, y: -height / 2 })

interface ShopPoint extends MapPoint {
  entry: ShopEntry
}

interface ShopMapProps {
  entries: ShopEntry[]
  home: GeolocationCoordinates | null
  // Changes when the customer asks for something new (another address or search): only then does
  // the map move by itself to show the results. Empty while they are loading.
  fitKey: string
  selectedId: string | null
  hoveredId: string | null
  onSelect: (shopId: string) => void
  // Several shops at one spot, which no zoom can pull apart.
  onSelectGroup: (shopIds: string[]) => void
  onUnavailable: () => void
}

/** "₹28", without empty paise: a pin has little room. */
const formatPinPrice = (price: number) => formatCurrency(price).replace(/\.00$/, '')

/** What a pin says: the price while searching products, else the rating or the time. */
function getPinText(entry: ShopEntry): string {
  const { shop, matches } = entry
  if (!canDeliverHere(shop)) return shop.deliveryEnabled ? 'Too far' : 'No delivery'
  if (matches.length > 0) return formatPinPrice(matches[0].price)
  if (!isShopTakingOrders(shop)) return getShopOpenLabel(shop)
  if (shop.averageRating != null) return `★ ${shop.averageRating.toFixed(1)}`
  const eta = getShownEta(shop)
  return eta ? `${eta.maxMinutes} min` : 'Open'
}

function getPinLabel(entry: ShopEntry): string {
  const { shop } = entry
  const state = canDeliverHere(shop) ? getShopOpenLabel(shop) : getNoDeliveryLabel(shop)
  const text = getPinText(entry)
  return [shop.name, state, state.startsWith(text) ? null : text].filter(Boolean).join(', ')
}

function pinTone(entry: ShopEntry, isSelected: boolean): string {
  if (!canDeliverHere(entry.shop)) {
    return isSelected ? 'border-ink-700 bg-ink-600 text-white' : 'border-ink-300 bg-ink-200 text-ink-600'
  }
  if (isSelected) return 'border-nearkart-700 bg-nearkart-600 text-white'
  if (!isShopTakingOrders(entry.shop)) return 'border-ink-200 bg-white text-ink-500'
  return 'border-nearkart-500 bg-white text-ink-900'
}

function PinTip({ className }: { className: string }) {
  return <span aria-hidden="true" className={`mx-auto -mt-[5px] block h-2.5 w-2.5 rotate-45 border-b-2 border-r-2 ${className}`} />
}

function MapPin({ entry, isSelected, isHovered, onClick }: {
  entry: ShopEntry
  isSelected: boolean
  isHovered: boolean
  onClick: () => void
}) {
  const tone = pinTone(entry, isSelected)
  const isMuted = !canDeliverHere(entry.shop) || !isShopTakingOrders(entry.shop)

  return (
    <button
      aria-label={getPinLabel(entry)}
      aria-pressed={isSelected}
      className={`block cursor-pointer transition-transform ${isHovered || isSelected ? 'origin-bottom scale-110' : ''}`}
      onClick={onClick}
      type="button"
    >
      <span className={`relative flex items-center gap-1 whitespace-nowrap rounded-full border-2 px-2 py-1 font-body text-xs font-bold shadow-md ${tone}`}>
        <span aria-hidden="true" className={isMuted && !isSelected ? 'grayscale' : ''}>{getCategoryIcon(entry.shop.category)}</span>
        {getPinText(entry)}
      </span>
      <PinTip className={tone} />
    </button>
  )
}

function GroupPin({ entries, onClick }: { entries: ShopEntry[]; onClick: () => void }) {
  const prices = entries.flatMap((entry) => (entry.matches[0] ? [entry.matches[0].price] : []))
  const canOrder = entries.some(({ shop }) => canDeliverHere(shop) && isShopTakingOrders(shop))
  const tone = canOrder ? 'border-ink-900 bg-ink-900 text-white' : 'border-ink-300 bg-ink-200 text-ink-700'
  const text = `${entries.length} shops${prices.length > 0 ? ` from ${formatPinPrice(Math.min(...prices))}` : ''}`

  return (
    <button aria-label={`${text} here. Show them`} className="block cursor-pointer" onClick={onClick} type="button">
      <span className={`relative block whitespace-nowrap rounded-full border-2 px-3 py-1 font-body text-xs font-bold shadow-md ${tone}`}>
        {text}
      </span>
      <PinTip className={tone} />
    </button>
  )
}

function HomePin() {
  return (
    <div aria-label="Your delivery address" className="pointer-events-none flex h-9 w-9 items-center justify-center rounded-full border-[3px] border-white bg-accent-500 text-white shadow-lg" role="img">
      <svg aria-hidden="true" className="h-4 w-4" fill="currentColor" viewBox="0 0 24 24">
        <path d="M12 3 2.5 11h2.8v9h5V14h3.4v6h5v-9h2.8L12 3Z" />
      </svg>
    </div>
  )
}

/**
 * Shops around the delivery address. Everything is drawn from `entries`: moving or zooming the
 * map never loads anything, it only regroups pins that would cover each other.
 */
export const ShopMap = memo(function ShopMap({
  entries,
  home,
  fitKey,
  selectedId,
  hoveredId,
  onSelect,
  onSelectGroup,
  onUnavailable,
}: ShopMapProps) {
  const { isLoaded, loadError } = useJsApiLoader(GOOGLE_MAPS_LOADER_OPTIONS)
  const [map, setMap] = useState<google.maps.Map | null>(null)
  const [zoom, setZoom] = useState(ADDRESS_ZOOM)

  // A key Google refuses reports itself only here, after the script has loaded (see
  // AddressMapPicker, which may be open over this page and sets the same callback).
  useEffect(() => {
    const previous = window.gm_authFailure
    window.gm_authFailure = onUnavailable

    return () => {
      window.gm_authFailure = previous
    }
  }, [onUnavailable])

  useEffect(() => {
    if (loadError) onUnavailable()
    if (loadError || isLoaded) return
    const timer = window.setTimeout(onUnavailable, LOAD_TIMEOUT_MS)

    return () => window.clearTimeout(timer)
  }, [isLoaded, loadError, onUnavailable])

  const homePoint = useMemo(() => (home ? { lat: home.latitude, lng: home.longitude } : null), [home])
  const points = useMemo<ShopPoint[]>(
    () =>
      entries.flatMap((entry) => {
        const { id, latitude, longitude } = entry.shop
        return latitude != null && longitude != null ? [{ id, lat: latitude, lng: longitude, entry }] : []
      }),
    [entries],
  )
  // The chosen shop always has its own pin, even inside a crowd.
  const groups = useMemo(() => {
    const selected = points.filter((point) => point.id === selectedId)
    return [...groupPins(points.filter((point) => point.id !== selectedId), zoom), ...groupPins(selected, zoom)]
  }, [points, selectedId, zoom])

  // Only on a new address or search: a filter or a tap must not throw away where the customer
  // has moved the map to.
  useEffect(() => {
    if (!map || !fitKey) return
    const reachable = points.filter((point) => canDeliverHere(point.entry.shop))
    const shown = reachable.length > 0 ? reachable : points

    if (shown.length === 0) {
      if (homePoint) {
        map.setCenter(homePoint)
        map.setZoom(ADDRESS_ZOOM)
      }
      return
    }

    const bounds = new google.maps.LatLngBounds()
    if (homePoint) bounds.extend(homePoint)
    for (const { lat, lng } of shown) bounds.extend({ lat, lng })
    map.fitBounds(bounds, 56)
    const listener = google.maps.event.addListenerOnce(map, 'idle', () => {
      if ((map.getZoom() ?? 0) > CLOSEST_FIT_ZOOM) map.setZoom(CLOSEST_FIT_ZOOM)
    })

    return () => listener.remove()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, fitKey])

  // Chosen in the list, or by a link: bring it into view.
  useEffect(() => {
    const point = selectedId ? points.find(({ id }) => id === selectedId) : null
    if (!map || !point) return
    // On a phone the shop's card covers the lower half, so its pin goes above the middle.
    const lift = window.matchMedia('(min-width: 1024px)').matches ? 0 : 100
    const degreesPerPixel = (360 / (256 * 2 ** (map.getZoom() ?? ADDRESS_ZOOM))) * Math.cos((point.lat * Math.PI) / 180)
    map.panTo({ lat: point.lat - lift * degreesPerPixel, lng: point.lng })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, selectedId])

  const handleZoom = useCallback(() => {
    const next = map?.getZoom()
    if (next != null) setZoom(next)
  }, [map])

  function openGroup(members: ShopPoint[]) {
    const closer = zoomToSplit(members, zoom)
    if (closer == null || !map) {
      onSelectGroup(members.map(({ id }) => id))
      return
    }
    map.panTo({
      lat: members.reduce((sum, { lat }) => sum + lat, 0) / members.length,
      lng: members.reduce((sum, { lng }) => sum + lng, 0) / members.length,
    })
    map.setZoom(closer)
  }

  function backToAddress() {
    if (!map || !homePoint) return
    map.panTo(homePoint)
    map.setZoom(ADDRESS_ZOOM)
  }

  if (!isLoaded) {
    return (
      <div className="flex h-full w-full animate-pulse items-center justify-center bg-ink-50 text-sm font-semibold text-ink-500">
        Loading map…
      </div>
    )
  }

  return (
    // Isolated: a pin's z-index must not lift it over the shop card.
    <div className="relative isolate h-full w-full">
      <GoogleMap
        mapContainerStyle={MAP_CONTAINER_STYLE}
        onLoad={(loaded) => {
          loaded.setCenter(homePoint ?? INDIA)
          loaded.setZoom(homePoint ? ADDRESS_ZOOM : 5)
          setMap(loaded)
        }}
        onUnmount={() => setMap(null)}
        onZoomChanged={handleZoom}
        options={MAP_OPTIONS}
      >
        {homePoint ? (
          <OverlayViewF getPixelPositionOffset={centreOffset} mapPaneName={OVERLAY_MOUSE_TARGET} position={homePoint} zIndex={15}>
            <HomePin />
          </OverlayViewF>
        ) : null}
        {groups.map((group) => {
          const [first] = group.members
          const isSelected = first.id === selectedId
          const isHovered = group.members.some(({ id }) => id === hoveredId)

          return (
            <ShopOverlay
              key={group.members.map(({ id }) => id).join()}
              lat={group.lat}
              lng={group.lng}
              zIndex={isSelected ? 30 : isHovered ? 20 : canDeliverHere(first.entry.shop) ? 10 : 5}
            >
              {group.members.length > 1 ? (
                <GroupPin entries={group.members.map(({ entry }) => entry)} onClick={() => openGroup(group.members)} />
              ) : (
                <MapPin
                  entry={first.entry}
                  isHovered={isHovered}
                  isSelected={isSelected}
                  onClick={() => onSelect(first.id)}
                />
              )}
            </ShopOverlay>
          )
        })}
      </GoogleMap>

      {homePoint ? (
        <button
          className="absolute left-3 top-3 z-40 inline-flex items-center gap-2 rounded-full border border-ink-100 bg-white px-4 py-2 text-xs font-bold text-ink-800 shadow-md transition hover:bg-nearkart-50 hover:text-nearkart-700"
          onClick={backToAddress}
          type="button"
        >
          <span aria-hidden="true">🏠</span>
          Back to my address
        </button>
      ) : null}
    </div>
  )
})

// Keeps one position object per pin: the library rebuilds an overlay when it gets a new one.
function ShopOverlay({ lat, lng, zIndex, children }: { lat: number; lng: number; zIndex: number; children: React.ReactNode }) {
  const position = useMemo(() => ({ lat, lng }), [lat, lng])

  return (
    <OverlayViewF getPixelPositionOffset={tipOffset} mapPaneName={OVERLAY_MOUSE_TARGET} position={position} zIndex={zIndex}>
      {children}
    </OverlayViewF>
  )
}
