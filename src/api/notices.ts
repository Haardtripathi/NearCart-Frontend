import { httpClient } from '@/api/http'
import type { ServiceNotice } from '@/types/api'

export async function getServiceNotices(lat?: number, lng?: number) {
  const { data } = await httpClient.get<{ items: ServiceNotice[] }>('/public/notices', { params: { lat, lng } })
  return data.items
}
