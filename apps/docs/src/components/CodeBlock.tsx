import React, { useRef, useState } from 'react';

interface CodeBlockProps {
  /** Shell label shown in the block's chrome bar, e.g. "Terminal". */
  title?: string;
  children: React.ReactNode;
}

/**
 * A copyable code block. Copy grabs the rendered text content (so annotated
 * spans like `.faint` comments are included exactly as displayed) — the one
 * exception is lines marked `data-nocopy` (e.g. printed output shown for
 * context), which are filtered out so the copied text is always runnable.
 */
export function CodeBlock({ title, children }: CodeBlockProps): React.ReactElement {
  const preRef = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);

  async function copy(): Promise<void> {
    const pre = preRef.current;
    if (!pre) return;
    const clone = pre.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('[data-nocopy]').forEach((el) => el.remove());
    const text = (clone.textContent ?? '').trim();
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard unavailable (permissions, http) — leave the button as-is;
      // the text is still selectable by hand.
    }
  }

  return (
    <div className="code-frame">
      <div className="code-chrome">
        <span className="code-title">{title ?? 'Terminal'}</span>
        <button type="button" className="code-copy" onClick={() => void copy()}>
          {copied ? 'Copied ✓' : 'Copy'}
        </button>
      </div>
      <pre className="code-block" ref={preRef}>
        {children}
      </pre>
    </div>
  );
}
