import { useState } from 'react'

import { setAvoidDriver, submitOrderReview } from '@/api/orders'
import { StarRating } from '@/components/StarRating'
import type { Order, OrderReviewSummary } from '@/types/order'
import { getApiErrorMessage } from '@/utils/api'
import { formatDateTime } from '@/utils/formatDateTime'

const STAR_VALUES = [1, 2, 3, 4, 5]
/** Up to this many stars, "Don't send this driver again" is offered. */
const UNHAPPY = 2

const driverFirstName = (order: Order) => order.driverName?.split(' ')[0] ?? null

function StarPicker({ label, rating, onChange }: { label: string; rating: number; onChange: (value: number) => void }) {
  const [hoverRating, setHoverRating] = useState(0)
  const shown = hoverRating || rating

  return (
    <div aria-label={label} role="group">
      <p className="text-sm font-bold text-ink-900">{label}</p>
      <div className="mt-1 flex items-center gap-1 text-3xl">
        {STAR_VALUES.map((value) => (
          <button
            aria-label={`${label}: ${value} star${value === 1 ? '' : 's'}`}
            aria-pressed={value === rating}
            className={`transition ${value <= shown ? 'text-sun-500' : 'text-ink-200'} hover:scale-110 active:scale-95`}
            key={value}
            onClick={() => onChange(value)}
            onMouseEnter={() => setHoverRating(value)}
            onMouseLeave={() => setHoverRating(0)}
            type="button"
          >
            ★
          </button>
        ))}
      </div>
    </div>
  )
}

/** Rate the shop and the driver of a delivered order. */
export function OrderReviewForm({ order, onReviewSubmitted }: {
  order: Order
  onReviewSubmitted: (review: OrderReviewSummary) => void
}) {
  const [rating, setRating] = useState(0)
  const [driverRating, setDriverRating] = useState(0)
  const [avoid, setAvoid] = useState(false)
  const [comment, setComment] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const driver = driverFirstName(order)
  const canAvoid = driverRating > 0 && driverRating <= UNHAPPY

  async function handleSubmit() {
    setIsSubmitting(true)
    setErrorMessage(null)

    try {
      const response = await submitOrderReview(order.id, {
        rating,
        comment: comment.trim() || undefined,
        ...(driverRating > 0 ? { driverRating, avoidDriver: canAvoid && avoid } : {}),
      })

      onReviewSubmitted(response.item)
    } catch (error) {
      setErrorMessage(getApiErrorMessage(error, 'Unable to submit your review right now.'))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="rounded-[2rem] border border-ink-100 bg-white p-8 shadow-[var(--shadow-card)]">
      <h3 className="font-display text-xl font-bold text-ink-900">How was this order?</h3>

      <div className="mt-6 space-y-5">
        <StarPicker label={order.shopName} onChange={setRating} rating={rating} />
        {driver ? <StarPicker label={`${driver}, your driver`} onChange={setDriverRating} rating={driverRating} /> : null}
        {canAvoid ? (
          <label className="flex items-center gap-3 text-sm text-ink-700">
            <input checked={avoid} className="h-5 w-5 accent-nearkart-600" onChange={(event) => setAvoid(event.target.checked)} type="checkbox" />
            Don&apos;t send {driver} to me again
          </label>
        ) : null}
      </div>

      <textarea
        aria-label="Your words about the shop"
        className="field-input mt-6 min-h-24 resize-y"
        maxLength={2000}
        onChange={(event) => setComment(event.target.value)}
        placeholder="Anything to add about the shop? (optional)"
        rows={3}
        value={comment}
      />
      <p className="mt-2 text-xs text-ink-500">
        Everyone can read what you write about the shop. The driver doesn&apos;t see who gave the stars.
      </p>

      {errorMessage ? (
        <p className="mt-3 text-sm font-medium text-accent-600">{errorMessage}</p>
      ) : null}

      <button
        className="btn-primary mt-6 h-12 w-full sm:w-auto sm:px-8"
        disabled={isSubmitting || rating === 0}
        onClick={() => void handleSubmit()}
        type="button"
      >
        {isSubmitting ? 'Sending…' : rating > 0 ? 'Send review' : 'Choose the stars first'}
      </button>
    </div>
  )
}

export function SubmittedOrderReview({ order, review, onChanged }: {
  order: Order
  review: OrderReviewSummary
  onChanged: (review: OrderReviewSummary) => void
}) {
  const [isChanging, setIsChanging] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const driver = driverFirstName(order)

  async function allowDriverAgain() {
    setIsChanging(true)
    setErrorMessage(null)
    try {
      await setAvoidDriver(order.id, false)
      onChanged({ ...review, avoidDriver: false })
    } catch (error) {
      setErrorMessage(getApiErrorMessage(error, "This couldn't be changed. Please try again."))
    } finally {
      setIsChanging(false)
    }
  }

  return (
    <div className="space-y-4 rounded-[2rem] border border-ink-100 bg-white p-8 shadow-[var(--shadow-card)]">
      <div className="flex items-center justify-between gap-4">
        <h3 className="font-display text-xl font-bold text-ink-900">Your review</h3>
        <StarRating value={review.rating} />
      </div>
      {review.driverRating && driver ? (
        <div className="flex items-center justify-between gap-4 text-sm font-bold text-ink-700">
          {driver}, your driver
          <StarRating value={review.driverRating} />
        </div>
      ) : null}
      {review.comment ? (
        <p className="text-sm leading-relaxed text-ink-600">"{review.comment}"</p>
      ) : (
        <p className="text-sm italic text-ink-400">No written comment.</p>
      )}
      <p className="text-xs font-medium text-ink-400">Submitted on {formatDateTime(review.createdAt)}</p>
      {review.shopReply ? (
        <div className="rounded-2xl bg-ink-50 p-4">
          <p className="text-xs font-bold text-ink-700">{order.shopName} answered</p>
          <p className="mt-1 text-sm leading-relaxed text-ink-600">{review.shopReply}</p>
        </div>
      ) : null}
      {review.avoidDriver && driver ? (
        <p className="flex flex-wrap items-center justify-between gap-3 text-sm text-ink-600">
          {driver} won&apos;t bring your orders any more.
          <button className="font-bold text-nearkart-700 underline underline-offset-4 disabled:opacity-60" disabled={isChanging} onClick={() => void allowDriverAgain()} type="button">
            Undo
          </button>
        </p>
      ) : null}
      {errorMessage ? <p className="text-sm font-medium text-accent-600">{errorMessage}</p> : null}
    </div>
  )
}
