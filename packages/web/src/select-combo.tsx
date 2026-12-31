// 统一的自定义下拉选择框（与设置里的模型下拉同一套外观：圆角输入框 + 展开面板 + 选中勾选）。
// 支持受控 value / 非受控 defaultValue（配合隐藏 input name 供表单读取 / 原生 label htmlFor）。
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from "react";

export interface SelectOption { value: string; label: string; disabled?: boolean }
export interface SelectComboProps {
  value?: string;
  defaultValue?: string;
  options: SelectOption[];
  onChange?: (value: string) => void;
  ariaLabel?: string;
  id?: string;
  name?: string;
  className?: string;
  style?: CSSProperties;
  disabled?: boolean;
  placeholder?: string;
  title?: string;
  size?: "sm" | "md";
}

function Chevron() {
  return <svg className="select-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>;
}
function Check() {
  return <svg className="select-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5" /></svg>;
}

export function SelectCombo(props: SelectComboProps) {
  const { value, defaultValue, options, onChange, ariaLabel, id, name, className, style, disabled, placeholder, title, size = "md" } = props;
  const [inner, setInner] = useState<string>(() => defaultValue ?? options[0]?.value ?? "");
  const controlled = value !== undefined;
  const current = controlled ? value! : inner;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const currentIndex = useMemo(() => options.findIndex(o => o.value === current), [options, current]);
  const currentLabel = currentIndex >= 0 ? options[currentIndex]!.label : (placeholder || current);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (!rootRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);
  useEffect(() => { if (open) setActive(i => (i >= 0 && i < options.length ? i : Math.max(0, currentIndex))); }, [open, options.length, currentIndex]);
  function openMenu() {
    if (disabled) return;
    setActive(Math.max(0, currentIndex));
    setOpen(true);
  }
  function choose(v: string) {
    if (!controlled) setInner(v);
    onChange?.(v);
    setOpen(false);
    triggerRef.current?.focus();
  }
  function move(dir: 1 | -1) {
    if (!options.length) return;
    let i = active;
    for (let n = 0; n < options.length; n++) {
      i = (i + dir + options.length) % options.length;
      if (!options[i]?.disabled) { setActive(i); return; }
    }
  }
  function onKeyDown(e: ReactKeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) { openMenu(); return; }
      move(e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (open) {
        const opt = active >= 0 ? options[active] : undefined;
        if (opt && !opt.disabled) choose(opt.value); else setOpen(false);
      } else openMenu();
    } else if (e.key === "Escape") {
      if (open) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  }
  return (
    <div className={"select-combo" + (size === "sm" ? " sm" : "") + (className ? " " + className : "")} style={style} ref={rootRef}>
      {name ? <input type="hidden" name={name} value={current} /> : null}
      <button ref={triggerRef} id={id} type="button" className="input select-trigger" role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={listId}
        aria-activedescendant={open && active >= 0 ? listId + "-" + active : undefined} aria-label={ariaLabel} title={title || currentLabel} disabled={disabled}
        onClick={() => { if (open) setOpen(false); else openMenu(); }} onKeyDown={onKeyDown}>
        <span className="select-value">{currentLabel}</span><Chevron />
      </button>
      {open ? (
        <div className="combo-menu select-menu" role="listbox" id={listId}>
          {options.length ? options.map((o, i) => (
            <button key={o.value} id={listId + "-" + i} type="button" role="option" aria-selected={o.value === current} aria-disabled={o.disabled || undefined} title={o.label}
              className={"combo-opt" + (i === active ? " active" : "") + (o.value === current ? " selected" : "") + (o.disabled ? " disabled" : "")}
              disabled={o.disabled}
              onMouseEnter={() => { if (!o.disabled) setActive(i); }}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { if (!o.disabled) choose(o.value); }}>
              <span className="combo-opt-name">{o.label}</span>
              {o.value === current ? <Check /> : null}
            </button>
          )) : <div className="combo-empty">{placeholder || "—"}</div>}
        </div>
      ) : null}
    </div>
  );
}
