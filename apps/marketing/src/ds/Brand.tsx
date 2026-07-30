import React from 'react';
import markOnLight from '../assets/sprites/mark-onlight.svg';
import markOnDeepSea from '../assets/sprites/mark-ondeepsea.svg';
import markOnShore from '../assets/sprites/mark-onshore.svg';

export type MarkSurface = 'light' | 'deep-sea' | 'shore';

const MARK_BY_SURFACE: Record<MarkSurface, string> = {
  light: markOnLight,
  'deep-sea': markOnDeepSea,
  shore: markOnShore,
};

/** The Landfall mark — a pixel peak / horizon / reflection, picked per background. */
export function Brand({
  surface = 'light',
  size = 22,
  showWordmark = true,
}: {
  surface?: MarkSurface;
  size?: number;
  showWordmark?: boolean;
}): React.ReactElement {
  return (
    <span className="lf-brand" style={{ fontSize: size }}>
      <img src={MARK_BY_SURFACE[surface]} alt="" width={size} height={size} />
      {showWordmark && <span className="lf-wordmark">Landfall</span>}
    </span>
  );
}
