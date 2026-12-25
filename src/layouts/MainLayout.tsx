import { useEffect, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'

import brandMark from '@/assets/nearkart-mark.svg'
import { ViewCartBar } from '@/components/cart/ViewCartBar'
import { VerifyEmailBanner } from '@/components/auth/VerifyEmailBanner'
import { LocationBar } from '@/components/location/LocationBar'
import { NoticeBanner } from '@/components/shared/NoticeBanner'
import { PageTransition } from '@/components/shared/PageTransition'
import { HeaderSearchBar } from '@/components/search/HeaderSearchBar'
import { primaryNavigation } from '@/routes/navigation'
import { useAuthStore } from '@/store/authStore'
import { useCartStore } from '@/store/cartStore'
import { legalPageUrl } from '@/utils/legalPages'
import { formatRoleLabel } from '@/utils/auth'

const navLinkClassName = ({ isActive }: { isActive: boolean }) =>
  [
    'rounded-full px-4 py-2 text-sm font-semibold transition-all duration-200',
    isActive
      ? 'bg-nearkart-600 text-white shadow-md shadow-nearkart-600/25'
      : 'text-ink-600 hover:bg-white hover:text-nearkart-700 hover:shadow-sm',
  ].join(' ')

export function MainLayout() {
  const navigate = useNavigate()
  const location = useLocation()
  const logout = useAuthStore((state) => state.logout)
  const user = useAuthStore((state) => state.user)
  const cartCount = useCartStore((state) => state.getCartCount())
  const [isLoggingOut, setIsLoggingOut] = useState(false)
  const prefersReducedMotion = useReducedMotion()
  // UI polish fix: below `lg`, the primary nav ("Home"/"Shops"/"Cart"/"Checkout"/"Orders") had no
  // `hidden lg:flex` guard at all — it just `flex-wrap`'d in place, right in the header's normal
  // flow, alongside the logo, search bar, and sign-in/dashboard buttons. Confirmed live at a real
  // 390px mobile-web viewport: the nav pills wrapped across two ragged lines above the actual
  // page content, pushing the header to ~200px tall before a customer ever saw anything they came
  // for — the single worst "poor mobile responsiveness" issue on the highest-traffic surface in
  // the app (it's on every page). Collapses the same nav + the sign-in/dashboard/logout controls
  // into a real hamburger-triggered panel below `lg`; desktop's layout/markup is unchanged.
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false)

  // Closes the mobile menu on every navigation — without this, tapping a link inside the panel
  // would leave it open, overlaying the newly-navigated-to page underneath it.
  useEffect(() => {
    setIsMobileMenuOpen(false)
  }, [location.pathname])

  async function handleLogout() {
    setIsLoggingOut(true)

    try {
      await logout()
      navigate('/login')
    } finally {
      setIsLoggingOut(false)
    }
  }

  return (
    <div className="min-h-screen">
      <header className="print:hidden sticky top-0 z-20 border-b border-ink-100/60 bg-[rgba(255,251,247,0.88)] backdrop-blur-xl transition-all">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-3 lg:flex-nowrap lg:gap-3 sm:px-8 lg:px-10">
          <NavLink className="flex items-center gap-3 transition-transform hover:scale-[1.02]" to="/">
            <img
              alt="NearCart"
              className="h-10 w-10 rounded-xl border border-white/70 bg-white/80 shadow-md"
              src={brandMark}
            />
            <div className="hidden sm:block lg:hidden xl:block">
              <p className="font-display text-xl font-bold tracking-tight text-ink-900">NearCart</p>
            </div>
          </NavLink>

          <div className="hidden min-w-0 max-w-56 shrink border-l border-ink-100 pl-2 lg:block">
            <LocationBar />
          </div>

          <div className="order-4 w-full lg:order-none lg:w-auto lg:min-w-0 lg:flex-1 xl:px-3">
            <HeaderSearchBar />
          </div>

          <nav className="hidden flex-1 shrink-0 justify-start gap-1 rounded-2xl border border-ink-100/50 bg-ink-50/30 p-1 lg:flex lg:w-auto lg:flex-none lg:justify-end">
            {primaryNavigation
              // The logo is the way home here; the room goes to search.
              .filter((item) => item.to !== '/' && (!item.customerOnly || !user || user.role === 'CUSTOMER'))
              .map((item) => (
              <NavLink key={item.to} className={navLinkClassName} to={item.to}>
                <span className="inline-flex items-center gap-2">
                  <span>{item.label}</span>
                  {item.to === '/cart' && cartCount > 0 ? (
                    <motion.span
                      key={cartCount}
                      animate={prefersReducedMotion ? undefined : { scale: [1, 1.35, 1] }}
                      className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-nearkart-600 px-1.5 text-[10px] font-bold text-white shadow-sm ring-2 ring-white"
                      transition={{ duration: 0.35, ease: [0.34, 1.56, 0.64, 1] }}
                    >
                      {cartCount}
                    </motion.span>
                  ) : null}
                </span>
              </NavLink>
            ))}
          </nav>

          <div className="hidden shrink-0 items-center gap-2 whitespace-nowrap lg:flex">
            {user ? (
              <>
                <Link
                  className="group inline-flex items-center gap-2 rounded-xl border border-ink-100 bg-white px-4 py-2 text-sm font-medium text-ink-700 transition-all hover:border-nearkart-300 hover:bg-nearkart-50"
                  to={user.dashboardPath}
                >
                  <span className="text-xs text-ink-400 group-hover:text-nearkart-600 transition-colors hidden xl:inline">{formatRoleLabel(user.role)}</span>
                  <span className="font-semibold text-ink-900 underline decoration-nearkart-200 underline-offset-4 group-hover:decoration-nearkart-400 transition-all">
                    Dashboard
                  </span>
                </Link>
                <button
                  className="inline-flex items-center justify-center rounded-xl bg-ink-900 px-4 py-2 text-sm font-semibold text-white transition-all hover:bg-ink-800 hover:shadow-lg disabled:cursor-not-allowed disabled:opacity-60"
                  disabled={isLoggingOut}
                  onClick={handleLogout}
                  type="button"
                >
                  {isLoggingOut ? 'Leaving...' : 'Logout'}
                </button>
              </>
            ) : (
              <>
                <Link
                  className="inline-flex items-center justify-center rounded-xl px-4 py-2 text-sm font-semibold text-ink-600 transition hover:bg-ink-50 hover:text-ink-900"
                  to="/login"
                >
                  Sign in
                </Link>
                <Link
                  className="inline-flex items-center justify-center rounded-xl bg-nearkart-600 px-5 py-2.5 text-sm font-bold text-white shadow-md shadow-nearkart-600/20 transition hover:bg-nearkart-700 hover:shadow-lg active:scale-95"
                  to="/register/customer"
                >
                  Join NearCart
                </Link>
              </>
            )}
          </div>

          {/* Mobile-only: cart shortcut (always one tap away, even with the rest of the nav
              collapsed) + hamburger toggle for everything else. */}
          <div className="flex items-center gap-2 lg:hidden">
            <Link
              aria-label={`Cart${cartCount > 0 ? `, ${cartCount} item${cartCount === 1 ? '' : 's'}` : ''}`}
              className="relative inline-flex h-10 w-10 items-center justify-center rounded-xl border border-ink-100 bg-white text-ink-700"
              to="/cart"
            >
              <span aria-hidden="true" className="text-lg">🛒</span>
              {cartCount > 0 ? (
                <span className="absolute -right-1 -top-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-nearkart-600 px-1 text-[10px] font-bold text-white ring-2 ring-white">
                  {cartCount}
                </span>
              ) : null}
            </Link>
            <button
              aria-controls="mobile-nav-panel"
              aria-expanded={isMobileMenuOpen}
              aria-label={isMobileMenuOpen ? 'Close menu' : 'Open menu'}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-ink-100 bg-white text-ink-700"
              onClick={() => setIsMobileMenuOpen((open) => !open)}
              type="button"
            >
              <span aria-hidden="true" className="text-lg">{isMobileMenuOpen ? '✕' : '☰'}</span>
            </button>
          </div>
        </div>

        <div className="border-t border-ink-100/60 px-6 py-2 sm:px-8 lg:hidden lg:px-10">
          <LocationBar compact />
        </div>

        <AnimatePresence>
          {isMobileMenuOpen ? (
            <motion.div
              animate={{ opacity: 1, height: 'auto' }}
              className="overflow-hidden border-t border-ink-100/60 bg-white lg:hidden"
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
              id="mobile-nav-panel"
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
              transition={{ duration: prefersReducedMotion ? 0 : 0.2 }}
            >
              <nav className="flex flex-col gap-1 px-6 py-4 sm:px-8">
                {primaryNavigation
                  .filter((item) => !item.customerOnly || !user || user.role === 'CUSTOMER')
                  .map((item) => (
                    <NavLink
                      className={({ isActive }) =>
                        [
                          'flex items-center justify-between rounded-xl px-4 py-3 text-sm font-semibold transition-colors',
                          isActive ? 'bg-nearkart-600 text-white' : 'text-ink-700 hover:bg-ink-50',
                        ].join(' ')
                      }
                      key={item.to}
                      to={item.to}
                    >
                      <span>{item.label}</span>
                      {item.to === '/cart' && cartCount > 0 ? (
                        <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-white/20 px-1.5 text-[10px] font-bold">
                          {cartCount}
                        </span>
                      ) : null}
                    </NavLink>
                  ))}
              </nav>

              <div className="flex flex-col gap-3 border-t border-ink-50 px-6 pb-6 pt-4 sm:px-8">
                {user ? (
                  <>
                    <Link
                      className="flex items-center justify-between rounded-xl border border-ink-100 bg-white px-4 py-3 text-sm font-medium text-ink-700"
                      to={user.dashboardPath}
                    >
                      <span className="text-ink-400">{formatRoleLabel(user.role)}</span>
                      <span className="font-semibold text-ink-900">Dashboard</span>
                    </Link>
                    <button
                      className="inline-flex items-center justify-center rounded-xl bg-ink-900 px-4 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
                      disabled={isLoggingOut}
                      onClick={handleLogout}
                      type="button"
                    >
                      {isLoggingOut ? 'Leaving...' : 'Logout'}
                    </button>
                  </>
                ) : (
                  <>
                    <Link
                      className="inline-flex items-center justify-center rounded-xl border border-ink-100 px-4 py-3 text-sm font-semibold text-ink-700"
                      to="/login"
                    >
                      Sign in
                    </Link>
                    <Link
                      className="inline-flex items-center justify-center rounded-xl bg-nearkart-600 px-5 py-3 text-sm font-bold text-white shadow-md shadow-nearkart-600/20"
                      to="/register/customer"
                    >
                      Join NearCart
                    </Link>
                  </>
                )}
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </header>

      <main className="mx-auto w-full max-w-7xl px-6 py-10 sm:px-8 sm:py-12 lg:px-10 lg:py-16">
        <VerifyEmailBanner />
        <NoticeBanner />
        <PageTransition />
      </main>

      <ViewCartBar />

      <footer className="mt-auto print:hidden border-t border-ink-100 bg-white transition-colors">
        <div className="mx-auto w-full max-w-7xl px-6 py-8 sm:px-8 sm:py-10 lg:px-10">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <img alt="" className="h-8 w-8 opacity-90" src={brandMark} />
              <div>
                <p className="font-display text-lg font-bold tracking-tight text-ink-900">NearCart</p>
                <p className="text-sm text-ink-500">Order from shops in your neighbourhood.</p>
              </div>
            </div>
            <nav aria-label="Footer" className="flex flex-wrap gap-x-6 text-sm font-semibold text-ink-600">
              <Link className="py-2 transition hover:text-nearkart-600" to="/shops">Browse shops</Link>
              {user ? null : (
                <>
                  <Link className="py-2 transition hover:text-nearkart-600" to="/register/customer">Create an account</Link>
                  <Link className="py-2 transition hover:text-nearkart-600" to="/register/shop-owner">Sell on NearCart</Link>
                </>
              )}
              {!user || user.role === 'CUSTOMER' ? (
                <Link className="py-2 transition hover:text-nearkart-600" to="/delete-account">Delete my account</Link>
              ) : null}
              <a className="py-2 transition hover:text-nearkart-600" href={legalPageUrl('terms')} rel="noreferrer" target="_blank">Terms</a>
              <a className="py-2 transition hover:text-nearkart-600" href={legalPageUrl('privacy')} rel="noreferrer" target="_blank">Privacy policy</a>
            </nav>
          </div>
          <p className="mt-6 border-t border-ink-50 pt-6 text-xs font-medium text-ink-400">
            © 2026 NearCart Commerce. All rights reserved.
          </p>
          <p className="mt-2 text-xs text-ink-500">
            Some product data and photos:{' '}
            <a className="underline underline-offset-2 hover:text-nearkart-700" href="https://world.openfoodfacts.org" rel="noreferrer" target="_blank">
              Open Food Facts
            </a>{' '}
            contributors (
            <a className="underline underline-offset-2 hover:text-nearkart-700" href="https://opendatacommons.org/licenses/odbl/1-0/" rel="noreferrer" target="_blank">
              ODbL
            </a>
            ,{' '}
            <a className="underline underline-offset-2 hover:text-nearkart-700" href="https://creativecommons.org/licenses/by-sa/3.0/" rel="noreferrer" target="_blank">
              CC BY-SA
            </a>
            )
          </p>
        </div>
      </footer>
    </div>
  )
}
