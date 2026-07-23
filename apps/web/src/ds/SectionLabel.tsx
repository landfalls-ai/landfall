import React from 'react';

/** Uppercase eyebrow label ("CANVAS", "INCIDENT KPIS", …). */
export function SectionLabel({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: React.CSSProperties;
}): React.ReactElement {
  return (
    <span className="ds-label" style={style}>
      {children}
    </span>
  );
}
