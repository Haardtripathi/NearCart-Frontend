import { useState } from 'react'

import { finishEmailChange, startEmailChange } from '@/api/auth'
import { Button } from '@/components/shared/Button'
import { Input } from '@/components/shared/Input'
import { useAuthStore } from '@/store/authStore'
import { getApiErrorMessage } from '@/utils/api'

/** The new address counts only after the code we send there, so a typing mistake locks nobody out. */
export function ChangeEmailForm({ onDone }: { onDone?: () => void }) {
  const user = useAuthStore((state) => state.user)
  const setUser = useAuthStore((state) => state.setUser)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [isBusy, setIsBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isDone, setIsDone] = useState(false)

  async function run(step: () => Promise<void>) {
    setIsBusy(true)
    setError(null)
    try {
      await step()
    } catch (failure) {
      setError(getApiErrorMessage(failure, 'Not saved. Please try again.'))
    } finally {
      setIsBusy(false)
    }
  }

  function send(event: React.FormEvent) {
    event.preventDefault()
    void run(async () => {
      await startEmailChange({ email: email.trim(), password })
      setSentTo(email.trim())
      setIsDone(false)
    })
  }

  function confirm(event: React.FormEvent) {
    event.preventDefault()
    void run(async () => {
      const { item } = await finishEmailChange({ email: sentTo ?? '', code })
      // The code proves the address, so this also counts as verified.
      if (user) setUser({ ...user, email: item.email, isVerified: true })
      setSentTo(null)
      setEmail('')
      setPassword('')
      setCode('')
      setIsDone(true)
      onDone?.()
    })
  }

  if (sentTo) {
    return (
      <form className="space-y-4" onSubmit={confirm}>
        <p className="text-sm text-ink-600">We sent 6 numbers to {sentTo}. Look in the spam folder too.</p>
        <Input
          autoComplete="one-time-code"
          error={error ?? undefined}
          inputMode="numeric"
          label="Code"
          onChange={(event) => {
            setCode(event.target.value.replace(/\D/g, '').slice(0, 6))
            setError(null)
          }}
          value={code}
        />
        <div className="flex flex-wrap gap-3">
          <Button disabled={code.length !== 6 || isBusy} isLoading={isBusy} type="submit">
            Use this email
          </Button>
          <Button
            disabled={isBusy}
            onClick={() => {
              setSentTo(null)
              setCode('')
              setError(null)
            }}
            type="button"
            variant="secondary"
          >
            Wrong address? Type it again
          </Button>
        </div>
      </form>
    )
  }

  return (
    <form className="space-y-4" onSubmit={send}>
      <p className="text-sm text-ink-600">Now: {user?.email}. We send a code to the new address first.</p>
      <Input autoComplete="email" label="New email" onChange={(event) => setEmail(event.target.value)} type="email" value={email} />
      <Input
        autoComplete="current-password"
        error={error ?? undefined}
        label="Your password"
        onChange={(event) => {
          setPassword(event.target.value)
          setError(null)
        }}
        type="password"
        value={password}
      />
      {isDone ? <p className="text-sm font-semibold text-emerald-700" role="status">Your email is changed. Log in with the new one from now on.</p> : null}
      <Button disabled={!/^\S+@\S+\.\S+$/.test(email.trim()) || !password || isBusy} isLoading={isBusy} type="submit">
        Send me a code
      </Button>
    </form>
  )
}
