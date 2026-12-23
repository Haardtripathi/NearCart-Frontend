/** Grouping of map pins that would cover each other at a zoom level. Pure maths, no Google. */

export interface MapPoint {
  id: string
  lat: number
  lng: number
}

export interface PinGroup<T extends MapPoint> {
  // The place of the first member, so a pin stays put when others join it.
  lat: number
  lng: number
  members: T[]
}

// About the size of one pin on screen, in pixels.
const PIN_WIDTH = 84
const PIN_HEIGHT = 42
const MAX_ZOOM = 20

function toPixel(point: MapPoint, zoom: number) {
  const size = 256 * 2 ** zoom
  const sine = Math.sin((point.lat * Math.PI) / 180)

  return {
    x: ((point.lng + 180) / 360) * size,
    y: (0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)) * size,
  }
}

export function groupPins<T extends MapPoint>(points: T[], zoom: number): PinGroup<T>[] {
  const groups: Array<PinGroup<T> & { x: number; y: number }> = []

  for (const point of points) {
    const { x, y } = toPixel(point, zoom)
    const covering = groups.find(
      (group) => Math.abs(group.x - x) < PIN_WIDTH && Math.abs(group.y - y) < PIN_HEIGHT,
    )

    if (covering) covering.members.push(point)
    else groups.push({ lat: point.lat, lng: point.lng, members: [point], x, y })
  }

  return groups.map(({ lat, lng, members }) => ({ lat, lng, members }))
}

/** The first closer zoom that pulls these pins apart, or null when they share one spot. */
export function zoomToSplit(points: MapPoint[], zoom: number): number | null {
  for (let next = Math.floor(zoom) + 1; next <= MAX_ZOOM; next += 1) {
    if (groupPins(points, next).length > 1) return next
  }

  return null
}
