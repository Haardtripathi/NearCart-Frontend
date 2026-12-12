import { useState } from 'react'

import { respondToPhotoItems } from '@/api/orders'
import type { Order, OrderItem } from '@/types/order'
import { getApiErrorMessage } from '@/utils/api'
import { formatCurrency } from '@/utils/formatCurrency'

export function PhotoThumbnails({ urls, label }: { urls: string[]; label: string }) {
  return (
    <div className="flex gap-2">
      {urls.map((url, index) => (
        <a key={url} className="h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-ink-50" href={url} rel="noreferrer" target="_blank">
          <img alt={`${label}, photo ${index + 1}`} className="h-full w-full object-cover" src={url} />
        </a>
      ))}
    </div>
  )
}

/** Where an order's photo items stand, and — once the shop has priced them — the customer's say. */
export function PhotoPricesCard({ order, onAnswered }: { order: Order; onAnswered: () => Promise<void> }) {
  const priced = order.items.filter((item) => item.photoStatus === 'PRICED')
  const waiting = order.items.filter((item) => item.photoStatus === 'WAITING')
  const [removed, setRemoved] = useState<Set<string>>(new Set())
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (order.status !== 'PENDING_CONFIRMATION' || (priced.length === 0 && waiting.length === 0)) return null

  if (priced.length === 0) {
    return (
      <div className="rounded-[2.5rem] border border-nearkart-100 bg-nearkart-50/50 p-6" role="status">
        <p className="font-bold text-ink-900">Waiting for {order.shopName} to price your photo items</p>
        <p className="mt-1 text-sm text-ink-600">We’ll notify you. Nothing is added to your bill until you accept the price.</p>
      </div>
    )
  }

  const accepted = priced.filter((item) => !removed.has(item.id))
  const added = accepted.reduce((sum, item) => sum + item.price * item.quantity, 0)
  const cancelsOrder = accepted.length === 0 && order.items.every((item) => item.photoStatus)

  function toggle(item: OrderItem) {
    setRemoved((current) => {
      const next = new Set(current)
      if (next.has(item.id)) next.delete(item.id)
      else next.add(item.id)
      return next
    })
  }

  async function submit() {
    if (cancelsOrder && !window.confirm('Removing every item cancels this order. Continue?')) return
    setSending(true)
    setError(null)
    try {
      await respondToPhotoItems(order.id, accepted.map((item) => item.id))
      await onAnswered()
    } catch (submitError) {
      setError(getApiErrorMessage(submitError, "We couldn't send your answer to the shop."))
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="rounded-[2.5rem] border border-amber-200 bg-amber-50/60 p-6 sm:p-8">
      <p className="text-[10px] font-bold uppercase tracking-wider text-amber-700">Action needed</p>
      <h3 className="mt-1 font-display text-xl font-bold text-ink-900">{order.shopName} sent prices</h3>
      <p className="mt-1 text-sm text-ink-600">Keep what you want. The shop starts packing after you answer.</p>

      <ul className="mt-5 space-y-3">
        {priced.map((item) => {
          const isRemoved = removed.has(item.id)
          return (
            <li key={item.id} className={`flex flex-wrap items-center gap-4 rounded-2xl border bg-white p-4 ${isRemoved ? 'border-ink-100 opacity-60' : 'border-amber-200'}`}>
              <PhotoThumbnails label={item.name} urls={item.photoUrls} />
              <div className="min-w-[140px] flex-1">
                <p className="font-bold text-ink-900">{item.name}</p>
                <p className="text-sm text-ink-500">
                  {formatCurrency(item.price)} × {item.quantity} ={' '}
                  <span className={`font-bold text-ink-900 ${isRemoved ? 'line-through' : ''}`}>{formatCurrency(item.price * item.quantity)}</span>
                </p>
              </div>
              <button className="rounded-full border border-ink-200 px-4 py-2 text-sm font-bold text-ink-700" onClick={() => toggle(item)} type="button">
                {isRemoved ? 'Add back' : 'Remove'}
              </button>
            </li>
          )
        })}
        {order.items.filter((item) => item.photoStatus === 'UNAVAILABLE').map((item) => (
          <li key={item.id} className="flex items-center gap-4 rounded-2xl border border-ink-100 bg-white p-4 text-sm text-ink-500">
            <PhotoThumbnails label={item.name} urls={item.photoUrls.slice(0, 1)} />
            <span><span className="font-bold text-rose-700">Not available:</span> {item.name}</span>
          </li>
        ))}
      </ul>

      <div className="mt-5 flex justify-between border-t border-amber-200 pt-4 text-sm">
        <span className="text-ink-600">Total to pay</span>
        <span className="text-lg font-bold text-ink-900">{formatCurrency(order.totalAmount + added)}</span>
      </div>
      {error ? <p className="mt-3 text-sm text-accent-700" role="alert">{error}</p> : null}
      <button
        className={`mt-4 h-12 w-full rounded-xl text-sm font-bold text-white disabled:opacity-60 ${cancelsOrder ? 'bg-rose-600' : 'bg-nearkart-600'}`}
        disabled={sending}
        onClick={() => void submit()}
        type="button"
      >
        {sending ? 'Sending…' : cancelsOrder ? 'Cancel order' : accepted.length === 0 ? 'Continue without these items' : `Accept and add ${formatCurrency(added)}`}
      </button>
    </div>
  )
}
