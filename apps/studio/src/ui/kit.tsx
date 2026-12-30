import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, X } from 'lucide-react';

export const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
/** 'Mod+Shift+Z' in the notation of this computer. */
export const keyText = (k: string): string =>
  (isMac ? k.replace('Mod', '⌘').replace('Shift', '⇧').replace('Alt', '⌥').replaceAll('+', '') : k.replace('Mod', 'Ctrl')) || '+';

interface IconButtonProps extends ComponentPropsWithoutRef<'button'> {
  label: string;
  keys?: string;
  small?: boolean;
}
export function IconButton({ label, keys, small, className = '', ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      data-tip={label}
      data-keys={keys}
      aria-keyshortcuts={keys?.replace('Mod', isMac ? 'Meta' : 'Control')}
      className={`icon-btn ${small ? 'small' : ''} ${className}`}
      {...rest}
    />
  );
}

interface SliderProps {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  hint?: string;
  unit?: string;
  disabled?: boolean;
  onChange: (v: number) => void;
  onEnd?: () => void;
}
export function Slider({ label, value, min = 0, max = 100, step = 1, hint, unit, disabled, onChange, onEnd }: SliderProps) {
  const id = useId();
  const [text, setText] = useState<string | null>(null);
  const shown = step < 1 ? value.toFixed(step < 0.1 ? 2 : 1) : String(Math.round(value));
  const enter = () => {
    if (text !== null) {
      const v = Number(text.replace(',', '.'));
      if (Number.isFinite(v) && text.trim()) onChange(Math.min(max, Math.max(min, v)));
      setText(null);
      onEnd?.();
    }
  };
  return (
    <div className="slider">
      <label htmlFor={id} data-tip={hint}>
        {label}
      </label>
      <input
        className="slider-num"
        aria-label={`${label}, exact value`}
        inputMode="decimal"
        value={text ?? shown}
        disabled={disabled}
        onFocus={(e) => {
          setText(shown);
          e.target.select();
        }}
        onChange={(e) => setText(e.target.value)}
        onBlur={enter}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') {
            setText(null);
            e.stopPropagation();
          }
        }}
      />
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-valuetext={`${shown}${unit ?? ''}`}
        aria-description={hint}
        style={{ ['--fill' as string]: `${((value - min) / (max - min)) * 100}%` }}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={onEnd}
        onKeyUp={onEnd}
      />
    </div>
  );
}

export function Segments<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string; hint?: string; disabled?: boolean }[];
  onChange: (v: T) => void;
}) {
  const name = useId();
  return (
    <div className="segments" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <label key={o.value} data-tip={o.hint}>
          <input type="radio" name={name} checked={o.value === value} disabled={o.disabled} onChange={() => onChange(o.value)} />
          {o.label}
        </label>
      ))}
    </div>
  );
}

