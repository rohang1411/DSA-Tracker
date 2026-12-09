import { useEffect, useRef, useState } from 'react'

/** How long a count-up should take in the current theme: four times its base duration, 0 for themes that do not animate. */
const countDuration = () => {
  if (typeof window === 'undefined') return 0
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return 0
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--dur').trim()
  const ms = raw.endsWith('ms') ? Number.parseFloat(raw) : raw.endsWith('s') ? Number.parseFloat(raw) * 1000 : 0
  return Number.isFinite(ms) ? Math.min(ms * 4.5, 900) : 0
}

/**
 * A number that counts up (or down) to its value instead of snapping. It animates on arrival and on every
 * change, uses requestAnimationFrame only while moving, and shows the final value immediately when the
 * theme or the user's settings say not to animate. The real value is always what assistive tech reads.
 */
export function AnimatedNumber({ value, format }: { value: number; format?: (value: number) => string }) {
  const [shown, setShown] = useState(value)
  const from = useRef(0)
  const first = useRef(true)

  useEffect(() => {
    const duration = countDuration()
    const start = first.current ? 0 : from.current
    first.current = false
    if (!duration || start === value) {
      from.current = value
      setShown(value)
      return
    }
    let frame = 0
    const began = performance.now()
    const tick = (now: number) => {
      const progress = Math.min((now - began) / duration, 1)
      const eased = 1 - Math.pow(1 - progress, 3)
      const current = start + (value - start) * eased
      from.current = current
      setShown(current)
      if (progress < 1) frame = requestAnimationFrame(tick)
      else from.current = value
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [value])

  const text = format ? format(Math.round(shown)) : String(Math.round(shown))
  const final = format ? format(value) : String(value)
  return (
    <span aria-label={final}>
      <span aria-hidden>{text}</span>
    </span>
  )
}
