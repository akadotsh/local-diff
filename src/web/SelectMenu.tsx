import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as stylex from "@stylexjs/stylex";
import { styles } from "./styles";

export type SelectOption<T extends string = string> = {
  value: T;
  label: string;
};

export function SelectMenu<T extends string = string>({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder = "Select…",
  title,
  disabled = false,
  align = "end",
  variant = "header",
  icon,
  className,
}: {
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (next: T) => void;
  ariaLabel: string;
  placeholder?: string;
  title?: string;
  disabled?: boolean;
  align?: "start" | "end";
  variant?: "header" | "inline";
  icon?: React.ReactNode;
  className?: string;
}) {
  const listboxId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const selectedIndex = options.findIndex(option => option.value === value);
  const [activeIndex, setActiveIndex] = useState(() => Math.max(0, selectedIndex));
  const [position, setPosition] = useState<{
    top?: number;
    bottom?: number;
    left?: number;
    right?: number;
    minWidth: number;
    origin: string;
  }>({ top: 0, right: 0, minWidth: 148, origin: "top right" });

  useLayoutEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const estimatedHeight = Math.min(260, options.length * 30 + 10);
      const placeAbove = rect.bottom + estimatedHeight + 12 > window.innerHeight && rect.top > estimatedHeight + 12;
      const verticalOrigin = placeAbove ? "bottom" : "top";
      const horizontalOrigin = align === "end" ? "right" : "left";
      setPosition({
        top: placeAbove ? undefined : Math.round(rect.bottom + 5),
        bottom: placeAbove ? Math.round(window.innerHeight - rect.top + 5) : undefined,
        left: align === "start" ? Math.max(8, Math.round(rect.left)) : undefined,
        right: align === "end" ? Math.max(8, Math.round(window.innerWidth - rect.right)) : undefined,
        minWidth: Math.max(148, Math.round(rect.width)),
        origin: `${verticalOrigin} ${horizontalOrigin}`,
      });
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, align, options.length]);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(Math.max(0, options.findIndex(option => option.value === value)));
    menuRef.current?.focus();
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [open, options, value]);

  function closeAndRestoreFocus() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  function commit(index: number) {
    const chosen = options[index];
    if (!chosen) return;
    onChange(chosen.value);
    closeAndRestoreFocus();
  }

  const currentLabel = selectedIndex >= 0 ? options[selectedIndex].label : placeholder;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        title={title}
        data-open={open || undefined}
        className={`select-trigger select-trigger-${variant} ${stylex.props(
          styles.selectTrigger,
          variant === "header" && styles.selectTriggerHeader,
          variant === "inline" && styles.selectTriggerInline,
        ).className}${className ? ` ${className}` : ""}`}
        onClick={() => {
          if (!disabled) setOpen(current => !current);
        }}
        onKeyDown={event => {
          if (disabled) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        {icon}
        <span className={stylex.props(styles.selectTriggerLabel).className}>{currentLabel}</span>
        <svg
          className={`select-chevron ${stylex.props(styles.selectChevron, open && styles.selectChevronOpen).className}`}
          viewBox="0 0 16 16"
          aria-hidden="true"
        >
          <path d="m4.5 6.25 3.5 3.5 3.5-3.5" />
        </svg>
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            tabIndex={-1}
            aria-label={ariaLabel}
            aria-activedescendant={options[activeIndex] ? `${listboxId}-${activeIndex}` : undefined}
            data-placement={position.bottom !== undefined ? "top" : "bottom"}
            className={`select-popover ${stylex.props(styles.selectPopover).className}`}
            style={{
              top: position.top,
              bottom: position.bottom,
              left: position.left,
              right: position.right,
              minWidth: position.minWidth,
              transformOrigin: position.origin,
            }}
            onKeyDown={event => {
              if (!options.length) return;
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                document.documentElement.dataset.focusSource = "escape";
                closeAndRestoreFocus();
              } else if (event.key === "Tab") {
                setOpen(false);
              } else if (event.key === "ArrowDown") {
                event.preventDefault();
                setActiveIndex(index => (index + 1) % options.length);
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setActiveIndex(index => (index - 1 + options.length) % options.length);
              } else if (event.key === "Home") {
                event.preventDefault();
                setActiveIndex(0);
              } else if (event.key === "End") {
                event.preventDefault();
                setActiveIndex(options.length - 1);
              } else if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                commit(activeIndex);
              }
            }}
          >
            {options.map((option, index) => {
              const isSelected = option.value === value;
              const isHighlighted = index === activeIndex;
              return (
                <div
                  key={option.value}
                  id={`${listboxId}-${index}`}
                  role="option"
                  aria-selected={isSelected}
                  data-highlighted={isHighlighted || undefined}
                  className={`select-option ${stylex.props(
                    styles.selectOption,
                    isHighlighted && styles.selectOptionHighlighted,
                    isSelected && styles.selectOptionSelected,
                  ).className}`}
                  onPointerMove={() => {
                    if (activeIndex !== index) setActiveIndex(index);
                  }}
                  onPointerDown={event => event.preventDefault()}
                  onClick={() => commit(index)}
                >
                  <span className={stylex.props(styles.selectOptionLabel).className}>{option.label}</span>
                  <span className={stylex.props(styles.selectOptionCheck).className} aria-hidden="true">
                    {isSelected && (
                      <svg viewBox="0 0 16 16">
                        <path d="m3.5 8.5 3 3 6-6.5" />
                      </svg>
                    )}
                  </span>
                </div>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}
