import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'

import { uploadOrderPhoto } from '@/api/orders'
import { useAuthStore } from '@/store/authStore'
import { useCartStore } from '@/store/cartStore'
import { getApiErrorMessage } from '@/utils/api'
import { MAX_PHOTO_ITEMS_PER_ORDER, MAX_PHOTOS_PER_ITEM, makePhotoCartItem, resizePhoto } from '@/utils/photoItems'

interface AddPhotoItemProps {
  shopId: string
  shopName: string
  /** `card` is the large entry point on a shop page; `link` sits under a cart section. */
  variant?: 'card' | 'link'
}

export function AddPhotoItem({ shopId, shopName, variant = 'card' }: AddPhotoItemProps) {
  const [isOpen, setIsOpen] = useState(false)
  // Read from the cart, so the line clears itself once the order is placed or the item removed.
  const inCart = useCartStore((state) => state.carts[shopId]?.items.filter((item) => item.photo).length ?? 0)
  const role = useAuthStore((state) => state.user?.role)

  if (role && role !== 'CUSTOMER') return null

  return (
    <>
      {variant === 'card' ? (
        <div className="flex flex-wrap items-center gap-4 rounded-[2rem] border border-nearkart-200 bg-nearkart-50 p-5">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white text-2xl shadow-sm" aria-hidden>
            📷
          </div>
          <div className="min-w-[200px] flex-1">
            <p className="font-display text-lg font-bold text-ink-900">Can’t find it? Add a photo</p>
            <p className="text-sm text-ink-600">
              It goes in your cart. {shopName} sets the price and you approve it before anything is confirmed.
            </p>
            {inCart > 0 ? (
              <p className="mt-1 text-sm font-bold text-emerald-700" role="status">
                {inCart} photo {inCart === 1 ? 'item' : 'items'} in your cart. <Link className="underline" to="/cart">View cart</Link>
              </p>
            ) : null}
          </div>
          <button className="btn-primary h-12 px-6" onClick={() => setIsOpen(true)} type="button">
            Add photo item
          </button>
        </div>
      ) : (
        <button
          className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-nearkart-300 bg-nearkart-50/60 px-4 py-3 text-sm font-bold text-nearkart-700 transition hover:bg-nearkart-50"
          onClick={() => setIsOpen(true)}
          type="button"
        >
          📷 Add an item with photos
        </button>
      )}
      {isOpen ? (
        <PhotoItemDialog
          onClose={() => setIsOpen(false)}
          shopId={shopId}
          shopName={shopName}
        />
      ) : null}
    </>
  )
}

