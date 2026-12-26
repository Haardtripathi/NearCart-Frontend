/** The green or brown mark printed on Indian food packs. Nothing when the shop didn't say. */
export function VegMark({ foodType, className = '' }: { foodType?: 'VEG' | 'NON_VEG' | null; className?: string }) {
  if (!foodType) return null
  const veg = foodType === 'VEG'
  return (
    <span
      aria-label={veg ? 'Veg' : 'Non-veg'}
      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border-[1.5px] bg-white ${veg ? 'border-green-700' : 'border-red-800'} ${className}`}
      role="img"
      title={veg ? 'Veg' : 'Non-veg'}
    >
      {veg ? (
        <span className="h-2 w-2 rounded-full bg-green-700" />
      ) : (
        <span className="border-x-[4px] border-b-[7px] border-x-transparent border-b-red-800" />
      )}
    </span>
  )
}
