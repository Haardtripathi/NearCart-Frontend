import type { ReactNode } from 'react'

import {
  CHOICE_LABELS,
  FILTER_CHOICES,
  SORT_LABELS,
  type FilterParam,
  type ShopFilters,
} from '@/utils/shopFilters'

interface ShopFilterBarProps {
  filters: ShopFilters
  categories: Array<{ category: string; shopCount: number }>
  // Without a delivery address there is no distance, fee or time to filter by.
  hasLocation: boolean
  hasFarShops: boolean
  canFavorite: boolean
  activeCount: number
  onChange: (param: FilterParam | 'sort', value: string) => void
  onClear: () => void
}

function pillClass(isActive: boolean) {
  return [
    'h-10 shrink-0 rounded-full border px-4 text-sm font-semibold outline-none transition focus-visible:ring-4 focus-visible:ring-nearkart-100',
    isActive
      ? 'border-nearkart-500 bg-nearkart-50 text-nearkart-800'
      : 'border-ink-200 bg-white text-ink-700 hover:border-nearkart-300',
  ].join(' ')
}

function TogglePill({ isActive, onClick, children }: { isActive: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button aria-pressed={isActive} className={`${pillClass(isActive)} whitespace-nowrap`} onClick={onClick} type="button">
      {children}
    </button>
  )
}

function SelectPill({ label, value, onChange, children, isActive = value !== '' }: {
  label: string
  value: string
  onChange: (value: string) => void
  children: ReactNode
  isActive?: boolean
}) {
  return (
    <span className="relative shrink-0">
      <select
        aria-label={label}
        className={`${pillClass(isActive)} max-w-56 cursor-pointer appearance-none truncate pr-9`}
        onChange={(event) => onChange(event.target.value)}
        value={value}
      >
        {children}
      </select>
      <svg aria-hidden="true" className="pointer-events-none absolute right-3.5 top-1/2 h-3 w-3 -translate-y-1/2 text-ink-500" fill="none" stroke="currentColor" strokeWidth={3} viewBox="0 0 24 24">
        <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  )
}

/** The same filters for the list and the map. A single row that scrolls sideways on a phone. */
export function ShopFilterBar({
  filters,
  categories,
  hasLocation,
  hasFarShops,
  canFavorite,
  activeCount,
  onChange,
  onClear,
}: ShopFilterBarProps) {
  const toggle = (param: FilterParam, isActive: boolean, value = '1') => onChange(param, isActive ? '' : value)
  const text = (value: number | null) => (value == null ? '' : String(value))
  const choices = (name: keyof typeof CHOICE_LABELS) =>
    FILTER_CHOICES[name].map((value) => (
      <option key={value} value={value}>
        {CHOICE_LABELS[name](value)}
      </option>
    ))

  return (
    <div
      aria-label="Filters"
      className="-mx-6 flex items-center gap-2 overflow-x-auto px-6 py-1 [scrollbar-width:none] sm:-mx-8 sm:px-8 lg:mx-0 lg:flex-wrap lg:px-0"
      role="group"
    >
      {activeCount > 0 ? (
        <button
          className="h-10 shrink-0 whitespace-nowrap rounded-full px-3 text-sm font-bold text-accent-600 underline underline-offset-4 hover:bg-accent-50 lg:order-last lg:px-1"
          onClick={onClear}
          type="button"
        >
          Clear all ({activeCount})
        </button>
      ) : null}
      <SelectPill isActive={filters.sort !== 'nearest'} label="Sort by" onChange={(value) => onChange('sort', value === 'nearest' ? '' : value)} value={filters.sort}>
        {Object.entries(SORT_LABELS).map(([value, label]) => (
          <option key={value} value={value}>
            Sort: {label}
          </option>
        ))}
      </SelectPill>
      <TogglePill isActive={filters.open} onClick={() => toggle('open', filters.open)}>
        Open now
      </TogglePill>
      <SelectPill label="Category" onChange={(value) => onChange('category', value)} value={filters.category}>
        <option value="">All categories</option>
        {/* A link can name a category nobody around here has; show it rather than look unset. */}
        {filters.category && !categories.some(({ category }) => category === filters.category) ? (
          <option value={filters.category}>{filters.category}</option>
        ) : null}
        {categories.map(({ category, shopCount }) => (
          <option key={category} value={category}>
            {category} ({shopCount})
          </option>
        ))}
      </SelectPill>
      <TogglePill isActive={filters.rating != null} onClick={() => toggle('rating', filters.rating != null, '4')}>
        ★ 4+
      </TogglePill>
      {hasLocation ? (
        <>
          <SelectPill label="Distance" onChange={(value) => onChange('distance', value)} value={text(filters.distance)}>
            <option value="">Any distance</option>
            {choices('distance')}
          </SelectPill>
          <SelectPill label="Delivery time" onChange={(value) => onChange('time', value)} value={text(filters.time)}>
            <option value="">Any time</option>
            {choices('time')}
          </SelectPill>
          <SelectPill label="Delivery fee" onChange={(value) => onChange('fee', value)} value={text(filters.fee)}>
            <option value="">Any fee</option>
            {choices('fee')}
          </SelectPill>
        </>
      ) : null}
      <SelectPill label="Minimum order" onChange={(value) => onChange('min', value)} value={text(filters.minOrder)}>
        <option value="">Any minimum order</option>
        {choices('min')}
      </SelectPill>
      {canFavorite || filters.favourites ? (
        <TogglePill isActive={filters.favourites} onClick={() => toggle('fav', filters.favourites)}>
          ♥ Favourites
        </TogglePill>
      ) : null}
      {hasFarShops || filters.hideFar ? (
        <TogglePill isActive={filters.hideFar} onClick={() => toggle('far', filters.hideFar, '0')}>
          Hide too far
        </TogglePill>
      ) : null}
    </div>
  )
}
