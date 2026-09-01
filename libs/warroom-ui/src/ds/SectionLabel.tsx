import React from 'react';

/**
 * Uppercase eyebrow label ("CANVAS", "INCIDENT KPIS", …).
 *
 * `className` is additive, for the one opt-in modifier that exists today
 * (`ds-label--eyebrow`, the docs site's `▸` marker on brand-character pages).
 * Callers never replace `ds-label`.
 */
export function SectionLabel({
  children,
  style,
  className,
}: {
  children: React.ReactNode;
  style?: React.CSSProperties;
  className?: string;
}): React.ReactElement {
  return (
    <span className={className ? `ds-label ${className}` : 'ds-label'} style={style}>
      {children}
    </span>
  );
}
