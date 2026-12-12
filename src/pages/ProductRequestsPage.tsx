import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'

import { httpClient } from '@/api/http'
import { getShopDetails } from '@/api/shops'
import { PageHeader } from '@/components/PageHeader'
import { Textarea } from '@/components/shared/Input'
import { getApiErrorMessage } from '@/utils/api'

const endpoint = '/customer/product-requests'
const button = 'inline-flex min-h-11 items-center justify-center rounded-xl border border-ink-200 px-4 py-2 text-sm font-bold text-ink-900 focus-visible:ring-2 focus-visible:ring-nearkart-400 disabled:opacity-50'
const primary = button + ' bg-nearkart-100 border-nearkart-200'
const card = 'space-y-3 rounded-2xl border border-ink-100 bg-white p-5 shadow-sm'

interface RequestSummary {
  id: string
  shopName: string
  note: string
  reply: string | null
  createdAt: string
}
interface RequestDetail extends RequestSummary {
  photoDataUrl: string
}
interface RequestPage {
  items: RequestSummary[]
  nextCursor: string | null
}

async function preparePhoto(file: File) {
  if (!file.type.startsWith('image/') || file.type === 'image/svg+xml' || file.size > 30 * 1024 * 1024) {
    throw new Error('Choose a photo saved as JPEG, PNG, or WebP.')
  }
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const scale = Math.min(1, 1400 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Could not prepare the photo.')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const preview = canvas.toDataURL('image/jpeg', 0.72)
    const base64 = preview.split(',')[1]
    if (!base64 || base64.length > 873_816) throw new Error('This photo is too large. Try a smaller photo.')
    return { preview, base64 }
  } finally {
    URL.revokeObjectURL(url)
  }
}

function RequestForm({ shopId }: { shopId: string }) {
  const navigate = useNavigate()
  const [search] = useSearchParams()
  const [note, setNote] = useState((search.get('item') ?? '').slice(0, 500))
  const [shop, setShop] = useState<{ id: string; name: string }>()
  const [photo, setPhoto] = useState<Awaited<ReturnType<typeof preparePhoto>>>()
  const [error, setError] = useState('')
  const [shopError, setShopError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [sending, setSending] = useState(false)
  const requestKey = useRef<string | null>(null)

  useEffect(() => {
    let active = true
    void getShopDetails(shopId).then(({ item }) => {
      if (active) setShop(item)
    }).catch((cause: unknown) => {
      if (active) setShopError(getApiErrorMessage(cause, 'Could not load this shop.'))
    })
    return () => { active = false }
  }, [shopId, attempt])

  async function choosePhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    setBusy(true)
    setError('')
    try {
      setPhoto(await preparePhoto(file))
    } catch (cause) {
      setError(cause instanceof Error && cause.name === 'Error' ? cause.message : 'Could not read this photo. Try another one.')
    } finally {
      setBusy(false)
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!shop || !photo || !note.trim() || busy || sending) return
    setError('')
    setSending(true)
    requestKey.current ??= globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
    try {
      const { data } = await httpClient.post<{ id: string }>(endpoint, {
        shopId: shop.id, note: note.trim(), photoBase64: photo.base64, requestKey: requestKey.current,
      })
      navigate(`/product-requests/${data.id}`, { replace: true, state: { sent: true } })
    } catch (cause) {
      setError(getApiErrorMessage(cause, 'Could not send the request. Try again.'))
    } finally {
      setSending(false)
    }
  }

  return (
    <>
      <PageHeader title={shop ? `Ask ${shop.name}` : 'Ask the shop'} description="Send a photo and tell the shop what you’re looking for." />
      <div className="flex flex-wrap gap-3">
        <Link className={button} to={`/shops/${shopId}`}>Back to shop</Link>
        <Link className={button} to="/product-requests">Your requests</Link>
      </div>
      {shopError ? <div role="alert" className={card}>{shopError} <button className={button} onClick={() => { setShopError(''); setAttempt(attempt + 1) }}>Retry</button></div> : null}
      {!shop && !shopError ? <p role="status">Loading shop…</p> : null}
      {shop ? (
        <form className={card} onSubmit={(event) => void submit(event)}>
          {photo ? <img className="h-56 w-full rounded-xl bg-ink-50 object-contain" src={photo.preview} alt="Selected item" /> : null}
          <div className="flex flex-wrap gap-3">
            <label className={button + ' cursor-pointer focus-within:ring-2 focus-within:ring-nearkart-400'}>
              {photo ? 'Retake photo' : 'Take photo'}
              <input className="sr-only" type="file" accept="image/*" capture="environment" disabled={busy || sending} onChange={(event) => void choosePhoto(event)} />
            </label>
            <label className={button + ' cursor-pointer focus-within:ring-2 focus-within:ring-nearkart-400'}>
              Choose photo
              <input className="sr-only" type="file" accept="image/*" disabled={busy || sending} onChange={(event) => void choosePhoto(event)} />
            </label>
            {photo ? <button type="button" className={button} disabled={busy || sending} onClick={() => { setPhoto(undefined); setError('') }}>Remove photo</button> : null}
          </div>
          {busy ? <p role="status">Preparing photo…</p> : null}
          <Textarea label="Message to the shop" rows={4} maxLength={500} required value={note} onChange={(event) => setNote(event.target.value)} disabled={sending} placeholder="Include the brand, size, or quantity you need." />
          {error ? <p className="text-sm text-rose-700" role="alert">{error}</p> : null}
          <button className={primary} type="submit" disabled={!photo || !note.trim() || busy || sending}>{sending ? 'Sending…' : 'Send request'}</button>
        </form>
      ) : null}
    </>
  )
}

