import { useEffect, useId, useRef, useState, type ComponentProps } from 'react'
import { Check } from 'lucide-react'
import { Input } from './input'
import { InputGroupInput } from './input-group'
import { Popover, PopoverAnchor, PopoverContent } from './popover'

type Props = Omit<ComponentProps<'input'>, 'list' | 'value' | 'onChange' | 'ref'> & {
  value: string
  onValueChange: (value: string) => void
  suggestions: readonly string[]
  labelFor?: (value: string) => string
  grouped?: boolean
  commaSeparated?: boolean
}

// Suggestions are optional. Keep focus and free-form input on the field, including
// when the user enters a branch or a domain the server has never seen.
export function SuggestionInput({ value, onValueChange, suggestions, labelFor, grouped, commaSeparated, ...props }: Props) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [show, setShow] = useState(false)
  const [active, setActive] = useState(-1)
  const Field = grouped ? InputGroupInput : Input
  const prefix = commaSeparated ? value.slice(0, value.lastIndexOf(',') + 1) : ''
  const term = value.slice(prefix.length).trim()
  const query = term.toLowerCase()
  const matches = !query || suggestions.includes(term) ? suggestions : suggestions.filter(item =>
    item.toLowerCase().includes(query) || labelFor?.(item).toLowerCase().includes(query),
  )
  const open = show && matches.length > 0
  const highlighted = open && matches[active] !== undefined ? id + '-' + active : undefined
  useEffect(() => {
    if (highlighted) document.getElementById(highlighted)?.scrollIntoView({ block: 'nearest' })
  }, [highlighted])

  function toggle(next: boolean) {
    setShow(next)
    setActive(-1)
  }
  function choose(item: string) {
    onValueChange(prefix ? prefix + ' ' + item : item)
    toggle(false)
  }

  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverAnchor asChild>
        <Field
          {...props}
          ref={input}
          value={value}
          autoComplete="off"
          role={suggestions.length ? 'combobox' : undefined}
          aria-autocomplete={suggestions.length ? 'list' : undefined}
          aria-expanded={suggestions.length ? open : undefined}
          aria-controls={open ? id : undefined}
          aria-activedescendant={highlighted}
          onFocus={() => toggle(true)}
          onClick={() => toggle(true)}
          onChange={event => {
            onValueChange(event.target.value)
            toggle(true)
          }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || !matches.length) return
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              setShow(true)
              const down = event.key === 'ArrowDown'
              setActive(active < 0 ? (down ? 0 : matches.length - 1) : (active + (down ? 1 : -1) + matches.length) % matches.length)
            } else if (event.key === 'Enter' && highlighted) {
              event.preventDefault()
              choose(matches[active])
            } else if (event.key === 'Tab') toggle(false)
          }}
        />
      </PopoverAnchor>
      <PopoverContent
        align="start"
        role="listbox"
        id={id}
        aria-label={props['aria-label']}
        className="max-h-56 w-[var(--radix-popover-trigger-width)] min-w-44 gap-0 overflow-y-auto p-1"
        onOpenAutoFocus={event => event.preventDefault()}
        onCloseAutoFocus={event => event.preventDefault()}
        onInteractOutside={event => { if (event.target === input.current) event.preventDefault() }}
        onMouseDown={event => event.preventDefault()}
      >
        {matches.map((item, index) => (
          <div
            id={id + '-' + index}
            key={item}
            role="option"
            aria-selected={item === term}
            data-active={active === index}
            className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm data-[active=true]:bg-accent"
            onPointerMove={() => setActive(index)}
            onClick={() => choose(item)}
          >
            {labelFor && <span className="shrink-0">{labelFor(item)}</span>}
            <span className="truncate font-mono text-xs">{item}</span>
            {term === item && <Check className="ml-auto size-4 shrink-0" />}
          </div>
        ))}
      </PopoverContent>
    </Popover>
  )
}
