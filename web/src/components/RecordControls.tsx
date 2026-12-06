import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, SlidersHorizontal } from "lucide-react";
import { fulfillmentLabel, fulfillmentNames, type DrawRecord } from "../api";
import "./record-controls.css";

const options = [["", "全部领奖状态"], ...Object.entries(fulfillmentNames)];
export function FulfillmentFilter({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false),
    [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const selected = Math.max(
    0,
    options.findIndex(([key]) => key === value),
  );
  function choose(index: number) {
    onChange(options[index][0]);
    setOpen(false);
    trigger.current?.focus();
  }
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  return (
    <div
      className="record-status-picker"
      ref={root}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button
        type="button"
        className="record-status-trigger"
        ref={trigger}
        role="combobox"
        aria-label="领奖状态"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        onClick={() => {
          setActive(selected);
          setOpen(!open);
        }}
        onKeyDown={(event) => {
          if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
            event.preventDefault();
            setActive(
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? options.length - 1
                  : !open
                    ? selected
                    : (active +
                        (event.key === "ArrowDown" ? 1 : -1) +
                        options.length) %
                      options.length,
            );
            setOpen(true);
          } else if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            if (open) choose(active);
            else {
              setActive(selected);
              setOpen(true);
            }
          } else if (event.key === "Escape") {
            event.preventDefault();
            setOpen(false);
          } else if (event.key === "Tab") setOpen(false);
        }}
      >
        <SlidersHorizontal size={14} aria-hidden="true" />
        <span>{options[selected][1]}</span>
        <ChevronDown
          size={14}
          aria-hidden="true"
          className={open ? "is-open" : ""}
        />
      </button>
      {open && (
        <div
          className="record-status-menu"
          role="listbox"
          aria-label="领奖状态选项"
          id={id}
        >
          <p>筛选领奖进度</p>
          {options.map(([key, label], index) => (
            <div
              role="option"
              aria-selected={key === value}
              id={`${id}-${index}`}
              key={key}
              className={active === index ? "is-active" : ""}
              onPointerMove={() => setActive(index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(index)}
            >
              <span className={`record-state-dot ${key}`} />
              <span>{label}</span>
              {key === value && <Check size={14} aria-hidden="true" />}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function FulfillmentBadge({ record }: { record: DrawRecord }) {
  if (record.status !== "won") return <span className="muted">—</span>;
  return (
    <span
      className={`record-fulfillment-badge ${record.fulfillment_status || "awaiting_delivery"}`}
    >
      <span className="record-state-dot" aria-hidden="true" />
      {fulfillmentLabel(record)}
    </span>
  );
}
