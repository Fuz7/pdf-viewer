import { useEffect, useRef } from "react";

interface Props {
  id: string;
  label: string;
  value: number;
  /** Shown after the number, such as "%". Typing it is optional. */
  suffix?: string;
  onCommit: (value: number) => void;
}

/**
 * A text box that only takes digits, like the ones in Chrome's PDF viewer.
 * Enter or clicking away applies the number; Escape or an empty box restores it.
 */
export function NumberBox({ id, label, value, suffix = "", onCommit }: Props) {
  const ref = useRef<HTMLInputElement>(null);
  const shown = `${value}${suffix}`;

  useEffect(() => { ref.current!.value = shown; }, [shown]);

  function commit() {
    const input = ref.current!;
    const typed = input.value;
    input.value = shown; // if the number is accepted, `shown` changes and updates this
    // Skip unchanged values, so just focusing the zoom box doesn't end a fit mode.
    if (typed === shown) return;
    const number = parseInt(typed, 10);
    if (!Number.isNaN(number)) onCommit(number);
  }

  return (
    <input
      id={id}
      ref={ref}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      title={label}
      aria-label={label}
      defaultValue={shown}
      onFocus={(e) => e.target.select()}
      onInput={(e) => {
        const input = e.currentTarget;
        const digits = input.value.replace(/\D/g, "");
        const filtered = suffix && input.value.endsWith(suffix) ? digits + suffix : digits;
        if (filtered !== input.value) input.value = filtered;
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          commit();
          e.currentTarget.select();
        } else if (e.key === "Escape") {
          e.currentTarget.value = shown;
          e.currentTarget.blur();
        }
      }}
    />
  );
}
