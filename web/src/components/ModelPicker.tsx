import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search, Cpu, X } from "lucide-react";
import type { DesignProvider } from "../api";
import { ProviderLogo } from "./ProviderLogo";
import "./model-picker.css";

type Props = {
  label?: string;
  field?: boolean;
  providers: DesignProvider[];
  provider: string;
  model: string;
  disabled: boolean;
  onSelect: (provider: string, model: string) => void;
};

export function ModelPicker({
  label = "选择供应商和模型",
  field = false,
  providers,
  provider,
  model,
  disabled,
  onSelect,
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [position, setPosition] = useState({
    left: 0,
    bottom: 0,
    width: 350,
    maxHeight: 400,
  });
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const selected = providers.find((item) => item.id === provider);
  const available = providers.filter((item) => item.available);
  const groups = available
    .map((item) => ({
      ...item,
      matches: (item.models || [item.model]).filter((name) =>
        `${item.name} ${name}`
          .toLowerCase()
          .includes(query.toLowerCase().trim()),
      ),
    }))
    .filter((item) => item.matches.length);

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!open) return;
    search.current?.focus({ preventScroll: true });
    function outside(event: PointerEvent) {
      if (
        !menu.current?.contains(event.target as Node) &&
        !trigger.current?.contains(event.target as Node)
      )
        setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    }
    function resize() {
      setOpen(false);
    }
    function scroll(event: Event) {
      if (menu.current?.contains(event.target as Node)) return;
      const rect = trigger.current?.getBoundingClientRect();
      if (!rect) return;
      if (rect.bottom < 0 || rect.top > window.innerHeight) {
        setOpen(false);
        return;
      }
      setPosition((previous) => ({
        ...previous,
        left: Math.max(
          12,
          Math.min(rect.left, window.innerWidth - previous.width - 12),
        ),
        bottom: window.innerHeight - rect.top + 8,
        maxHeight: Math.max(140, Math.min(420, rect.top - 20)),
      }));
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", resize);
    document.addEventListener("scroll", scroll, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", resize);
      document.removeEventListener("scroll", scroll, true);
    };
  }, [open]);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  return (
    <>
      <button
        ref={trigger}
        className={`model-picker-trigger${field ? " model-picker-field" : ""}`}
        type="button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          if (open) {
            close();
            return;
          }
          const rect = trigger.current!.getBoundingClientRect();
          const width = Math.min(370, window.innerWidth - 24);
          setPosition({
            left: Math.max(
              12,
              Math.min(rect.left, window.innerWidth - width - 12),
            ),
            bottom: window.innerHeight - rect.top + 8,
            width,
            maxHeight: Math.min(420, rect.top - 20),
          });
          setQuery("");
          setOpen(true);
        }}
      >
        {selected ? (
          <ProviderLogo id={selected.id} size={18} />
        ) : (
          <Cpu size={17} />
        )}
        <span className="model-picker-name">{model || "选择模型"}</span>
        {selected && !field && (
          <span className="model-picker-supplier">{selected.name}</span>
        )}
        <ChevronDown size={13} />
      </button>
      {open &&
        createPortal(
          <div
            ref={menu}
            className="model-picker-menu"
            role="dialog"
            aria-label="模型选择"
            onKeyDown={(event) => {
              if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
              const options = Array.from(
                menu.current?.querySelectorAll<HTMLButtonElement>(
                  ".model-picker-option",
                ) || [],
              );
              if (!options.length) return;
              event.preventDefault();
              const index = options.indexOf(
                document.activeElement as HTMLButtonElement,
              );
              options[
                (index +
                  (event.key === "ArrowDown" ? 1 : -1) +
                  options.length) %
                  options.length
              ].focus();
            }}
            style={position}
          >
            <div className="model-picker-heading">
              <div>
                <strong>{field ? "选择默认模型" : "选择模型"}</strong>
                <span>
                  {field ? "选择新对话优先使用的模型" : "按供应商查看可用模型"}
                </span>
              </div>
              <button type="button" aria-label="关闭模型选择" onClick={close}>
                <X size={16} />
              </button>
            </div>
            <label className="model-picker-search">
              <Search size={16} />
              <input
                ref={search}
                aria-label="搜索模型"
                placeholder="搜索供应商或模型…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <div className="model-picker-options">
              {groups.length ? (
                groups.map((group) => (
                  <section key={group.id} aria-label={group.name}>
                    <div className="model-picker-group">
                      <ProviderLogo id={group.id} size={22} />
                      <strong>{group.name}</strong>
                      <span>{group.matches.length} 个模型</span>
                    </div>
                    {group.matches.map((name) => (
                      <button
                        type="button"
                        className="model-picker-option"
                        key={name}
                        aria-pressed={provider === group.id && model === name}
                        aria-label={`${group.name} ${name}`}
                        onClick={() => {
                          onSelect(group.id, name);
                          close();
                        }}
                      >
                        <Cpu size={15} />
                        <span>
                          {name}
                          {name === group.model && <small>默认</small>}
                        </span>
                        {provider === group.id && model === name && (
                          <Check size={16} />
                        )}
                      </button>
                    ))}
                  </section>
                ))
              ) : (
                <div className="model-picker-empty">
                  {available.length
                    ? "没有找到匹配的模型"
                    : "暂无可用模型，请先在设置中配置供应商。"}
                </div>
              )}
            </div>
            <div className="model-picker-footnote">
              {field
                ? "模型列表来自当前供应商配置"
                : "只显示已启用且已配置密钥的供应商"}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
