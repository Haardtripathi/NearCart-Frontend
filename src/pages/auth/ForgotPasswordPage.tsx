import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { requestPasswordCode, resetPasswordWithCode } from '@/api/auth'
import { AuthPageShell } from '@/components/auth/AuthPageShell'
import { Button } from '@/components/shared/Button'
import { Input } from '@/components/shared/Input'
import { useAuthStore } from '@/store/authStore'
import { getApiErrorMessage } from '@/utils/api'

/** The server sends a new code at most once a minute. */
const RESEND_SECONDS = 60

/** "Forgot password?": an emailed code, a new password, and straight in. */
export function ForgotPasswordPage() {
  const navigate = useNavigate()
  const login = useAuthStore((state) => state.login)
  const [email, setEmail] = useState(((useLocation().state as { email?: string } | null)?.email ?? '').trim())
  /** Where the code went; null until one has been asked for. */
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [changed, setChanged] = useState(false)
  const [wait, setWait] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (wait === 0) return
    const timer = window.setTimeout(() => setWait(wait - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [wait])

  async function send() {
    setBusy(true)
    setError(null)
    try {
      await requestPasswordCode(email.trim())
      setSentTo(email.trim())
      setWait(RESEND_SECONDS)
    } catch (sendError) {
      setError(getApiErrorMessage(sendError, "We couldn't send a code. Try again."))
    } finally {
      setBusy(false)
    }
  }

  async function save(address: string) {
    setBusy(true)
    setError(null)
    // The code works once: if only the login after it failed, don't send it again.
    let isChanged = changed
    try {
      if (!isChanged) {
        await resetPasswordWithCode({ email: address, code, password })
        isChanged = true
        setChanged(true)
      }
      const user = await login({ email: address, password })
      navigate(user.dashboardPath, { replace: true })
    } catch (saveError) {
      const reason = getApiErrorMessage(saveError, 'Try again.')
      setError(isChanged ? `Your password is changed, but we couldn't sign you in. ${reason}` : reason)
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthPageShell
      description="We'll email you a code, and you choose a new password with it."
      eyebrow="Forgot password"
      featurePoints={['The code works for 10 minutes.', 'Your other devices are signed out.', 'Never share the code. NearCart will not ask you for it.']}
      featureTitle="Back in a minute"
      footerLabel="Back to sign in"
      footerPrompt="Remembered it?"
      footerTo="/login"
      title="Choose a new password"
    >
      <form
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault()
          void (sentTo ? save(sentTo) : send())
        }}
      >
        <p className="text-sm leading-6 text-slate-600">
          {sentTo
            ? `If ${sentTo} has an account, we sent it a 6-digit code. Check spam too.`
            : "Enter your email and we'll send you a code to choose a new password."}
        </p>

        {sentTo ? (
          <>
            <Input
              autoComplete="one-time-code"
              disabled={changed}
              id="code"
              inputMode="numeric"
              label="Code from the email"
              maxLength={6}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="000000"
              value={code}
            />
            <Input
              autoComplete="new-password"
              disabled={changed}
              id="new-password"
              label="New password"
              onChange={(event) => setPassword(event.target.value)}
              placeholder="At least 8 characters"
              type="password"
              value={password}
            />
          </>
        ) : (
          <Input
            autoComplete="email"
            id="email"
            label="Email address"
            onChange={(event) => setEmail(event.target.value)}
            placeholder="john@example.com"
            required
            type="email"
            value={email}
          />
        )}

        {error ? (
          <p className="rounded-xl border border-accent-100 bg-accent-50 p-4 text-xs font-medium text-accent-700" role="alert">
            {error}
          </p>
        ) : null}

        <Button
          className="w-full"
          disabled={busy || (sentTo ? code.length !== 6 || password.length < 8 : !email.trim())}
          isLoading={busy}
          loadingLabel="One moment..."
          size="lg"
          type="submit"
        >
          {sentTo ? 'Save and sign in' : 'Send code'}
        </Button>

        {sentTo && !changed ? (
          <button
            className="w-full text-center text-sm font-semibold text-nearkart-700 disabled:text-slate-500"
            disabled={wait > 0 || busy}
            onClick={() => void send()}
            type="button"
          >
            {wait > 0 ? `Send a new code in ${wait} s` : 'Send a new code'}
          </button>
        ) : null}
      </form>
    </AuthPageShell>
  )
}
