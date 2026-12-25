import { useState } from 'react'

import type { Order, OrderPartialFulfilment, OrderReplacement } from '@/types/order'
import { formatCurrency } from '@/utils/formatCurrency'
import { formatDateTime } from '@/utils/formatDateTime'

interface PartialProposalCardProps {
  order: Order
  proposal: OrderPartialFulfilment
  pendingAction: 'accept' | 'decline' | null
  onAccept: (replacementIds: string[]) => void
  onDecline: () => void
}

/** "Take this instead": two equal answers and nothing chosen beforehand, because it costs money. */
function Offer({ offer, taken, disabled, onChoose }: {
  offer: OrderReplacement
  taken: boolean | undefined
  disabled: boolean
  onChoose: (take: boolean) => void
}) {
  return (
    <div className="mt-2 rounded-2xl border border-amber-200 bg-white p-4">
      <p className="text-xs font-bold text-amber-800">Take this instead?</p>
      <div className="mt-2 flex items-center gap-3">
        {offer.imageUrl ? (
          <img alt="" className="h-14 w-14 shrink-0 rounded-xl object-cover" src={offer.imageUrl} />
        ) : null}
        <div className="min-w-0 flex-1">
          <p className="font-bold text-ink-900">{offer.name}</p>
          <p className="text-xs text-ink-500">
            {[offer.size, `× ${offer.quantity}`, `${formatCurrency(offer.unitPrice)} each`].filter(Boolean).join(' · ')}
          </p>
        </div>
        <span className="shrink-0 font-bold text-ink-900">{formatCurrency(offer.lineTotal)}</span>
      </div>
      <div aria-label={`${offer.name} instead of ${offer.forName}`} className="mt-3 flex flex-wrap gap-2" role="radiogroup">
        {([[true, 'Yes, take it'], [false, 'No, leave out']] as const).map(([take, label]) => (
          <button
            key={label}
            aria-checked={taken === take}
            className={`rounded-full border-2 px-4 py-2 text-sm font-bold transition disabled:opacity-60 ${
              taken === take
                ? 'border-nearkart-500 bg-nearkart-50 text-nearkart-700'
                : 'border-ink-100 bg-white text-ink-700 hover:border-ink-200'
            }`}
            disabled={disabled}
            onClick={() => onChoose(take)}
            role="radio"
            type="button"
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}

/** The shop can't send everything: what is missing, what it offers instead, and what is then paid. */
export function PartialProposalCard({ order, proposal, pendingAction, onAccept, onDecline }: PartialProposalCardProps) {
  /** `itemId` of an offer -> taken or left out. Absent = not answered yet. */
  const [choices, setChoices] = useState<Record<string, boolean>>({})
  const offers = proposal.replacements ?? []
  const taken = offers.filter((offer) => choices[offer.itemId])
  const extra = taken.reduce((sum, offer) => sum + offer.lineTotal, 0)
  const undecided = offers.some((offer) => choices[offer.itemId] === undefined)
  const nothingLeft = !undecided && proposal.proposedTotal + extra <= 0
  // The rule of one half is the server's: with "send the rest" no answer means the rest comes.
  const restComes =
    order.ifMissing === 'SEND_REST' &&
    offers.length > 0 &&
    proposal.proposedTotal > 0 &&
    proposal.proposedTotal * 2 >= proposal.originalTotal
  const busy = pendingAction !== null
  const payable = (proposal.proposedAmountPayable ?? proposal.proposedTotal) + extra

  const offerFor = (itemId: string) => {
    const offer = offers.find((each) => each.itemId === itemId)
    return offer ? (
      <Offer
        disabled={busy}
        offer={offer}
        onChoose={(take) => setChoices((current) => ({ ...current, [itemId]: take }))}
        taken={choices[itemId]}
      />
    ) : null
  }

  return (
    <div className="rounded-[2.5rem] border border-amber-200 bg-amber-50/60 p-6 shadow-sm sm:p-8" data-testid="partial-proposal">
      <p className="text-[10px] font-bold uppercase tracking-wider text-amber-700">Your answer is needed</p>
      <h3 className="mt-1 font-display text-xl font-bold text-ink-900">
        {offers.length > 0
          ? `${order.shopName} is short of ${offers.length === 1 ? offers[0]!.forName : 'some items'} and offers something else`
          : `${order.shopName} can't supply your whole order`}
      </h3>
      <p className="mt-2 text-sm text-ink-600">
        Please answer by {formatDateTime(proposal.expiresAt)}, or{' '}
        {restComes ? 'you get the rest without it' : 'the order is cancelled'}. If you cancel, you pay nothing.
      </p>
      {proposal.note ? <p className="mt-3 rounded-xl bg-white p-3 text-sm italic text-ink-600">"{proposal.note}"</p> : null}

      <ul className="mt-4 space-y-4 text-sm">
        {(proposal.removedItems ?? []).map((item) => (
          <li key={item.itemId}>
            <div className="flex justify-between gap-4">
              <span className="text-ink-700">
                <span className="font-semibold text-rose-700">Not available:</span> {item.name}
                {item.variantName ? ` (${item.variantName})` : ''} × {item.quantity}
                {item.reason ? `, ${item.reason}` : ''}
              </span>
              <span className="text-ink-400 line-through">{formatCurrency(item.lineTotal)}</span>
            </div>
            {offerFor(item.itemId)}
          </li>
        ))}
        {(proposal.reducedItems ?? []).map((item) => (
          <li key={item.itemId}>
            <div className="flex justify-between gap-4">
              <span className="text-ink-700">
                <span className="font-semibold text-amber-700">Fewer units:</span> {item.name}
                {item.variantName ? ` (${item.variantName})` : ''}, {item.toQuantity} instead of {item.fromQuantity}
              </span>
              <span className="font-semibold text-ink-900">{formatCurrency(item.lineTotal)}</span>
            </div>
            {offerFor(item.itemId)}
          </li>
        ))}
      </ul>

      {nothingLeft ? (
        <p className="mt-4 border-t border-amber-200 pt-4 text-sm font-semibold text-amber-900" role="alert">
          Nothing is left in this order. Take something instead, or cancel it.
        </p>
      ) : (
        <div className="mt-4 flex justify-between border-t border-amber-200 pt-4 text-sm">
          <span className="text-ink-600">You pay</span>
          <span className="font-bold text-ink-900">
            {formatCurrency(payable)}
            {payable !== order.totalAmount ? (
              <span className="ml-2 text-xs font-normal text-ink-400 line-through">{formatCurrency(order.totalAmount)}</span>
            ) : null}
          </span>
        </div>
      )}

      <div className="mt-6 flex flex-wrap gap-3">
        <button
          className="rounded-xl bg-nearkart-600 px-5 py-3 text-sm font-bold text-white transition hover:bg-nearkart-700 disabled:cursor-not-allowed disabled:opacity-60"
          disabled={busy || undecided || nothingLeft}
          onClick={() => onAccept(taken.map((offer) => offer.itemId))}
          type="button"
        >
          {pendingAction === 'accept' ? 'Sending…' : undecided ? 'Choose yes or no first' : 'Accept the new order'}
        </button>
        <button
          className="rounded-xl border border-rose-200 bg-white px-5 py-3 text-sm font-bold text-rose-700 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60"
          disabled={busy}
          onClick={onDecline}
          type="button"
        >
          {pendingAction === 'decline' ? 'Cancelling…' : 'Cancel my order'}
        </button>
      </div>
    </div>
  )
}
