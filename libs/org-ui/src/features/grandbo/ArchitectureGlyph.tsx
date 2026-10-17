// The small shapes that tell the four resource types apart, shared by the
// architecture picture and its details card (so neither imports the other).
import React from 'react';
import type { PictureNodeType } from '../../api';

/** Centred on (x, y), about 12 units across. */
export function TypeGlyph({ type, x, y }: { type: PictureNodeType; x: number; y: number }): React.ReactElement {
  switch (type) {
    case 'service':
      return <circle className="sb-arch-glyph" cx={x} cy={y} r={5} />;
    case 'data_store':
      return <path className="sb-arch-glyph" d={`M${x - 5} ${y - 3.5} a5 2 0 0 0 10 0 a5 2 0 0 0 -10 0 v7 a5 2 0 0 0 10 0 v-7`} />;
    case 'external_dependency':
      return <path className="sb-arch-glyph" d={`M${x} ${y - 6} L${x + 6} ${y} L${x} ${y + 6} L${x - 6} ${y} Z`} />;
    default:
      return <rect className="sb-arch-glyph" x={x - 5} y={y - 5} width={10} height={10} rx={1.5} />;
  }
}

/** A glyph on its own, for chips, the legend and the details card. */
export function LegendGlyph({ type, size = 14 }: { type: PictureNodeType; size?: number }): React.ReactElement {
  return (
    <svg className={`sb-arch-legend-glyph sb-arch-tone--${type}`} width={size} height={size} viewBox="-7 -7 14 14" aria-hidden="true">
      <TypeGlyph type={type} x={0} y={0} />
    </svg>
  );
}
