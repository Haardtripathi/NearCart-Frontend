import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import { getListOptions, matchList, readListPhoto, type ListMatch } from '@/api/shoppingList'
import { QuantityControl } from '@/components/cart/QuantityControl'
import { ProductImage } from '@/components/shop/ProductImage'
import { VegMark } from '@/components/shop/VegMark'
import { useDeliveryCoordinates } from '@/hooks/useDeliveryCoordinates'
import { useCartStore } from '@/store/cartStore'
import { formatCurrency } from '@/utils/formatCurrency'
import { packSizeLabel } from '@/utils/packSize'
import { canOrderFrom, getShopOpenLabel } from '@/utils/shopAvailability'
import { getApiErrorMessage } from '@/utils/api'

type ShopMatch = ListMatch['shops'][number]
interface Choice {
  option: number
  variantId: string
  quantity: number
}

/** The server reads up to 5 MB, phones take bigger photos: shrink them first. */
async function shrink(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.75))
  return blob ? new File([blob], 'list.jpg', { type: 'image/jpeg' }) : file
}

/** A typed, pasted or photographed list: the nearby shops with most of it, and what goes in the cart. */
export function ShoppingListPage() {
  const [params] = useSearchParams()
  const onlyShopId = params.get('shop') || undefined
  const navigate = useNavigate()
  const { coordinates } = useDeliveryCoordinates()
  const addItem = useCartStore((state) => state.addItem)
  const fileInput = useRef<HTMLInputElement | null>(null)

  const [canPhoto, setCanPhoto] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState<'photo' | 'match' | null>(null)
  const [error, setError] = useState('')
  const [result, setResult] = useState<ListMatch | null>(null)
  const [shopId, setShopId] = useState('')
  const [choices, setChoices] = useState<Record<string, Choice>>({})

  useEffect(() => {
    let isCurrent = true
    getListOptions().then(({ photo }) => isCurrent && setCanPhoto(photo), () => undefined)
    return () => {
      isCurrent = false
    }
  }, [])

  async function find() {
    if (!coordinates) {
      setError('Choose your delivery address first, at the top of the page.')
      return
    }
    setBusy('match')
    setError('')
    try {
      const found = await matchList({ text: text.trim(), lat: coordinates.latitude, lng: coordinates.longitude, shopId: onlyShopId })
      setResult(found)
      setChoices({})
      setShopId(found.shops[0]?.shop.id ?? '')
    } catch (failed) {
      setError(getApiErrorMessage(failed, "Couldn't check the shops. Try again."))
    } finally {
      setBusy(null)
    }
  }

  async function readPhoto(file: File | undefined) {
    if (!file) return
    setBusy('photo')
    setError('')
    try {
      const lines = await readListPhoto(await shrink(file))
      setText((current) => [current.trim(), ...lines].filter(Boolean).join('\n'))
    } catch (failed) {
      setError(getApiErrorMessage(failed, "Couldn't read the photo. Try again, or type your list."))
    } finally {
      setBusy(null)
    }
  }

  const rowsOf = (entry: ShopMatch) =>
    entry.lines.map((line) => {
      const first = line.options[0].pick
      const choice = choices[`${entry.shop.id}:${line.line}`] ?? { option: 0, variantId: first.variantId, quantity: first.quantity }
      const { product, pick } = line.options[choice.option]
      const variant = product.variants.find((size) => size.id === choice.variantId)
      return { line, choice, product, pick, variant, price: variant?.price ?? product.price, most: variant?.stock.availableQty ?? product.availableQty }
    })
  const totalOf = (entry: ShopMatch) => rowsOf(entry).reduce((sum, row) => sum + row.price * row.choice.quantity, 0)
  const shown = result?.shops.find((entry) => entry.shop.id === shopId)
  const rows = shown ? rowsOf(shown) : []
  const count = rows.filter((row) => row.choice.quantity > 0).length
  const missing = result && shown ? result.lines.filter((_line, index) => !shown.lines.some((found) => found.line === index)) : []

  function addAll(entry: ShopMatch) {
    for (const { product, variant, choice, price, most } of rowsOf(entry)) {
      if (choice.quantity < 1) continue
      const size = packSizeLabel(product, variant)
      addItem({
        cartItemId: `${product.id}:${choice.variantId}`,
        productId: product.id,
        variantId: choice.variantId,
        shopId: entry.shop.id,
        shopName: entry.shop.name,
        name: variant && !variant.isDefault ? `${product.name} (${variant.name})` : product.name,
        description: product.description,
        brand: product.brand?.name ?? null,
        category: product.category?.name ?? null,
        unitLabel: size,
        image: variant?.imageUrl ?? product.image,
        price,
        mrp: variant?.mrp ?? product.mrp,
        stockQty: most,
        stockStatus: variant?.stock.stockStatus ?? product.stockStatus,
        quantity: choice.quantity,
      })
    }
    navigate('/cart')
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900 sm:text-3xl">Shopping list</h1>
        <p className="mt-1 text-sm text-ink-500">
          {onlyShopId ? 'Write what you need. We look for it in this shop.' : 'Write what you need. We find the shop near you that has most of it.'}
        </p>
      </header>

      {result ? null : (
        <section className="space-y-4 rounded-3xl border border-ink-100 bg-white p-5">
          <textarea
            aria-label="Your shopping list, one thing on each line"
            className="min-h-56 w-full rounded-2xl border border-ink-200 p-4 text-base leading-7 text-ink-900"
            maxLength={3000}
            onChange={(event) => setText(event.target.value)}
            placeholder={'Milk 1 litre\nAtta 5 kg\nMaggi 2 packets\nEggs 1 dozen'}
            value={text}
          />
          <p className="text-xs text-ink-500">One thing on each line. English, Hindi or Gujarati. You can paste a list from WhatsApp.</p>
          <div className="flex flex-wrap gap-3">
            <button className="btn-primary h-12 px-6" disabled={!text.trim() || busy !== null} onClick={() => void find()} type="button">
              {busy === 'match' ? 'Looking…' : onlyShopId ? 'Find these' : 'Find shops'}
            </button>
            {canPhoto ? (
              <button className="btn-secondary h-12 px-6" disabled={busy !== null} onClick={() => fileInput.current?.click()} type="button">
                {busy === 'photo' ? 'Reading your list…' : 'Photo of a list'}
              </button>
            ) : null}
          </div>
          <input
            accept="image/*"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              void readPhoto(file)
            }}
            ref={fileInput}
            type="file"
          />
        </section>
      )}
      {error ? <p className="text-sm font-semibold text-accent-700" role="alert">{error}</p> : null}

      {result && !shown ? (
        <section className="space-y-4 rounded-3xl border border-dashed border-ink-200 p-8 text-center">
          <p className="font-bold text-ink-900">{onlyShopId ? 'This shop has none of these' : 'No shop near you has these now'}</p>
          <p className="text-sm text-ink-500">Check the spelling, or write simpler names.</p>
          <button className="btn-secondary h-11 px-6" onClick={() => setResult(null)} type="button">Change the list</button>
        </section>
      ) : null}

      {result && shown ? (
        <>
          <div className="flex gap-3 overflow-x-auto pb-1">
            {result.shops.map((entry) => (
              <button
                aria-pressed={entry.shop.id === shown.shop.id}
                className={`w-56 shrink-0 rounded-2xl border-2 p-4 text-left ${entry.shop.id === shown.shop.id ? 'border-nearkart-600 bg-nearkart-50' : 'border-ink-100 bg-white'}`}
                key={entry.shop.id}
                onClick={() => setShopId(entry.shop.id)}
                type="button"
              >
                <span className="block truncate font-bold text-ink-900">{entry.shop.name}</span>
                <span className="block text-sm text-ink-600">{entry.found} of {result.lines.length} · {formatCurrency(totalOf(entry))}</span>
                {canOrderFrom(entry.shop) ? null : <span className="block text-xs font-semibold text-accent-700">{getShopOpenLabel(entry.shop)}</span>}
              </button>
            ))}
          </div>

          <ul className="divide-y divide-ink-100 rounded-3xl border border-ink-100 bg-white px-5">
            {rows.map(({ line, choice, product, pick, variant, price, most }) => {
              const set = (next: Partial<Choice>) =>
                setChoices((current) => ({ ...current, [`${shown.shop.id}:${line.line}`]: { ...choice, ...next } }))
              const asked = result.lines[line.line].text
              const others = line.options.flatMap((option, index) =>
                (option.product.variants.length > 0 ? option.product.variants.filter((size) => size.stock.availableQty > 0) : [undefined]).map((size) => {
                  const variantId = size?.id ?? option.product.variantId
                  return {
                    value: `${index}|${variantId}`,
                    label: [option.product.name, packSizeLabel(option.product, size), formatCurrency(size?.price ?? option.product.price)].filter(Boolean).join(' · '),
                    choice: { option: index, variantId, quantity: option.pick.variantId === variantId ? option.pick.quantity : 1 },
                  }
                }),
              )
              return (
                <li className={`flex flex-wrap items-center gap-4 py-4 ${choice.quantity === 0 ? 'opacity-60' : ''}`} key={line.line}>
                  <ProductImage category={product.category?.name} className="h-16 w-16 rounded-xl" image={variant?.imageUrl ?? product.image} name={product.name} />
                  <div className="min-w-48 flex-1">
                    <p className="text-xs font-semibold text-ink-500">{asked}</p>
                    <p className="flex items-center gap-1.5 font-bold text-ink-900"><VegMark foodType={product.foodType} />{product.name}</p>
                    <p className="text-sm text-ink-600">{[packSizeLabel(product, variant), formatCurrency(price)].filter(Boolean).join(' · ')}</p>
                    {!pick.exact && pick.variantId === choice.variantId ? <p className="text-xs font-semibold text-amber-700">Check the amount</p> : null}
                    {others.length > 1 ? (
                      <select
                        aria-label={`Something else for ${asked}`}
                        className="mt-1 max-w-full rounded-lg border border-ink-200 bg-white px-2 py-1.5 text-xs text-ink-700"
                        onChange={(event) => set(others.find((other) => other.value === event.target.value)!.choice)}
                        value={`${choice.option}|${choice.variantId}`}
                      >
                        {others.map((other) => <option key={other.value} value={other.value}>{other.label}</option>)}
                      </select>
                    ) : null}
                  </div>
                  {choice.quantity > 0 ? (
                    <QuantityControl
                      canRemove
                      max={most}
                      onChange={(quantity) => set({ quantity })}
                      onDecrease={() => set({ quantity: choice.quantity - 1 })}
                      onIncrease={() => set({ quantity: choice.quantity + 1 })}
                      quantity={choice.quantity}
                    />
                  ) : (
                    <button className="btn-secondary h-10 px-4" onClick={() => set({ quantity: 1 })} type="button">Add</button>
                  )}
                </li>
              )
            })}
          </ul>
          {missing.length > 0 ? <p className="text-sm text-ink-600"><strong>Not in this shop now:</strong> {missing.map((line) => line.text).join(', ')}</p> : null}
          {result.leftOut > 0 ? <p className="text-sm text-ink-600">The last {result.leftOut} lines were left out. Send them as a second list.</p> : null}
          <div className="flex flex-wrap gap-3">
            <button className="btn-primary h-12 px-6" disabled={count === 0} onClick={() => addAll(shown)} type="button">
              {count > 0 ? `Add ${count} to cart · ${formatCurrency(totalOf(shown))}` : 'Nothing chosen'}
            </button>
            <button className="btn-secondary h-12 px-6" onClick={() => setResult(null)} type="button">Change the list</button>
            <Link className="self-center text-sm font-bold text-nearkart-700 underline underline-offset-4" to={`/shops/${shown.shop.slug}`}>See this shop</Link>
          </div>
        </>
      ) : null}
    </div>
  )
}
