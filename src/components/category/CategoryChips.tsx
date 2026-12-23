import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { getShopCategories } from '@/api/shops'
import { useDeliveryCoordinates } from '@/hooks/useDeliveryCoordinates'
import type { PublicShopCategorySummary } from '@/types/api'
import { getCategoryIcon } from '@/utils/categoryIcons'

interface CategoryChipsProps {
  activeCategory?: string
  onSelect?: (category: string) => void
  // Categories the page already knows, so this strip doesn't load them again.
  items?: PublicShopCategorySummary[]
  className?: string
}

/**
 * Horizontal strip of shop-type tiles from `GET /public/categories`. Clicking a chip navigates to
 * `/shops?category=...` by default; pass `onSelect` to override (e.g. `ShopsPage` uses it to
 * update its own filter state in place instead of a fresh navigation).
 */
export function CategoryChips({ activeCategory, onSelect, items, className = '' }: CategoryChipsProps) {
  const navigate = useNavigate()
  const [loadedCategories, setCategories] = useState<PublicShopCategorySummary[]>([])
  const categories = items ?? loadedCategories
  const hasItems = items != null
  const [isLoading, setIsLoading] = useState(!hasItems)
  // Only shop types that have a shop delivering to the customer, so a chip never leads to an
  // empty "No shops found" list.
  const { coordinates, isLocating } = useDeliveryCoordinates()
  const latitude = coordinates?.latitude
  const longitude = coordinates?.longitude

  useEffect(() => {
    // Wait for the device location to settle, so a GPS-only customer gets one scoped request
    // instead of an unscoped one followed by a scoped one seconds later.
    if (isLocating || hasItems) {
      return
    }

    let isMounted = true

    async function loadCategories() {
      try {
        const response = await getShopCategories({ lat: latitude, lng: longitude })

        if (isMounted) {
          setCategories(response.items)
        }
      } catch {
        if (isMounted) {
          setCategories([])
        }
      } finally {
        if (isMounted) {
          setIsLoading(false)
        }
      }
    }

    void loadCategories()

    return () => {
      isMounted = false
    }
  }, [hasItems, isLocating, latitude, longitude])

  function handleSelect(category: string) {
    if (onSelect) {
      onSelect(category)
      return
    }

    navigate(`/shops?category=${encodeURIComponent(category)}`)
  }

  if (isLoading) {
    return (
      <div className={`flex gap-3 overflow-x-auto pb-2 ${className}`.trim()}>
        {Array.from({ length: 6 }, (_, index) => (
          <div
            key={`category-skeleton-${index}`}
            className="h-28 w-28 shrink-0 animate-pulse rounded-3xl bg-ink-50"
          />
        ))}
      </div>
    )
  }

  if (categories.length === 0) {
    return null
  }

  return (
    <div className={`flex gap-3 overflow-x-auto pb-2 [scrollbar-width:thin] ${className}`.trim()}>
      {categories.map((category) => {
        const isActive = activeCategory === category.category

        return (
          <button
            key={category.category}
            className={[
              'group flex w-28 shrink-0 flex-col items-center gap-2.5 rounded-3xl border p-4 text-center transition-all active:scale-95',
              isActive
                ? 'border-nearkart-400 bg-nearkart-50 shadow-[var(--shadow-card-hover)]'
                : 'border-ink-100 bg-white shadow-[var(--shadow-card)] hover:-translate-y-0.5 hover:border-nearkart-200 hover:shadow-[var(--shadow-card-hover)]',
            ].join(' ')}
            onClick={() => handleSelect(category.category)}
            type="button"
          >
            <span
              className={[
                'flex h-12 w-12 items-center justify-center rounded-2xl text-2xl transition-colors',
                isActive ? 'bg-nearkart-600/10' : 'bg-ink-50 group-hover:bg-nearkart-50',
              ].join(' ')}
              aria-hidden="true"
            >
              {getCategoryIcon(category.category)}
            </span>
            <span className="text-xs font-bold text-ink-900 line-clamp-1">
              {category.category}
            </span>
            <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-400">
              {category.shopCount} shop{category.shopCount === 1 ? '' : 's'}
            </span>
          </button>
        )
      })}
    </div>
  )
}
