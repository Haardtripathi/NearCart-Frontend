import type { Order } from '@/types/order'
import { formatCurrency } from '@/utils/formatCurrency'
import { formatDateTime } from '@/utils/formatDateTime'

/** Only on paper: the page itself is hidden while printing. */
export function PrintedBill({ order }: { order: Order }) {
  const sums: Array<[string, number]> = [
    ['Items', order.subtotal],
    ['Delivery', order.deliveryFee],
    ['Weather surcharge', order.weatherSurchargeFee],
    ['Discount', -order.discountAmount],
  ]

  return (
    <div className="hidden text-sm text-black print:block">
      <h1 className="text-xl font-bold">{order.shopName}</h1>
      <p>Ordered with NearCart</p>
      {order.seller?.fssaiNumber ? <p>Food licence (FSSAI): {order.seller.fssaiNumber}</p> : null}
      {order.seller?.gstin ? <p>GST number: {order.seller.gstin}</p> : null}
      <p className="mt-4">
        Order {order.orderNumber}, {formatDateTime(order.placedAt)}
      </p>
      <p>
        {order.customerName}, {[order.deliveryAddressLine1, order.deliveryAddressLine2, order.area, order.city, order.pincode].filter(Boolean).join(', ')}
      </p>
      <table className="mt-4 w-full border-collapse">
        <tbody>
          {order.items
            .filter((item) => !item.photoStatus || item.photoStatus === 'ACCEPTED')
            .map((item) => (
              <tr key={item.id} className="border-b border-black/20">
                <td className="w-12 py-1 pr-2">{item.quantity} ×</td>
                <td className="py-1">{[item.name, item.size].filter(Boolean).join(', ')}</td>
                <td className="py-1 text-right">{formatCurrency(item.lineTotal)}</td>
              </tr>
            ))}
          {sums
            .filter(([label, amount]) => label === 'Items' || amount !== 0)
            .map(([label, amount]) => (
              <tr key={label}>
                <td className="pt-1" colSpan={2}>{label}</td>
                <td className="pt-1 text-right">{formatCurrency(amount)}</td>
              </tr>
            ))}
          <tr className="border-t-2 border-black font-bold">
            <td className="pt-1" colSpan={2}>Total, {order.paymentStatus === 'PAID' ? 'paid' : 'to pay at the door'}</td>
            <td className="pt-1 text-right">{formatCurrency(order.totalAmount)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}
