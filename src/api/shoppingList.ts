import { httpClient } from '@/api/http'
import type { PublicCatalogProduct, PublicShopSummary } from '@/types/api'

export interface ListPick {
  variantId: string
  quantity: number
  /** False when the shop has it, but not in the amount on the list. */
  exact: boolean
  total: number
}

export interface ListMatch {
  lines: Array<{ text: string; name: string }>
  leftOut: number
  shops: Array<{
    shop: PublicShopSummary
    found: number
    total: number
    lines: Array<{ line: number; options: Array<{ product: PublicCatalogProduct; pick: ListPick }> }>
  }>
}

/** Whether photos of lists can be read now. */
export async function getListOptions() {
  const { data } = await httpClient.get<{ photo: boolean; maxLines: number }>('/customer/shopping-list')

  return data
}

export async function matchList(payload: { text: string; lat: number; lng: number; shopId?: string }) {
  const { data } = await httpClient.post<ListMatch>('/customer/shopping-list/match', payload, { timeout: 45_000 })

  return data
}

/** The photo is only read, not kept. */
export async function readListPhoto(photo: File) {
  const form = new FormData()
  form.append('file', photo)
  const { data } = await httpClient.post<{ lines: string[] }>('/customer/shopping-list/photo', form, {
    timeout: 60_000,
    headers: { 'Content-Type': 'multipart/form-data' },
  })

  return data.lines
}
