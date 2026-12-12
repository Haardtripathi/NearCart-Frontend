/**
 * Photo items: things the customer adds to their cart by photographing them. They sit in the same
 * per-shop cart as catalog items, with no price until the shop sets one after the order is placed.
 */
import type { CartItem } from '@/types/cart'

export const MAX_PHOTOS_PER_ITEM = 3
export const MAX_PHOTO_ITEMS_PER_ORDER = 10

export function isPhotoItem(item: CartItem): boolean {
  return Boolean(item.photo)
}

export function makePhotoCartItem(input: {
  shopId: string
  shopName: string
  urls: string[]
  note: string
  quantity: number
}): CartItem {
  const id = `photo:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

  return {
    cartItemId: id,
    productId: id,
    variantId: null,
    shopId: input.shopId,
    shopName: input.shopName,
    name: input.note.trim() || 'Item from your photo',
    description: null,
    brand: null,
    category: null,
    unitLabel: null,
    image: input.urls[0] ?? null,
    price: 0,
    mrp: null,
    stockQty: 99,
    stockStatus: 'IN_STOCK',
    quantity: input.quantity,
    photo: { urls: input.urls, note: input.note.trim() },
  }
}

export function toPhotoItemPayload(items: CartItem[]) {
  return items.flatMap((item) =>
    item.photo ? [{ note: item.photo.note || undefined, quantity: item.quantity, photos: item.photo.urls }] : [],
  )
}

const MAX_EDGE = 1600

/** Shrinks a picked photo to a JPEG the server will accept (phone photos can be 10 MB+). */
export async function resizePhoto(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not read that photo'))), 'image/jpeg', 0.82)
  })
}
