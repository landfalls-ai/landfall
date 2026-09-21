// EntityChip — feature 20260921-112107 (resource identity). The one way an
// entity is shown anywhere in the product: a kind badge + the id, optionally a
// link to the organisation's resource page. Lives in warroom-ui's design
// system because org-ui depends on warroom-ui, never the reverse.
import React from 'react';
import { warRoomHost } from '../host';

export interface EntityLike {
  kind: string;
  id: string;
  label?: string;
}

const KIND_LABEL: Record<string, string> = {
  cloudfront_distribution: 'distribution',
  alb_target_group: 'target group',
  load_balancer: 'load balancer',
  log_group: 'log group',
  metric_namespace: 'namespace',
  external_dependency: 'external dependency',
};

/** "distribution", "target group", or the kind with its underscores as spaces. */
export function entityKindLabel(kind: string): string {
  return KIND_LABEL[kind] ?? kind.replace(/_/g, ' ');
}

/** The canonical key (mirrors `@landfall/contracts` `entityKey`, which this lib cannot import). */
export function entityKeyOf(e: { kind: string; id: string }): string {
  return `${e.kind.toLowerCase()}:${e.id.trim()}`;
}

interface EntityChipProps {
  entity: EntityLike;
  /** The organisation slug: with it, the chip links to the resource page when the host has that route. */
  slug?: string;
  /** Explicit href wins over the host route. */
  href?: string;
  onHoverChange?: (key: string | null) => void;
  className?: string;
  /** Inside another link (an incident row): navigate on activation instead of nesting an anchor. */
  onActivate?: () => void;
}

export function EntityChip({ entity, slug, href, onHoverChange, className, onActivate }: EntityChipProps): React.ReactElement {
  const key = entityKeyOf(entity);
  const host = warRoomHost();
  const to = onActivate ? undefined : href ?? (slug ? host.href.resources?.(slug, key) : undefined);
  const cls = `ds-entity${className ? ` ${className}` : ''}`;
  const body = (
    <>
      <span className="ds-entity-kind">{entityKindLabel(entity.kind)}</span>
      <span className="ds-entity-id" title={entity.label ? `${entity.label} (${entity.id})` : entity.id}>
        {entity.label ?? entity.id}
      </span>
    </>
  );
  const hover = onHoverChange ? { onMouseEnter: () => onHoverChange(key), onMouseLeave: () => onHoverChange(null), onFocus: () => onHoverChange(key), onBlur: () => onHoverChange(null) } : {};
  if (to) {
    return (
      <a className={cls} href={to} data-entity-key={key} onClick={(e) => host.handleLinkClick?.(e, to)} {...hover}>
        {body}
      </a>
    );
  }
  if (onActivate) {
    return (
      <span
        className={`${cls} ds-entity--link`}
        data-entity-key={key}
        role="link"
        tabIndex={0}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onActivate();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            onActivate();
          }
        }}
        {...hover}
      >
        {body}
      </span>
    );
  }
  return (
    <span className={cls} data-entity-key={key} tabIndex={onHoverChange ? 0 : undefined} {...hover}>
      {body}
    </span>
  );
}
