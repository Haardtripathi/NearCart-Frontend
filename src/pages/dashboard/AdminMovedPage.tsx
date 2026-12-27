/** NearCart's admins have their own app and website; this website no longer has admin pages. */
export function AdminMovedPage() {
  return (
    <section className="rounded-[2rem] border border-white/80 bg-white/85 p-6">
      <h2 className="font-display text-2xl text-ink-900">Admins use NearCart Admin now</h2>
      <p className="mt-2 max-w-prose text-slate-600">
        Customers, shops, orders and approvals moved to the NearCart Admin app and website. Log in there with the email and password of the NearCart admin account you used in the Partner app.
      </p>
    </section>
  )
}
