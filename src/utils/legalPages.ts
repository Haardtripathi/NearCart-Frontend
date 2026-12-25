import { apiBaseUrl } from '@/api/http'

/** The privacy policy and the terms are served by the NearCart server, the same for apps and web. */
export const legalPageUrl = (page: 'privacy' | 'terms') => `${apiBaseUrl}/public/${page}`
