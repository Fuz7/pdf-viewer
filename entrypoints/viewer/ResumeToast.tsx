import { useEffect, useState } from "react";

const VISIBLE_MS = 6000;

export function ResumeToast({ page, pages, onRestart }: { page: number; pages: number; onRestart: () => void }) {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => setVisible(false), VISIBLE_MS);
    return () => clearTimeout(timer);
  }, []);

  if (!visible) return null;
  return (
    <div id="toast" role="status">
      <span>Resumed on page {page} of {pages}</span>
      <button onClick={() => { onRestart(); setVisible(false); }}>Start from page 1</button>
    </div>
  );
}
