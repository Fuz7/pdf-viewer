import { Pipette } from "lucide-react";
import { useEffect, useRef } from "react";

// Chrome's screen color picker, which TypeScript doesn't know about yet.
declare global {
  interface Window {
    EyeDropper?: new () => { open(): Promise<{ sRGBHex: string }> };
  }
}

interface Props {
  colors: string[];
  /** Colors already drawn or typed with in this PDF. */
  usedColors: string[];
  value: string;
  onChange: (color: string) => void;
}

export function ColorPicker({ colors, usedColors, value, onChange }: Props) {
  const wheel = useRef<HTMLInputElement>(null);

  // React's onChange fires for every color passed while dragging in the picker.
  // The native event fires once, when the picker closes.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => {
    const input = wheel.current!;
    const onPicked = () => onChangeRef.current(input.value);
    input.addEventListener("change", onPicked);
    return () => input.removeEventListener("change", onPicked);
  }, []);
  useEffect(() => { wheel.current!.value = value; }, [value]);

  async function pickFromScreen() {
    try {
      onChange((await new window.EyeDropper!().open()).sRGBHex.toLowerCase());
    } catch { /* cancelled with Escape */ }
  }

  const swatch = (color: string) => (
    <button key={color} className="color" title={color} aria-label={`Color ${color}`} aria-pressed={value === color} onClick={() => onChange(color)}>
      <span style={{ background: color }} />
    </button>
  );

  return (
    <>
      <h3>Colors in this PDF</h3>
      <div className="options" role="group" aria-label="Colors in this PDF">
        <label className="wheel has-tip">
          <input ref={wheel} type="color" aria-label="Choose any color" defaultValue={value} />
          <span className="tip">Choose any color</span>
        </label>
        {window.EyeDropper && (
          <button className="has-tip" aria-label="Pick a color from the page" onClick={pickFromScreen}>
            <Pipette size={18} />
            <span className="tip">Pick a color from the page</span>
          </button>
        )}
        {usedColors.map(swatch)}
      </div>
      <h3>Color</h3>
      <div className="options">{colors.map(swatch)}</div>
    </>
  );
}
