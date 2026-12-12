import { motion, useReducedMotion } from 'framer-motion'
import { Outlet, useLocation } from 'react-router-dom'

export function PageTransition() {
  const { pathname } = useLocation()
  const reducedMotion = useReducedMotion()

  // Unmount the previous route immediately so its redirects and form state can't
  // run against the incoming URL during an exit animation.
  return (
    <motion.div
      key={pathname}
      initial={reducedMotion ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.32, ease: [0.16, 1, 0.3, 1] }}
    >
      <Outlet />
    </motion.div>
  )
}
