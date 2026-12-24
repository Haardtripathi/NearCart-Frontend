import { useState } from 'react'
import { Link } from 'react-router-dom'

import { deleteCustomerAccount } from '@/api/customer'
import { PageHeader } from '@/components/PageHeader'
import { useAddressStore } from '@/store/addressStore'
import { useAuthStore } from '@/store/authStore'
import { useCartStore } from '@/store/cartStore'
import { getApiErrorMessage } from '@/utils/api'

/** Public on purpose: someone who removed the app must be able to find out how to delete the account. */
export function DeleteAccountPage() {
  const user = useAuthStore((state) => state.user)
  const clearSession = useAuthStore((state) => state.clearSession)
  const [password, setPassword] = useState('')
  const [isDeleting, setIsDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isDone, setIsDone] = useState(false)

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setIsDeleting(true)
    try {
      await deleteCustomerAccount(password)
      setIsDone(true)
      useCartStore.getState().clearCart()
      useAddressStore.getState().clearSelectedAddress()
      clearSession()
    } catch (failure) {
      setError(getApiErrorMessage(failure, 'Your account could not be deleted. Please try again.'))
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader
        description="Delete your NearCart customer account and the details saved with it."
        eyebrow="Your account"
        title="Delete my account"
      />
      <section className="space-y-5 rounded-[1.75rem] border border-ink-100 bg-white p-6 shadow-sm sm:p-8">
        {isDone ? (
          <div className="space-y-4" role="status">
            <p className="font-bold text-ink-900">Your account is deleted.</p>
            <Link className="text-sm font-bold text-nearkart-700 hover:underline" to="/">
              Back to the home page
            </Link>
          </div>
        ) : (
          <>
            <div className="space-y-3 text-sm leading-6 text-ink-600">
              <p>
                <span className="font-bold text-ink-900">Deleted at once:</span> your name, email, phone number, saved
                addresses and favourites. This can&apos;t be undone.
              </p>
              <p>
                <span className="font-bold text-ink-900">Kept:</span> shops keep the orders you placed, with the name and
                address they delivered to, for their accounts.
              </p>
            </div>

            {user?.role === 'CUSTOMER' ? (
              <form className="space-y-4" onSubmit={(event) => void handleSubmit(event)}>
                <p className="text-sm text-ink-600">
                  Signed in as <span className="font-bold text-ink-900">{user.email}</span>
                </p>
                <label className="block space-y-2">
                  <span className="text-sm font-medium text-slate-700">Your password</span>
                  <input
                    autoComplete="current-password"
                    className="field-input"
                    onChange={(event) => setPassword(event.target.value)}
                    type="password"
                    value={password}
                  />
                </label>
                {error ? (
                  <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700" role="alert">
                    {error}
                  </p>
                ) : null}
                <button
                  className="inline-flex items-center justify-center rounded-full bg-rose-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
                  disabled={isDeleting || password.length === 0}
                  type="submit"
                >
                  {isDeleting ? 'Deleting…' : 'Delete my account'}
                </button>
              </form>
            ) : user ? (
              <p className="text-sm text-ink-600">
                You are signed in with a shop or admin account. This page only deletes customer accounts.
              </p>
            ) : (
              <div className="space-y-4 text-sm leading-6 text-ink-600">
                <p>In the app: Account, then Delete my account. Or sign in here to delete it on this page.</p>
                <Link
                  className="inline-flex items-center justify-center rounded-full bg-nearkart-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-nearkart-700"
                  to="/login?redirect=/delete-account"
                >
                  Sign in
                </Link>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  )
}
