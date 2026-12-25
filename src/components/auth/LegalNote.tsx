import { legalPageUrl } from '@/utils/legalPages'

const linkClass = 'font-bold text-nearkart-700 underline underline-offset-4'

export function LegalNote() {
  return (
    <p className="mt-8 px-4 text-center text-xs leading-relaxed text-ink-500 sm:px-10">
      By continuing you accept the{' '}
      <a className={linkClass} href={legalPageUrl('terms')} rel="noreferrer" target="_blank">Terms</a> and the{' '}
      <a className={linkClass} href={legalPageUrl('privacy')} rel="noreferrer" target="_blank">Privacy policy</a>.
    </p>
  )
}