function PhotoItemDialog({
  shopId,
  shopName,
  onClose,
}: {
  shopId: string
  shopName: string
  onClose: () => void
}) {
  const location = useLocation()
  const role = useAuthStore((state) => state.user?.role)
  const addItem = useCartStore((state) => state.addItem)
  const existingPhotoItems = useCartStore(
    (state) => state.carts[shopId]?.items.filter((item) => item.photo).length ?? 0,
  )
  const [photos, setPhotos] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [quantity, setQuantity] = useState(1)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const isFull = existingPhotoItems >= MAX_PHOTO_ITEMS_PER_ORDER

  async function handleFiles(files: FileList | null) {
    const picked = Array.from(files ?? []).slice(0, MAX_PHOTOS_PER_ITEM - photos.length)
    if (picked.length === 0) return

    setUploading(true)
    setError(null)
    try {
      for (const file of picked) {
        const url = await uploadOrderPhoto(await resizePhoto(file))
        setPhotos((current) => [...current, url].slice(0, MAX_PHOTOS_PER_ITEM))
      }
    } catch (uploadError) {
      setError(getApiErrorMessage(uploadError, 'That photo could not be uploaded. Try another one.'))
    } finally {
      setUploading(false)
    }
  }

  function handleAdd() {
    const item = makePhotoCartItem({ shopId, shopName, urls: photos, note, quantity })
    addItem(item)
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink-900/50 backdrop-blur-sm sm:items-center sm:p-6">
      <div
        aria-label="Add an item with photos"
        aria-modal="true"
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-[2rem] bg-white p-6 shadow-2xl sm:rounded-[2rem]"
        role="dialog"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-2xl font-bold text-ink-900">Add an item with photos</h2>
            <p className="mt-1 text-sm text-ink-500">From {shopName}. They’ll set the price; you approve it.</p>
          </div>
          <button aria-label="Close" className="rounded-full px-3 py-1 text-xl text-ink-400 hover:bg-ink-50" onClick={onClose} type="button">
            ×
          </button>
        </div>

        {role !== 'CUSTOMER' ? (
          <div className="mt-6 space-y-4">
            <p className="text-sm text-ink-600">Sign in to add photos to your cart.</p>
            <Link className="btn-primary h-12 w-full" state={{ from: location }} to="/login">
              Sign in
            </Link>
          </div>
        ) : isFull ? (
          <p className="mt-6 text-sm text-ink-600">
            You can add up to {MAX_PHOTO_ITEMS_PER_ORDER} photo items per shop in one order.
          </p>
        ) : (
          <div className="mt-6 space-y-5">
            <div className="grid grid-cols-3 gap-3">
              {photos.map((url, index) => (
                <div key={url} className="relative aspect-square overflow-hidden rounded-2xl bg-ink-50">
                  <img alt={`Photo ${index + 1}`} className="h-full w-full object-cover" src={url} />
                  <button
                    aria-label={`Remove photo ${index + 1}`}
                    className="absolute right-1 top-1 h-7 w-7 rounded-full bg-ink-900/70 text-white"
                    onClick={() => setPhotos((current) => current.filter((entry) => entry !== url))}
                    type="button"
                  >
                    ×
                  </button>
                </div>
              ))}
              {photos.length < MAX_PHOTOS_PER_ITEM ? (
                <label className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-nearkart-300 bg-nearkart-50/60 text-center text-xs font-bold text-nearkart-700 focus-within:ring-2 focus-within:ring-nearkart-500">
                  <span className="text-2xl" aria-hidden>📷</span>
                  {uploading ? 'Uploading…' : photos.length === 0 ? 'Add photo' : 'Add another'}
                  <input
                    accept="image/*"
                    aria-label="Add photos"
                    className="sr-only"
                    disabled={uploading}
                    multiple
                    onChange={(event) => {
                      void handleFiles(event.target.files)
                      event.target.value = ''
                    }}
                    type="file"
                  />
                </label>
              ) : null}
            </div>

            <label className="block text-sm font-bold text-ink-700">
              What is it? <span className="font-normal text-ink-400">(optional)</span>
              <textarea
                className="mt-2 w-full rounded-2xl border border-ink-100 bg-ink-50/50 px-4 py-3 text-sm font-medium outline-none focus:border-nearkart-300 focus:bg-white"
                maxLength={500}
                onChange={(event) => setNote(event.target.value)}
                placeholder="Brand, size, colour — anything that helps the shop"
                rows={3}
                value={note}
              />
              <span className="mt-1 block text-xs font-medium text-ink-500">No tobacco, alcohol or medicines that need a prescription.</span>
            </label>

            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-ink-700">How many?</span>
              <div className="flex items-center gap-3">
                <button aria-label="Fewer" className="h-10 w-10 rounded-full border border-ink-100 text-lg font-bold" onClick={() => setQuantity((q) => Math.max(1, q - 1))} type="button">−</button>
                <span className="w-8 text-center text-lg font-bold" data-testid="photo-quantity">{quantity}</span>
                <button aria-label="More" className="h-10 w-10 rounded-full border border-ink-100 text-lg font-bold" onClick={() => setQuantity((q) => Math.min(99, q + 1))} type="button">+</button>
              </div>
            </div>

            {error ? <p className="text-sm text-accent-700" role="alert">{error}</p> : null}

            <button
              className="btn-primary h-12 w-full disabled:opacity-50"
              disabled={uploading || photos.length === 0}
              onClick={handleAdd}
              type="button"
            >
              Add to cart
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
