/** One-tap notes for the driver. No "leave it at the door": every order is paid in cash there. */
export const QUICK_DELIVERY_NOTES = ['Call when you arrive', "Don't ring the bell", 'Bring change for ₹500', 'Ask the guard for directions']

/** Adds the quick note to what is already written, or takes it out again. */
export function toggleDeliveryNote(notes: string, quickNote: string): string {
  const parts = notes.split('. ').map((part) => part.trim()).filter(Boolean)
  const isOn = parts.includes(quickNote)
  return (isOn ? parts.filter((part) => part !== quickNote) : [...parts, quickNote]).join('. ')
}

export function hasDeliveryNote(notes: string, quickNote: string): boolean {
  return notes.split('. ').some((part) => part.trim() === quickNote)
}
