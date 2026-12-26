import type { PublicCatalogProduct, PublicCatalogVariant } from '@/types/api'

// Same rules as the mobile app's packSizeLabel() and the backend's resolvePackSize(). The default
// unit name ("Pieces") says nothing to a shopper.
const GENERIC_UNIT_LABELS = new Set(['piece', 'pieces', 'pcs', 'pc', 'nos', 'unit', 'units', 'each', 'default'])

export function isMeaningfulUnitLabel(label: string | null | undefined): label is string {
  return Boolean(label) && !GENERIC_UNIT_LABELS.has(label!.trim().toLowerCase())
}

/** On a card. With several sizes it says which one the price is for: "1 kg · 5 sizes". */
export function cardSizeLabel(product: PublicCatalogProduct): string | null {
  if (product.variantCount <= 1) return packSizeLabel(product)
  const priced = packSizeLabel(product, product.variants?.find((entry) => entry.id === product.variantId))
  return [priced, `${product.variantCount} sizes`].filter(Boolean).join(' · ')
}

/** "5 kg", "200 g": the variant's name, unless it only repeats the product's name. */
export function packSizeLabel(
  product: Pick<PublicCatalogProduct, 'name' | 'unitLabel' | 'variants'>,
  variant?: PublicCatalogVariant,
): string | null {
  const chosen = variant ?? product.variants?.find((entry) => entry.isDefault) ?? product.variants?.[0]
  const productName = product.name.trim().toLowerCase()

  return (
    [chosen?.name, chosen?.unitLabel, product.unitLabel].find(
      (value) => isMeaningfulUnitLabel(value) && !value.trim().toLowerCase().startsWith(productName),
    )?.trim() ?? null
  )
}
