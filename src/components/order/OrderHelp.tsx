import { useCallback, useEffect, useRef, useState } from 'react'

import { actOnOrderCase, getOrderHelp, newHelpId, openOrderCase, type HelpTopic, type OrderCase, type OrderHelp as Help } from '@/api/orderHelp'
import { uploadOrderPhoto } from '@/api/orders'
import { getApiErrorMessage } from '@/utils/api'
import { formatCurrency } from '@/utils/formatCurrency'
import { resizePhoto } from '@/utils/photoItems'

const POLL_MS = 15_000
const MAX_PHOTOS = 5
const primary =
  'inline-flex min-h-11 items-center justify-center rounded-full bg-nearkart-500 px-5 text-sm font-bold text-ink-900 transition hover:bg-nearkart-400 disabled:cursor-not-allowed disabled:opacity-50'
const secondary =
  'inline-flex min-h-11 items-center justify-center rounded-full border border-slate-300 bg-white px-5 text-sm font-bold text-slate-900 transition hover:bg-slate-50 disabled:opacity-50'
const field =
  'mt-2 w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900 outline-none focus:border-nearkart-500 focus:ring-2 focus:ring-nearkart-200'

const formatWhen = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** "Need help?" for one order: answers on the spot, reports, and what came of them. */
export function OrderHelp({ orderId, orderStatus, onChat }: { orderId: string; orderStatus: string; onChat: (side: 'SHOP' | 'DRIVER') => void }) {
  const [help, setHelp] = useState<Help | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      setHelp(await getOrderHelp(orderId))
    } catch {
      // Shown as it was last read; the next round tries again.
    }
  }, [orderId])

  // `orderStatus`: other questions fit an order that moved on.
  useEffect(() => {
    let timer: number | undefined
    let stopped = false
    const loop = async () => {
      if (document.visibilityState === 'visible') await refresh()
      if (!stopped) timer = window.setTimeout(() => void loop(), POLL_MS)
    }
    void loop()
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [refresh, orderStatus])

  if (!help) return null
  const answer = help.answers.find((item) => item.id === picked)
  const topic = help.topics.find((item) => item.kind === picked)
  const nothingToAsk = help.answers.length + help.topics.length === 0
  if (nothingToAsk && help.cases.length === 0) return null

  function replaceCase(item: OrderCase) {
    setHelp((current) => current && { ...current, cases: [item, ...current.cases.filter((other) => other.id !== item.id)] })
    void refresh()
  }

  return (
    <section aria-label="Help with this order" className="space-y-4">
      {help.cases.map((item) => (
        <CaseCard item={item} key={item.id} onChange={replaceCase} orderId={orderId} />
      ))}

      {nothingToAsk ? null : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <button
            aria-expanded={isOpen}
            className="flex min-h-16 w-full items-center justify-between gap-3 px-5 py-3 text-left"
            onClick={() => {
              setIsOpen(!isOpen)
              setPicked(null)
            }}
            type="button"
          >
            <span>
              <span className="block font-bold text-slate-900">Need help with this order?</span>
              <span className="block text-sm text-slate-600">Missing items, a late order, payment and more</span>
            </span>
            <span aria-hidden="true">{isOpen ? '▴' : '▾'}</span>
          </button>

          {isOpen ? (
            <div className="border-t border-slate-200">
              {answer ? (
                <div className="space-y-4 p-5">
                  <BackButton onClick={() => setPicked(null)} title={answer.title} />
                  <p className="text-base text-slate-700">{answer.text}</p>
                  {answer.chat ? (
                    <button className={primary} onClick={() => onChat(answer.chat!)} type="button">
                      Chat with the {answer.chat === 'SHOP' ? 'shop' : 'driver'}
                    </button>
                  ) : null}
                </div>
              ) : topic ? (
                <ReportForm
                  help={help}
                  key={topic.kind}
                  onBack={() => setPicked(null)}
                  onSent={(item) => {
                    replaceCase(item)
                    setPicked(null)
                    setIsOpen(false)
                  }}
                  orderId={orderId}
                  topic={topic}
                />
              ) : (
                <ul className="divide-y divide-slate-100">
                  {[...help.answers.map((item) => ({ id: item.id, title: item.title })), ...help.topics.map((item) => ({ id: item.kind, title: item.title }))].map((item) => (
                    <li key={item.id}>
                      <button className="flex min-h-13 w-full items-center justify-between gap-3 px-5 py-3 text-left text-slate-900 hover:bg-slate-50" onClick={() => setPicked(item.id)} type="button">
                        {item.title}
                        <span aria-hidden="true" className="text-slate-500">›</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </div>
      )}
    </section>
  )
}

function BackButton({ title, onClick }: { title: string; onClick: () => void }) {
  return (
    <div className="flex items-center gap-2">
      <button aria-label="Back to all questions" className="-ml-2 h-11 w-11 rounded-full text-xl hover:bg-slate-100" onClick={onClick} type="button">
        ‹
      </button>
      <h3 className="text-lg font-bold text-slate-900">{title}</h3>
    </div>
  )
}

function ReportForm({ orderId, topic, help, onSent, onBack }: { orderId: string; topic: HelpTopic; help: Help; onSent: (item: OrderCase) => void; onBack: () => void }) {
  const [quantities, setQuantities] = useState<Record<string, number>>({})
  const [text, setText] = useState('')
  const [photos, setPhotos] = useState<string[]>([])
  const [uploading, setUploading] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requestId = useRef(newHelpId())

  const items = Object.entries(quantities).flatMap(([id, quantity]) => (quantity > 0 ? [{ id, quantity }] : []))
  const missing = topic.pickItems && items.length === 0 ? 'Pick the items first' : topic.textRequired && !text.trim() ? 'Tell us what happened first' : null

  async function addPhotos(files: FileList | null) {
    const chosen = Array.from(files ?? []).slice(0, MAX_PHOTOS - photos.length)
    if (chosen.length === 0) return
    setUploading(true)
    setError(null)
    try {
      for (const file of chosen) {
        const url = await uploadOrderPhoto(await resizePhoto(file))
        setPhotos((current) => [...current, url])
      }
    } catch (problem) {
      setError(getApiErrorMessage(problem, 'That photo could not be uploaded. Try another one.'))
    } finally {
      setUploading(false)
    }
  }

  async function send() {
    setSending(true)
    setError(null)
    try {
      onSent(await openOrderCase(orderId, { clientRequestId: requestId.current, kind: topic.kind, items, text: text.trim(), photos }))
    } catch (problem) {
      setError(getApiErrorMessage(problem, "Your report wasn't sent. Try again."))
      setSending(false)
    }
  }

  return (
    <div className="space-y-5 p-5">
      <BackButton onClick={onBack} title={topic.title} />

      {topic.pickItems ? (
        <fieldset>
          <legend className="text-sm font-bold text-slate-900">Which items, and how many?</legend>
          <ul className="mt-2 divide-y divide-slate-100">
            {help.items.map((item) => {
              const quantity = quantities[item.id] ?? 0
              const set = (value: number) => setQuantities((current) => ({ ...current, [item.id]: value }))
              return (
                <li className="flex items-center justify-between gap-3 py-2" key={item.id}>
                  <span className="min-w-0 text-slate-900">
                    {item.name}
                    <span className="block text-sm text-slate-600">You ordered {item.quantity}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <button aria-label={`Fewer ${item.name}`} className="h-11 w-11 rounded-full border border-slate-300 text-lg font-bold disabled:opacity-40" disabled={quantity === 0} onClick={() => set(quantity - 1)} type="button">−</button>
                    <span aria-live="polite" className="w-6 text-center font-bold">{quantity}</span>
                    <button aria-label={`More ${item.name}`} className="h-11 w-11 rounded-full border border-slate-300 text-lg font-bold disabled:opacity-40" disabled={quantity >= item.quantity} onClick={() => set(quantity + 1)} type="button">+</button>
                  </span>
                </li>
              )
            })}
          </ul>
        </fieldset>
      ) : null}

      <label className="block text-sm font-bold text-slate-900">
        {topic.question}
        <textarea className={field} maxLength={500} onChange={(event) => setText(event.target.value)} rows={3} value={text} />
      </label>

      <div>
        <p className="text-sm font-bold text-slate-900">Photos (optional, up to {MAX_PHOTOS})</p>
        <div className="mt-2 flex flex-wrap gap-3">
          {photos.map((url, index) => (
            <div className="relative h-20 w-20 overflow-hidden rounded-xl bg-slate-100" key={url}>
              <img alt={`Photo ${index + 1}`} className="h-full w-full object-cover" src={url} />
              <button aria-label={`Remove photo ${index + 1}`} className="absolute right-1 top-1 h-7 w-7 rounded-full bg-slate-900/75 text-white" onClick={() => setPhotos((current) => current.filter((other) => other !== url))} type="button">×</button>
            </div>
          ))}
          {photos.length < MAX_PHOTOS ? (
            <label className="flex h-20 w-20 cursor-pointer items-center justify-center rounded-xl border-2 border-dashed border-slate-300 text-center text-xs font-bold text-slate-700 focus-within:ring-2 focus-within:ring-nearkart-500">
              {uploading ? 'Uploading…' : 'Add photo'}
              <input
                accept="image/*"
                className="sr-only"
                disabled={uploading}
                multiple
                onChange={(event) => {
                  void addPhotos(event.target.files)
                  event.target.value = ''
                }}
                type="file"
              />
            </label>
          ) : null}
        </div>
      </div>

      {error ? <p className="text-sm text-red-700" role="alert">{error}</p> : null}
      <div>
        <button className={`${primary} w-full`} disabled={sending || uploading || missing !== null} onClick={() => void send()} type="button">
          {sending ? 'Sending…' : (missing ?? 'Send report')}
        </button>
        <p className="mt-2 text-center text-sm text-slate-600">
          {topic.goesTo === 'SHOP' ? 'The shop answers first. If it doesn’t, NearCart steps in.' : 'This goes straight to NearCart. The shop can’t see it.'}
        </p>
      </div>
    </div>
  )
}

const STATUS: Record<OrderCase['status'], { label: string; tone: string }> = {
  WAITING_SHOP: { label: 'Waiting for the shop', tone: 'bg-amber-100 text-amber-900' },
  WAITING_ADMIN: { label: 'NearCart is looking at it', tone: 'bg-amber-100 text-amber-900' },
  WAITING_CUSTOMER: { label: 'Please answer', tone: 'bg-nearkart-100 text-nearkart-900' },
  CLOSED: { label: 'Closed', tone: 'bg-slate-100 text-slate-700' },
}

function eventText(event: OrderCase['events'][number], shopName: string): { who: string; text: string } {
  const who = { CUSTOMER: 'You', SHOP: shopName, ADMIN: 'NearCart', SYSTEM: 'NearCart' }[event.side]
  switch (event.type) {
    case 'PAYBACK':
      return { who, text: `${formatCurrency(event.amount ?? 0)} will be paid back.${event.text ? ` ${event.text}` : ''}` }
    case 'NO_PAYBACK':
      return { who, text: `Nothing will be paid back. ${event.text ?? ''}` }
    case 'TO_ADMIN':
      return { who, text: event.side === 'SYSTEM' ? "The shop didn't answer in time, so we are looking at it." : `Asked NearCart to look at it.${event.text ? ` ${event.text}` : ''}` }
    case 'CONFIRMED':
      return { who, text: event.amount ? `Got the ${formatCurrency(event.amount)}.` : 'Closed the report.' }
    case 'CLOSED':
      return { who, text: 'Closed, because there was no reply for 7 days.' }
    default:
      return { who, text: event.text ?? '' }
  }
}

function CaseCard({ orderId, item, onChange }: { orderId: string; item: OrderCase; onChange: (item: OrderCase) => void }) {
  const [isOpen, setIsOpen] = useState(item.status === 'WAITING_CUSTOMER')
  const [text, setText] = useState('')
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const messageId = useRef(newHelpId())
  const status = STATUS[item.status]
  const payback = item.decision?.paybackAmount ?? 0
  const payer = item.decision?.payer === 'NEARCART' ? 'NearCart' : item.order.shopName

  // Opens by itself when an answer arrives while the page is open.
  const [seenStatus, setSeenStatus] = useState(item.status)
  if (seenStatus !== item.status) {
    setSeenStatus(item.status)
    if (item.status === 'WAITING_CUSTOMER') setIsOpen(true)
  }

  async function act(action: 'messages' | 'accept' | 'ask-nearcart', body?: object) {
    setBusy(true)
    setError(null)
    try {
      onChange(await actOnOrderCase(orderId, item.id, action, body))
      setText('')
      setAsking(false)
      messageId.current = newHelpId()
    } catch (problem) {
      setError(getApiErrorMessage(problem, "That didn't work. Try again."))
    } finally {
      setBusy(false)
    }
  }

  return (
    <article className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <button aria-expanded={isOpen} className="flex min-h-16 w-full items-center justify-between gap-3 px-5 py-3 text-left" onClick={() => setIsOpen(!isOpen)} type="button">
        <span className="min-w-0">
          <span className="block font-bold text-slate-900">{item.title}</span>
          <span className={`mt-1 inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${status.tone}`}>{status.label}</span>
        </span>
        <span aria-hidden="true">{isOpen ? '▴' : '▾'}</span>
      </button>

      {isOpen ? (
        <div className="space-y-4 border-t border-slate-200 p-5">
          <div className="space-y-1 text-slate-700">
            {item.items.map((line) => (
              <p key={line.id}>{line.quantity} × {line.name}</p>
            ))}
            {item.description ? <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{item.description}</p> : null}
            <p className="text-sm text-slate-600">Sent {formatWhen(item.createdAt)}</p>
          </div>
          {item.photos.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {item.photos.map((url, index) => (
                <a href={url} key={url} rel="noreferrer" target="_blank">
                  <img alt={`Your photo ${index + 1}`} className="h-16 w-16 rounded-xl object-cover" src={url} />
                </a>
              ))}
            </div>
          ) : null}

          {item.events.length > 0 ? (
            <ol aria-live="polite" className="space-y-3 border-l-2 border-slate-200 pl-4">
              {item.events.map((event) => {
                const { who, text: line } = eventText(event, item.order.shopName)
                return (
                  <li key={event.id}>
                    <p className="text-sm text-slate-600"><span className="font-bold text-slate-900">{who}</span> · {formatWhen(event.createdAt)}</p>
                    <p className="whitespace-pre-wrap text-slate-800 [overflow-wrap:anywhere]">{line}</p>
                  </li>
                )
              })}
            </ol>
          ) : null}

          {item.status === 'WAITING_SHOP' && item.shopAnswerBy ? (
            <p className="text-sm text-slate-600">If the shop doesn’t answer by {formatWhen(item.shopAnswerBy)}, NearCart takes over.</p>
          ) : null}

          {item.actions.accept && !asking ? (
            <div className="space-y-3 rounded-2xl bg-nearkart-50 p-4">
              <p className="font-bold text-slate-900">
                {payback > 0 ? `${payer} pays you back ${formatCurrency(payback)} directly. Did you get it?` : 'Is this fine for you?'}
              </p>
              <div className="flex flex-wrap gap-2">
                <button className={primary} disabled={busy} onClick={() => void act('accept')} type="button">{payback > 0 ? 'Yes, I got it' : 'Yes, close it'}</button>
                <button className={secondary} disabled={busy} onClick={() => setAsking(true)} type="button">{payback > 0 ? 'No, ask NearCart' : 'No, ask NearCart to look'}</button>
              </div>
            </div>
          ) : null}

          {asking ? (
            <div>
              <label className="block text-sm font-bold text-slate-900">
                What should NearCart know? (optional)
                <textarea className={field} maxLength={500} onChange={(event) => setText(event.target.value)} rows={3} value={text} />
              </label>
              <div className="mt-3 flex flex-wrap gap-2">
                <button className={primary} disabled={busy} onClick={() => void act('ask-nearcart', { text: text.trim() })} type="button">Send to NearCart</button>
                <button className={secondary} disabled={busy} onClick={() => setAsking(false)} type="button">Back</button>
              </div>
            </div>
          ) : item.actions.message ? (
            <form
              className="flex gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                if (text.trim()) void act('messages', { clientId: messageId.current, text: text.trim() })
              }}
            >
              <input aria-label="Add a message to this report" className="h-11 min-w-0 flex-1 rounded-full border border-slate-300 px-4 text-base outline-none focus:border-nearkart-500 focus:ring-2 focus:ring-nearkart-200" maxLength={500} onChange={(event) => setText(event.target.value)} placeholder="Add a message" value={text} />
              <button className={secondary} disabled={busy || !text.trim()} type="submit">Send</button>
            </form>
          ) : null}

          {item.actions.toAdmin && !item.actions.accept && !asking ? (
            <button className={secondary} onClick={() => setAsking(true)} type="button">
              {item.status === 'CLOSED' ? 'Not solved? Ask NearCart' : 'Ask NearCart to look'}
            </button>
          ) : null}
          {error ? <p className="text-sm text-red-700" role="alert">{error}</p> : null}
        </div>
      ) : null}
    </article>
  )
}