function RequestHistory({ id }: { id?: string }) {
  const sent = useLocation().state?.sent === true
  const [items, setItems] = useState<RequestSummary[]>([])
  const [detail, setDetail] = useState<RequestDetail>()
  const [next, setNext] = useState<string | null>(null)
  const [before, setBefore] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    const options = { signal: controller.signal }
    const load = id
      ? httpClient.get<RequestDetail>(`${endpoint}/${id}`, options).then(({ data }) => {
        if (!controller.signal.aborted) setDetail(data)
      })
      : httpClient.get<RequestPage>(endpoint, { ...options, params: { before } }).then(({ data }) => {
        if (controller.signal.aborted) return
        setItems((current) => before ? [...current.filter((item) => !data.items.some((row) => row.id === item.id)), ...data.items] : data.items)
        setNext(data.nextCursor)
      })
    void load.catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(getApiErrorMessage(cause, 'Could not load product requests.'))
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [id, before, attempt])

  function refresh() {
    setLoading(true)
    setError('')
    setBefore(undefined)
    setAttempt((current) => current + 1)
  }

  return (
    <>
      <PageHeader title={id ? 'Product request' : 'Your product requests'} description={id ? 'Read the message and the shop’s reply.' : 'Find the items you asked shops about and check their replies.'} />
      <div className="flex flex-wrap gap-3">
        {id ? <Link className={button} to="/product-requests">Back to requests</Link> : <Link className={button} to="/shops">Browse shops</Link>}
        <button className={button} disabled={loading} onClick={refresh}>{error ? 'Retry' : 'Refresh'}</button>
      </div>
      {sent && detail ? <p role="status" className="font-semibold text-emerald-700">Request sent to {detail.shopName}.</p> : null}
      {loading ? <p role="status">Loading requests…</p> : null}
      {error ? <p className="text-rose-700" role="alert">{error}</p> : null}
      {id && detail ? (
        <article className={card}>
          <h2 className="text-lg font-bold">{detail.shopName}</h2>
          <p className="text-sm text-ink-500">{new Date(detail.createdAt).toLocaleString()}</p>
          <img className="max-h-80 w-full rounded-xl bg-ink-50 object-contain" src={detail.photoDataUrl} alt="Item sent to the shop" />
          <p className="whitespace-pre-wrap break-words">{detail.note}</p>
          <h3 className="font-bold">Shop reply</h3>
          <p className="whitespace-pre-wrap break-words">{detail.reply ?? 'Waiting for the shop to reply.'}</p>
        </article>
      ) : null}
      {!id && items.map((item) => (
        <Link key={item.id} className={card + ' block focus-visible:ring-2 focus-visible:ring-nearkart-400'} to={`/product-requests/${item.id}`}>
          <h2 className="font-bold">{item.shopName}</h2>
          <p className="line-clamp-2 break-words">{item.note}</p>
          <p className="text-sm text-ink-500">{item.reply ? 'Shop replied' : 'Awaiting reply'} · {new Date(item.createdAt).toLocaleDateString()}</p>
        </Link>
      ))}
      {!id && !items.length && !loading && !error ? <p>No requests yet.</p> : null}
      {!id && next ? <button className={button} disabled={loading} onClick={() => { setError(''); setLoading(true); setBefore(next); setAttempt((current) => current + 1) }}>Load older requests</button> : null}
    </>
  )
}

export function ProductRequestsPage() {
  const { shopId, id } = useParams()
  return (
    <section className="mx-auto max-w-2xl space-y-5">
      {shopId ? <RequestForm key={shopId} shopId={shopId} /> : <RequestHistory key={id ?? 'list'} id={id} />}
    </section>
  )
}
