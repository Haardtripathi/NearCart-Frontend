import { useState } from 'react'

import { changePassword } from '@/api/auth'
import { Button } from '@/components/shared/Button'
import { Input } from '@/components/shared/Input'
import { useAuthStore } from '@/store/authStore'
import { getApiErrorMessage } from '@/utils/api'

/** For a lost or stolen phone too: the new password logs every other phone out. */
export function ChangePasswordForm() {
  const setSession = useAuthStore((state) => state.setSession)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [isBusy, setIsBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isDone, setIsDone] = useState(false)

  async function save(event: React.FormEvent) {
    event.preventDefault()
    setIsBusy(true)
    setError(null)
    setIsDone(false)
    try {
      setSession(await changePassword({ currentPassword: current, newPassword: next }))
      setCurrent('')
      setNext('')
      setIsDone(true)
    } catch (failure) {
      setError(getApiErrorMessage(failure, 'Not saved. Please try again.'))
    } finally {
      setIsBusy(false)
    }
  }

  return (
    <form className="space-y-4" onSubmit={(event) => void save(event)}>
      <Input
        autoComplete="current-password"
        error={error ?? undefined}
        label="Password now"
        onChange={(event) => {
          setCurrent(event.target.value)
          setError(null)
        }}
        type="password"
        value={current}
      />
      <Input autoComplete="new-password" hint="At least 8 letters or numbers" label="New password" onChange={(event) => setNext(event.target.value)} type="password" value={next} />
      {isDone ? <p className="text-sm font-semibold text-emerald-700" role="status">Password changed. You are logged out everywhere else.</p> : null}
      <Button disabled={!current || next.length < 8 || isBusy} isLoading={isBusy} type="submit">
        Save new password
      </Button>
    </form>
  )
}
