import { Eraser, Highlighter, PenLine, X } from "lucide-react";
import type { Annotator, AnnotatorState, StyledTool } from "./annotator";
import { ColorPicker } from "./ColorPicker";

const DRAW_TOOLS = [
  { id: "pen", label: "Pen", Icon: PenLine },
  { id: "highlighter", label: "Highlighter", Icon: Highlighter },
  { id: "eraser", label: "Eraser", Icon: Eraser },
] as const;

const TEXT_SIZES = [6, 8, 10, 12, 14, 18, 24, 36, 48, 72];
const STROKE_SIZES = { pen: [1, 2, 3, 6, 8], highlighter: [4, 8, 12, 16, 24] };

const ALL_COLORS = [
  "#000000", "#5f6368", "#9aa0a6", "#dadce0", "#ffffff",
  "#f28b82", "#fdd663", "#81c995", "#8ab4f8", "#eec9ae",
  "#ea4335", "#fbbc04", "#34a853", "#4285f4", "#e2a185",
  "#c5221f", "#f29900", "#188038", "#1967d2", "#885945",
];
const COLORS: Record<StyledTool, string[]> = {
  text: ALL_COLORS,
  pen: ALL_COLORS,
  highlighter: ALL_COLORS.slice(5, 15),
};

/** The right sidebar: options for the text or drawing tool in use. */
export function ToolsPanel({ annotator, state }: { annotator: Annotator; state: AnnotatorState }) {
  const { tool, styles, history } = state;
  if (!tool) return null;

  return (
    <aside id="tools" aria-label={tool === "text" ? "Text options" : "Draw options"}>
      <div className="panel">
        <div className="heading">
          <h2>{tool === "text" ? "Text" : "Draw"}</h2>
          <button className="icon" title="Close" aria-label="Close" onClick={() => annotator.setTool(null)}><X size={16} /></button>
        </div>

        {tool === "text" ? (
          <p className="hint">Click on the page and type. Click a text box to move or delete it.</p>
        ) : (
          <div className="tools">
            {DRAW_TOOLS.map(({ id, label, Icon }) => (
              <button key={id} title={label} aria-label={label} aria-pressed={tool === id} onClick={() => annotator.setTool(id)}>
                <Icon size={18} />
              </button>
            ))}
          </div>
        )}
        {tool === "eraser" && <p className="hint">Drag over strokes to mark them red. They're erased when you let go.</p>}

        {tool !== "eraser" && (
          <>
            <h3>Size</h3>
            {tool === "text" ? (
              <select aria-label="Text size" value={styles.text.size} onChange={(e) => annotator.setStyle("text", { size: Number(e.target.value) })}>
                {[...new Set([...TEXT_SIZES, styles.text.size])].sort((a, b) => a - b).map((size) => <option key={size}>{size}</option>)}
              </select>
            ) : (
              <div className="options">
                {STROKE_SIZES[tool].map((size, i) => (
                  <button key={size} title={`${size}`} aria-label={`Size ${size}`} aria-pressed={styles[tool].size === size} onClick={() => annotator.setStyle(tool, { size })}>
                    <svg width="18" height="18" viewBox="0 0 18 18"><line x1="4" y1="14" x2="14" y2="4" stroke="currentColor" strokeLinecap="round" strokeWidth={i + 1} /></svg>
                  </button>
                ))}
              </div>
            )}
            <ColorPicker
              key={tool}
              colors={COLORS[tool]}
              usedColors={[...new Set(history.map((item) => item.color))]}
              value={styles[tool].color.toLowerCase()}
              onChange={(color) => annotator.setStyle(tool, { color })}
            />
          </>
        )}
      </div>
    </aside>
  );
}
