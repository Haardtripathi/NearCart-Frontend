import { httpClient } from '@/api/http'
import type {
  AuthMeResponse,
  AuthResponse,
  LoginPayload,
  LogoutResponse,
  RegisterCustomerPayload,
  RegisterShopOwnerPayload,
  SendOtpResponse,
  VerifyOtpResponse,
} from '@/types/auth'

export async function login(payload: LoginPayload) {
  const { data } = await httpClient.post<AuthResponse>('/auth/login', payload)

  return data
}

export async function registerCustomer(payload: RegisterCustomerPayload) {
  const { data } = await httpClient.post<AuthResponse>(
    '/auth/register/customer',
    payload,
  )

  return data
}

export async function registerShopOwner(payload: RegisterShopOwnerPayload) {
  const { data } = await httpClient.post<AuthResponse>(
    '/auth/register/shop-owner',
    payload,
  )

  return data
}

export async function refreshSession() {
  const { data } = await httpClient.post<AuthResponse>('/auth/refresh')

  return data
}

export async function fetchMe() {
  const { data } = await httpClient.get<AuthMeResponse>('/auth/me')

  return data
}

export async function logout() {
  const { data } = await httpClient.post<LogoutResponse>('/auth/logout')

  return data
}

/** Emails a code for a new password. The answer never says whether the address has an account. */
export async function requestPasswordCode(email: string) {
  await httpClient.post('/auth/forgot-password', { email })
}

export async function resetPasswordWithCode(payload: { email: string; code: string; password: string }) {
  await httpClient.post('/auth/reset-password-code', payload)
}

export async function sendEmailOtp() {
  const { data } = await httpClient.post<SendOtpResponse>('/auth/otp/send')

  return data
}

export async function verifyEmailOtp(code: string) {
  const { data } = await httpClient.post<VerifyOtpResponse>('/auth/otp/verify', {
    code,
  })

  return data
}

/** Logs every other phone and computer out. The answer is a new session for this one. */
export async function changePassword(payload: { currentPassword: string; newPassword: string }) {
  const { data } = await httpClient.post<AuthResponse>('/auth/change-password', payload)

  return data
}

/** The code goes to the new address; nothing changes yet. */
export async function startEmailChange(payload: { email: string; password: string }) {
  await httpClient.post('/auth/change-email', payload)
}

export async function finishEmailChange(payload: { email: string; code: string }) {
  const { data } = await httpClient.post<{ item: { email: string } }>('/auth/change-email/confirm', payload)

  return data
}
