import type { CartItem } from '@/types/cart'
import type { Order } from '@/types/order'

/** A cancelled or rejected order didn't buy anything, so its cart is still waiting to be ordered. */
export function isOrderNotPlaced(order: Order) {
  return order.status === 'CANCELLED' || order.status === 'REJECTED'
}

/**
 * What the cart holds beyond an order that already exists. A checkout whose response was lost can
 * be edited before it is retried, so only the quantities the order covers may leave the cart.
 */
export function itemsNotInOrder(cartItems: CartItem[], order: Order): CartItem[] {
  const lines = order.items.map((line) => ({ ...line }))

  return cartItems.flatMap((item) => {
    // A photo item is in the order when an order line carries its first photo.
    if (item.photo) {
      const covered = lines.some((line) => line.photoUrls?.[0] === item.photo!.urls[0])
      return covered ? [] : [item]
    }

    let quantity = item.quantity

    for (const line of lines) {
      if (line.inventoryProductId !== item.productId) continue
      if (line.inventoryVariantId && item.variantId && line.inventoryVariantId !== item.variantId) continue

      const covered = Math.min(quantity, line.quantity)
      quantity -= covered
      line.quantity -= covered
    }

    return quantity > 0 ? [{ ...item, quantity }] : []
  })
}
