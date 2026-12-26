/** The few words under a price: the shop's own limit ("At most 2 per order"), or what is left. */
export function stockNote(availableQty: number, maxPerOrder?: number | null): string | null {
  if (availableQty <= 0) return null
  // The server already caps `availableQty` at the limit, so fewer than that means the shelf is the limit.
  if (maxPerOrder && availableQty >= maxPerOrder) return `At most ${maxPerOrder} per order`
  return availableQty <= 5 ? `Only ${availableQty} left` : null
}
