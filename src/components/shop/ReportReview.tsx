import { useState } from 'react'

import { reportReview, type ReviewReportReason } from '@/api/shops'
import { getApiErrorMessage } from '@/utils/api'

const REASONS: Array<{ value: ReviewReportReason; label: string }> = [
  { value: 'RUDE', label: "It's rude or hateful" },
  { value: 'PRIVATE', label: "It shows someone's private details" },
  { value: 'NOT_TRUE', label: "It's not true, or an advert" },
  { value: 'OTHER', label: 'Something else' },
]

const linkClass = 'mt-3 text-xs font-bold text-ink-400 underline-offset-2 hover:underline'

/** "Report" under a review. NearCart decides what happens with the words. */
export function ReportReview({ reviewId }: { reviewId: string }) {
  const [state, setState] = useState<'closed' | 'open' | 'sending' | 'sent'>('closed')
  const [problem, setProblem] = useState<string | null>(null)

  async function send(reason: ReviewReportReason) {
    setState('sending')
    setProblem(null)
    try {
      await reportReview(reviewId, reason)
      setState('sent')
    } catch (error) {
      setProblem(getApiErrorMessage(error, "That didn't work. Try again."))
      setState('open')
    }
  }

  if (state === 'sent') {
    return (
      <p className="mt-3 text-xs font-bold text-ink-500" role="status">
        Thank you. NearCart will look at it.
      </p>
    )
  }
  if (state === 'closed') {
    return (
      <button className={linkClass} onClick={() => setState('open')} type="button">
        Report
      </button>
    )
  }
  return (
    <div className="mt-4 rounded-2xl border border-ink-100 p-4">
      <p className="text-sm font-bold text-ink-900">What's wrong with this review?</p>
      <p className="mt-1 text-xs text-ink-500">The shop and the writer are not told who reported it.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {REASONS.map((reason) => (
          <button
            className="min-h-10 rounded-xl border border-ink-100 px-4 text-sm font-semibold text-ink-700 hover:bg-ink-50 disabled:opacity-60"
            disabled={state === 'sending'}
            key={reason.value}
            onClick={() => void send(reason.value)}
            type="button"
          >
            {reason.label}
          </button>
        ))}
      </div>
      {problem ? (
        <p className="mt-3 text-sm text-accent-700" role="alert">
          {problem}
        </p>
      ) : null}
      <button className={linkClass} disabled={state === 'sending'} onClick={() => setState('closed')} type="button">
        Don't report
      </button>
    </div>
  )
}
