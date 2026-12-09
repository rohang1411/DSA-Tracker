import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import { Check, ChevronDown } from 'lucide-react'

export type SelectOption<T extends string | number = string> = {
  value: T
  label: string
  /** Secondary text shown right-aligned in the menu. */
  hint?: string
  icon?: ReactNode
}

type Props<T extends string | number> = {
  value: T
  options: SelectOption<T>[]
  onChange: (value: T) => void
  /** Accessible name, and the visible prefix when `prefix` is true. */
  label: string
  /** Shows the label before the value ("Sort · Name"). */
  prefix?: boolean
  size?: 'sm' | 'md'
  /** Stretch to the width of its container. */
  block?: boolean
  align?: 'start' | 'end'
  className?: string
  disabled?: boolean
  /** Stop clicks from reaching a clickable parent such as a table row. */
  isolate?: boolean
}

type Placement = { top?: number; bottom?: number; left: number; minWidth: number; maxHeight: number }

const MENU_GAP = 6
const VIEWPORT_PAD = 10
const MAX_MENU = 320

/**
 * A listbox dropdown that replaces the native <select>. The menu is rendered in a portal and positioned
 * against the viewport, so scrolling tables and cards never clip it, and it flips upwards near the
 * bottom of the screen. Keyboard: arrows, Home/End, Enter/Space, Escape, and type-ahead.
 */
function SelectInner<T extends string | number>({
  value,
  options,
  onChange,
  label,
  prefix = false,
  size = 'md',
  block = false,
  align = 'start',
  className,
  disabled,
  isolate,
}: Props<T>) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [placement, setPlacement] = useState<Placement | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const typed = useRef({ text: '', at: 0 })
  const id = useId()

  const selectedIndex = useMemo(() => options.findIndex((option) => option.value === value), [options, value])
  const selected = options[selectedIndex]

  const close = useCallback((restoreFocus = true) => {
    setOpen(false)
    if (restoreFocus) trigger.current?.focus({ preventScroll: true })
  }, [])

  const place = useCallback(() => {
    const button = trigger.current
    const list = menu.current
    if (!button) return
    const rect = button.getBoundingClientRect()
    const below = window.innerHeight - rect.bottom - VIEWPORT_PAD - MENU_GAP
    const above = rect.top - VIEWPORT_PAD - MENU_GAP
    const wanted = Math.min(list?.scrollHeight ?? MAX_MENU, MAX_MENU)
    const flip = below < wanted && above > below
    const width = Math.max(rect.width, 180)
    const left = align === 'end' ? Math.max(VIEWPORT_PAD, rect.right - width) : Math.min(rect.left, window.innerWidth - width - VIEWPORT_PAD)
    setPlacement({
      left: Math.max(VIEWPORT_PAD, left),
      minWidth: rect.width,
      maxHeight: Math.max(120, Math.min(MAX_MENU, flip ? above : below)),
      ...(flip ? { bottom: window.innerHeight - rect.top + MENU_GAP } : { top: rect.bottom + MENU_GAP }),
    })
  }, [align])

  useLayoutEffect(() => {
    if (open) place()
  }, [open, place, options.length])

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node
      if (menu.current?.contains(target) || trigger.current?.contains(target)) return
      close(false)
    }
    const onScroll = (event: Event) => {
      if (menu.current?.contains(event.target as Node)) return
      place()
    }
    document.addEventListener('pointerdown', onPointer)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [close, open, place])

  // Keep the highlighted option in view.
  useEffect(() => {
    if (!open || active < 0) return
    menu.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active, open])

  const openMenu = (index = selectedIndex) => {
    setActive(index >= 0 ? index : 0)
    setOpen(true)
  }

  const choose = (index: number) => {
    const option = options[index]
    if (!option) return
    if (option.value !== value) onChange(option.value)
    close()
  }

  const onKeyDown = (event: ReactKeyboardEvent) => {
    const last = options.length - 1
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
        event.preventDefault()
        openMenu()
      }
      return
    }
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        setActive((current) => Math.min(last, current + 1))
        break
      case 'ArrowUp':
        event.preventDefault()
        setActive((current) => Math.max(0, current - 1))
        break
      case 'Home':
        event.preventDefault()
        setActive(0)
        break
      case 'End':
        event.preventDefault()
        setActive(last)
        break
      case 'Enter':
      case ' ':
        event.preventDefault()
        choose(active)
        break
      case 'Escape':
        event.preventDefault()
        event.stopPropagation()
        close()
        break
      case 'Tab':
        close(false)
        break
      default:
        if (event.key.length === 1 && !event.metaKey && !event.ctrlKey) {
          const now = Date.now()
          typed.current = { text: (now - typed.current.at > 700 ? '' : typed.current.text) + event.key.toLowerCase(), at: now }
          const hit = options.findIndex((option) => option.label.toLowerCase().startsWith(typed.current.text))
          if (hit >= 0) setActive(hit)
        }
    }
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-menu` : undefined}
        aria-label={`${label}: ${selected?.label ?? ''}`}
        disabled={disabled}
        className={clsx('select', `select-${size}`, block && 'select-block', open && 'is-open', className)}
        onClick={(event) => {
          if (isolate) event.stopPropagation()
          if (open) close(false)
          else openMenu()
        }}
        onKeyDown={onKeyDown}
      >
        {selected?.icon}
        <span className="select-value">
          {prefix && <span className="select-prefix">{label}</span>}
          <span className="select-text">{selected?.label ?? '—'}</span>
        </span>
        <ChevronDown size={14} className="select-chevron" aria-hidden />
      </button>
      {open &&
        placement &&
        createPortal(
          <div
            ref={menu}
            id={`${id}-menu`}
            role="listbox"
            aria-label={label}
            className="select-menu"
            style={{ ...placement }}
            onKeyDown={onKeyDown}
            onClick={(event) => event.stopPropagation()}
          >
            {options.map((option, index) => (
              <div
                key={String(option.value)}
                role="option"
                data-index={index}
                aria-selected={option.value === value}
                className={clsx('select-option', index === active && 'is-active', option.value === value && 'is-selected')}
                onPointerEnter={() => setActive(index)}
                onClick={() => choose(index)}
              >
                {option.icon}
                <span className="select-option-label">{option.label}</span>
                {option.hint && <small>{option.hint}</small>}
                {option.value === value && <Check size={14} className="select-check" aria-hidden />}
              </div>
            ))}
          </div>,
          document.body,
        )}
    </>
  )
}

/** `memo` keeps hundreds of per-row selects cheap: they only re-render when their own value changes. */
export const Select = memo(SelectInner) as typeof SelectInner
