import { useRef, useState } from 'react'

import { ProductImage } from '@/components/shop/ProductImage'

interface ProductPhotosProps {
  photos: string[] | undefined
  image: string | null
  category: string | null | undefined
  name: string
  className: string
  iconClassName?: string
}

/** One photo as always; several can be swiped, or moved with the dots. */
export function ProductPhotos({ photos, ...rest }: ProductPhotosProps) {
  const strip = useRef<HTMLDivElement | null>(null)
  const [shown, setShown] = useState(0)
  if (!photos || photos.length < 2) return <ProductImage {...rest} />

  return (
    <div className="relative">
      <div
        aria-label={`Photos of ${rest.name}`}
        className="flex snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        onScroll={(event) => setShown(Math.round(event.currentTarget.scrollLeft / Math.max(1, event.currentTarget.clientWidth)))}
        ref={strip}
        role="group"
        tabIndex={0}
      >
        {photos.map((photo) => (
          <div className="w-full shrink-0 snap-center" key={photo}>
            <ProductImage {...rest} image={photo} />
          </div>
        ))}
      </div>
      <div className="absolute inset-x-0 bottom-0 flex justify-center">
        {photos.map((photo, index) => (
          <button
            aria-current={index === shown}
            aria-label={`Photo ${index + 1} of ${photos.length}`}
            className="p-2"
            key={photo}
            onClick={(event) => {
              event.preventDefault()
              strip.current?.scrollTo({ left: index * strip.current.clientWidth, behavior: 'smooth' })
            }}
            type="button"
          >
            <span className={`block h-2 w-2 rounded-full ring-1 ring-black/20 ${index === shown ? 'bg-ink-900' : 'bg-white'}`} />
          </button>
        ))}
      </div>
    </div>
  )
}
