import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/components/ui/Primitives';

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
}

interface SelectProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  'aria-label'?: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
  className?: string;
  menuClassName?: string;
}

interface MenuCoords {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  openUpward: boolean;
}

export function Select({
  id,
  value,
  onChange,
  options,
  placeholder = 'Select an option',
  'aria-label': ariaLabel,
  disabled = false,
  size = 'md',
  className,
  menuClassName,
}: SelectProps) {
  const generatedId = useId();
  const triggerId = id || `select-${generatedId}`;
  const listboxId = `${triggerId}-listbox`;

  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const [coords, setCoords] = useState<MenuCoords | null>(null);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const selectedOption = options.find((opt) => opt.value === value);

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  useEffect(() => () => clearCloseTimer(), []);

  const closeMenu = () => {
    if (!open || closing) return;
    setClosing(true);
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setOpen(false);
      setClosing(false);
    }, 120);
  };

  const openMenu = () => {
    if (disabled || options.length === 0) return;
    clearCloseTimer();
    setClosing(false);
    const selectedIdx = options.findIndex((o) => o.value === value);
    setHighlightedIndex(selectedIdx >= 0 ? selectedIdx : 0);
    setOpen(true);
  };

  const updatePosition = () => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const gap = 6;
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;
    const spaceBelow = viewportH - rect.bottom - gap - 12;
    const spaceAbove = rect.top - gap - 12;
    const openUpward = spaceBelow < 180 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(140, Math.min(272, openUpward ? spaceAbove : spaceBelow));
    const menuWidth = Math.min(Math.max(rect.width, 240), viewportW - 24);
    const left = Math.max(12, Math.min(rect.left, viewportW - menuWidth - 12));
    const top = openUpward ? Math.max(12, rect.top - gap) : rect.bottom + gap;

    setCoords({ top, left, width: menuWidth, maxHeight, openUpward });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      closeMenu();
    };

    const handleScrollOrResize = () => updatePosition();

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [open]);

  const commitSelection = (opt: SelectOption, e?: React.MouseEvent) => {
    e?.stopPropagation();
    onChange(opt.value);
    closeMenu();
    triggerRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;

    if (!open || closing) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openMenu();
      }
      return;
    }

    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      closeMenu();
      triggerRef.current?.focus();
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev + 1) % Math.max(options.length, 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev <= 0 ? options.length - 1 : prev - 1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setHighlightedIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setHighlightedIndex(options.length - 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const target = options[highlightedIndex];
      if (target) commitSelection(target);
    }
  };

  const sizeClasses =
    size === 'sm'
      ? 'min-h-[34px] px-2.5 py-1.5 text-xs'
      : 'min-h-[38px] px-3 py-2 text-sm';

  return (
    <>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open && !closing}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation();
          if (open && !closing) closeMenu();
          else openMenu();
        }}
        onKeyDown={handleKeyDown}
        className={cn(
          'group inline-flex min-w-0 max-w-full items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-xs transition-[border-color,background-color,box-shadow] duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-elevated)]/60 focus-visible:border-[var(--accent-primary)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer',
          sizeClasses,
          open && 'border-[var(--accent-primary)] ring-2 ring-[var(--accent-primary)]/20',
          className
        )}
        title={selectedOption ? selectedOption.label : placeholder}
      >
        <span className={cn('min-w-0 flex-1 truncate text-left', !selectedOption && 'text-[var(--text-muted)]')}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          className={cn(
            'h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform duration-150 group-hover:text-[var(--text-secondary)]',
            open && !closing && 'rotate-180 text-[var(--accent-primary)]'
          )}
          aria-hidden="true"
        />
      </button>

      {open &&
        coords &&
        createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel || placeholder}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              width: coords.width,
              maxHeight: coords.maxHeight,
              transform: coords.openUpward ? 'translateY(-100%)' : undefined,
              zIndex: 70,
            }}
            className={cn(
              'liquid-glass overflow-y-auto rounded-xl p-1.5 transition-all duration-150 origin-top',
              closing ? 'pointer-events-none scale-95 opacity-0' : 'scale-100 opacity-100',
              menuClassName
            )}
          >
            {options.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isHighlighted = idx === highlightedIndex;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  title={opt.label}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  onClick={(e) => commitSelection(opt, e)}
                  className={cn(
                    'flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors duration-100 cursor-pointer',
                    size === 'sm' && 'py-1.5 text-xs',
                    isSelected
                      ? 'bg-[var(--accent-primary)]/12 font-semibold text-[var(--accent-primary)]'
                      : isHighlighted
                        ? 'bg-[var(--bg-surface-elevated)] text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-elevated)] hover:text-[var(--text-primary)]'
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <div className="break-words leading-snug">{opt.label}</div>
                    {opt.description && (
                      <div className="mt-0.5 break-words text-[11px] font-normal leading-snug text-[var(--text-muted)]">
                        {opt.description}
                      </div>
                    )}
                  </div>
                  {isSelected && (
                    <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
}
