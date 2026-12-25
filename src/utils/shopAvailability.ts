import axios from 'axios'

import type { PublicShopSummary, ShopTodayStatus } from '@/types/api'
import { dayText } from '@/utils/deliveryWindow'

/**
 * Shared badge/messaging helpers for `todayStatus` (`PublicShopSummary`,
 * `PublicShopDetail`, `ManagedShop`) — the shop-owner's daily open/closed
 * toggle (`PATCH /shop-owner/shops/:id/today-status`) and the customer-facing
 * shop card / shop detail page / checkout page all render the same three
 * states, so keep the copy in one place instead of duplicating it per view.
 */

export function getTodayStatusLabel(todayStatus: ShopTodayStatus): string {
  switch (todayStatus) {
    case 'OPEN':
      return 'Open'
    case 'PENDING_CONFIRMATION':
      return 'Opens soon'
    case 'CLOSED':
      return 'Closed today'
    default:
      return 'Unavailable'
  }
}

export function getTodayStatusTone(
  todayStatus: ShopTodayStatus,
): 'success' | 'warning' | 'danger' {
  switch (todayStatus) {
    case 'OPEN':
      return 'success'
    case 'PENDING_CONFIRMATION':
      return 'warning'
    case 'CLOSED':
    default:
      return 'danger'
  }
}

/** Null when the shop is open — callers should simply not render a message. */
export function getTodayStatusMessage(shop: {
  todayStatus: ShopTodayStatus
  todayStatusReason: string | null
}): string | null {
  if (shop.todayStatus === 'OPEN') {
    return null
  }

  if (shop.todayStatus === 'PENDING_CONFIRMATION') {
    return "This shop hasn't confirmed today's hours yet — check back soon."
  }

  return shop.todayStatusReason
    ? `Closed today (${shop.todayStatusReason})`
    : 'Closed today.'
}

type ShopOpenFields = Pick<
  PublicShopSummary,
  'isOpenNow' | 'openingTime' | 'todayStatus' | 'todayStatusReason' | 'openNote' | 'laterFrom'
>

function isOutsideHours(shop: ShopOpenFields): boolean {
  return shop.todayStatus !== 'CLOSED' && shop.isOpenNow === false
}

/** What customers see: the owner's answer for today, and the opening hours. The server refuses
 *  orders by the same two rules. */
export function isShopTakingOrders(shop: ShopOpenFields): boolean {
  return shop.todayStatus === 'OPEN' && shop.isOpenNow !== false
}

/** Now, or while it is closed for an hour later on. */
export function canOrderFrom(shop: ShopOpenFields): boolean {
  return isShopTakingOrders(shop) || Boolean(shop.laterFrom)
}

/** "Get it tomorrow" for a closed shop that takes orders for later, else null. */
export function getLaterLabel(shop: { laterFrom?: string | null }): string | null {
  return shop.laterFrom ? `Get it ${dayText(shop.laterFrom)}` : null
}

export function getShopOpenLabel(shop: ShopOpenFields): string {
  return shop.openNote ? shop.openNote : isOutsideHours(shop) ? 'Closed now' : getTodayStatusLabel(shop.todayStatus)
}

export function getShopOpenMessage(shop: ShopOpenFields): string | null {
  // "Closed today (Holiday)" says more than the note, unless it stays closed for longer.
  if (shop.openNote && shop.openNote !== 'Closed today') return `${shop.openNote}.`

  if (!isOutsideHours(shop)) {
    if (shop.todayStatus === 'PENDING_CONFIRMATION' && shop.laterFrom) return 'Not open yet. You can order for later.'
    return getTodayStatusMessage(shop)
  }

  const [hour = 0, minute = 0] = (shop.openingTime ?? '').split(':').map(Number)
  return shop.openingTime
    ? `Opens at ${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'am' : 'pm'}.`
    : 'Closed right now.'
}

/**
 * Detects the checkout-time "shop isn't open today" rejection — per the
 * rain-fee/shop-availability contract, `POST /orders` responds `HTTP 403
 * { message, details: { code: 'SHOP_NOT_OPEN_TODAY', data: { todayStatus, reason } } }`
 * when a shop's daily status flips to non-OPEN mid-session. Mirrors
 * `getServiceAreaErrorInfo` in `serviceArea.ts`, but keys off the explicit
 * `code` field since the backend actually sends one for this error (unlike
 * the service-area case, which has no discriminator and keys off `details`
 * shape instead).
 */
export interface ShopNotOpenTodayErrorInfo {
  message: string
  todayStatus: ShopTodayStatus | null
  reason: string | null
  /** Outside opening hours, as opposed to closed for the day. */
  closedForNow?: boolean
}

export function getShopNotOpenTodayErrorInfo(
  error: unknown,
): ShopNotOpenTodayErrorInfo | null {
  if (!axios.isAxiosError(error) || error.response?.status !== 403) {
    return null
  }

  const data = error.response.data as
    | {
        message?: string
        details?: {
          code?: string
          data?: { todayStatus?: ShopTodayStatus; reason?: string | null; closedForNow?: boolean }
        }
      }
    | undefined
  const details = data?.details

  if (details?.code !== 'SHOP_NOT_OPEN_TODAY') {
    return null
  }

  return {
    message:
      typeof data?.message === 'string' && data.message
        ? data.message
        : 'This shop is not open today.',
    todayStatus: details.data?.todayStatus ?? null,
    reason: details.data?.reason ?? null,
    closedForNow: details.data?.closedForNow ?? false,
  }
}

export function formatShopNotOpenTodayMessage(
  info: ShopNotOpenTodayErrorInfo,
): string {
  if (info.todayStatus === 'PENDING_CONFIRMATION') {
    return "This shop hasn't confirmed today's hours yet, so it can't accept orders right now. Please check back soon."
  }

  if (info.todayStatus === 'CLOSED' && !info.closedForNow) {
    return info.reason
      ? `This shop is closed today (${info.reason}). Please try again tomorrow or choose another shop.`
      : 'This shop is closed today. Please try again tomorrow or choose another shop.'
  }

  return info.message
}