export function Switch({
  label,
  checked,
  hint,
  onChange,
  disabled,
}: {
  label: string;
  checked: boolean;
  hint?: string;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="switch" data-tip={hint}>
      <span>{label}</span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

const openSections = new Map<string, boolean>();
export function Section({ title, children, open = true }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details className="section" open={openSections.get(title) ?? open} onToggle={(e) => openSections.set(title, e.currentTarget.open)}>
      <summary>
        {title}
        <ChevronRight size={14} aria-hidden />
      </summary>
      <div>{children}</div>
    </details>
  );
}

export function Dialog({
  title,
  onClose,
  children,
  footer,
  width,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  // A layout effect, so that the dialog closes while it is still on the page: only then can focus go back.
  useLayoutEffect(() => {
    const d = ref.current!,
      before = document.activeElement as HTMLElement | null;
    if (!d.open) d.showModal();
    return () => {
      d.close();
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      style={width ? { ['--w' as string]: `${width}px` } : undefined}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onPointerDown={(e) => {
        if (e.target === ref.current) {
          const b = ref.current.getBoundingClientRect();
          if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) onClose();
        }
      }}
    >
      <div className="dialog-head">
        <h2 id={id}>{title}</h2>
        <IconButton label="Close" onClick={onClose}>
          <X size={16} />
        </IconButton>
      </div>
      <div className="dialog-body">{children}</div>
      {footer && <div className="dialog-foot">{footer}</div>}
    </dialog>
  );
}

export function Menu({ label, icon, children, small }: { label: string; icon: ReactNode; children: ReactNode; small?: boolean }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLDivElement>(null),
    menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const b = button.current!.getBoundingClientRect(),
      m = menu.current!,
      w = m.offsetWidth,
      h = m.offsetHeight;
    m.style.left = `${Math.max(6, Math.min(innerWidth - w - 6, b.right - w))}px`;
    m.style.top = `${b.bottom + h + 8 > innerHeight ? Math.max(6, b.top - h - 5) : b.bottom + 5}px`;
    m.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
    const away = (e: Event) => {
      if (!m.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false);
    };
    addEventListener('pointerdown', away, true);
    addEventListener('resize', away);
    return () => {
      removeEventListener('pointerdown', away, true);
      removeEventListener('resize', away);
    };
  }, [open]);
  const keys = (e: React.KeyboardEvent) => {
    const items = [...menu.current!.querySelectorAll<HTMLElement>('button:not(:disabled)')],
      at = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') {
      e.stopPropagation();
      setOpen(false);
      button.current?.querySelector('button')?.focus();
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    }
  };
  return (
    <>
      <div ref={button} style={{ display: 'contents' }}>
        <AnchorButton label={label} small={small} open={open} onClick={() => setOpen(!open)} anchor={button}>
          {icon}
        </AnchorButton>
      </div>
      {open && (
        <div ref={menu} className="menu" role="menu" aria-label={label} onKeyDown={keys} onClick={() => setOpen(false)}>
          {children}
        </div>
      )}
    </>
  );
}
/** `display: contents` has no box, so the menu is placed from the button inside. */
function AnchorButton({
  label,
  small,
  open,
  onClick,
  children,
  anchor,
}: {
  label: string;
  small?: boolean | undefined;
  open: boolean;
  onClick: () => void;
  children: ReactNode;
  anchor: React.RefObject<HTMLDivElement | null>;
}) {
  const set = (el: HTMLButtonElement | null) => {
    if (el && anchor.current) anchor.current.getBoundingClientRect = () => el.getBoundingClientRect();
  };
  return (
    <button
      ref={set}
      type="button"
      className={`icon-btn ${small ? 'small' : ''}`}
      aria-label={label}
      data-tip={open ? undefined : label}
      aria-haspopup="menu"
      aria-expanded={open}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
export function MenuItem({ icon, children, keys, ...rest }: ComponentPropsWithoutRef<'button'> & { icon?: ReactNode; keys?: string }) {
  return (
    <button type="button" role="menuitem" {...rest}>
      {icon}
      <span>{children}</span>
      {keys && <kbd>{keyText(keys)}</kbd>}
    </button>
  );
}

/** One tooltip for the whole app: any element with `data-tip` gets it on hover and on keyboard focus. */
export function Tooltips() {
  const [tip, setTip] = useState<{ text: string; keys?: string | undefined; x: number; y: number; below: boolean } | null>(null);
  useEffect(() => {
    let timer = 0,
      target: Element | null = null;
    const show = (el: Element) => {
      const b = el.getBoundingClientRect(),
        text = el.getAttribute('data-tip');
      if (!text || !b.width) return;
      const rail = el.closest('.rail') && innerWidth > 720;
      setTip(
        rail
          ? { text, keys: el.getAttribute('data-keys') ?? undefined, x: b.right + 8, y: b.top + b.height / 2, below: false }
          : { text, keys: el.getAttribute('data-keys') ?? undefined, x: b.left + b.width / 2, y: b.top < 60 ? b.bottom + 7 : b.top - 7, below: b.top < 60 },
      );
      setSide(rail ? 'right' : 'middle');
    };
    const over = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || matchMedia('(hover: none)').matches) return;
      const el = (e.target as Element).closest?.('[data-tip]') ?? null;
      if (el === target) return;
      target = el;
      clearTimeout(timer);
      setTip(null);
      if (el) timer = window.setTimeout(() => show(el), 420);
    };
    const focus = (e: FocusEvent) => {
      const el = e.target as Element;
      if (el.matches?.(':focus-visible') && el.hasAttribute('data-tip')) show(el);
    };
    const hide = () => {
      clearTimeout(timer);
      target = null;
      setTip(null);
    };
    document.addEventListener('pointerover', over);
    document.addEventListener('focusin', focus);
    document.addEventListener('focusout', hide);
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener('keydown', hide);
    return () => {
      document.removeEventListener('pointerover', over);
      document.removeEventListener('focusin', focus);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener('keydown', hide);
    };
  }, []);
  const [side, setSide] = useState<'right' | 'middle'>('middle');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !tip) return;
    const w = el.offsetWidth;
    if (side === 'middle') el.style.left = `${Math.max(6, Math.min(innerWidth - w - 6, tip.x - w / 2))}px`;
  }, [tip, side]);
  if (!tip) return null;
  return (
    <div
      ref={ref}
      className="tip"
      role="tooltip"
      style={
        side === 'right'
          ? { left: tip.x, top: tip.y, transform: 'translateY(-50%)' }
          : { left: tip.x, top: tip.y, transform: tip.below ? undefined : 'translateY(-100%)' }
      }
    >
      {tip.text}
      {tip.keys && <b>{keyText(tip.keys)}</b>}
    </div>
  );
}
