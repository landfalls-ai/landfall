// SettingsLayout — a grouped section nav beside the section's content
// (specs/20261018-ui-overhaul, T029, research R9). Nine flat tabs overflowed at
// 1024px; the nav groups them (People and access, Incidents, Agents, Records)
// in a 176px column and the section takes the rest. When the layout's own width
// falls under 960px (the shell rail, the war-room side panel or a phone can all
// cause that, so it is measured on this element and not on the viewport) the
// nav becomes one menu button naming the active section.
//
// An item with an `href` renders a link (client-side navigation through the
// host); one without renders a button. Either way `onSelect` is told. String
// rendering and a not-yet-measured element get the wide layout.
import React from 'react';
import { Menu, useElementWidth, type MenuItemSpec } from '@landfall/warroom-ui';
import { handleLinkClick, orgHost } from '../../host';
import './layout.css';

export interface SettingsNavItem {
  id: string;
  label: string;
  href?: string;
}

export interface SettingsNavGroup {
  label: string;
  items: SettingsNavItem[];
}

interface SettingsLayoutProps {
  groups: SettingsNavGroup[];
  /** The id of the section being shown. */
  active: string;
  onSelect?: (id: string) => void;
  children: React.ReactNode;
}

/** Content width under which the nav collapses into a menu button. */
export const SETTINGS_NAV_COLLAPSE_PX = 960;

/** Width assumed before the element has been measured (and in string rendering). */
const WIDE_FALLBACK_PX = 1280;

function isExternal(href: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(href);
}

/** The nav as one flat menu: groups separated by a rule, first item of each group after the first. */
export function settingsMenuItems(
  groups: SettingsNavGroup[],
  onChoose: (item: SettingsNavItem) => void,
): MenuItemSpec[] {
  const out: MenuItemSpec[] = [];
  groups.forEach((group) => {
    group.items.forEach((item, i) => {
      out.push({
        id: item.id,
        label: item.label,
        onSelect: () => onChoose(item),
        separatorBefore: i === 0 && out.length > 0,
      });
    });
  });
  return out;
}

export function SettingsLayout({ groups, active, onSelect, children }: SettingsLayoutProps): React.ReactElement {
  const [rootRef, width] = useElementWidth<HTMLDivElement>(WIDE_FALLBACK_PX);
  // 0 means "not laid out" (a hidden ancestor), which is not a narrow screen.
  const narrow = width > 0 && width < SETTINGS_NAV_COLLAPSE_PX;
  const idBase = React.useId().replace(/:/g, '');
  const activeItem = groups.flatMap((g) => g.items).find((i) => i.id === active);

  const choose = (item: SettingsNavItem): void => {
    if (item.href) {
      if (isExternal(item.href)) orgHost().openExternal(item.href);
      else orgHost().navigate(item.href);
    }
    onSelect?.(item.id);
  };

  return (
    <div ref={rootRef} className={narrow ? 'sl-root sl-root--narrow' : 'sl-root'}>
      {narrow ? (
        <div className="sl-menu">
          <Menu
            label="Settings sections"
            triggerLabel={`${activeItem?.label ?? 'Sections'}, change section`}
            triggerClassName="ds-btn ds-btn--outline sl-menu-trigger"
            items={settingsMenuItems(groups, choose)}
          >
            <span className="sl-menu-label">{activeItem?.label ?? 'Sections'}</span>
            <span aria-hidden="true"> ▾</span>
          </Menu>
        </div>
      ) : (
        <nav className="sl-nav" aria-label="Settings sections">
          {groups.map((group, gi) => {
            const labelId = `${idBase}-g${gi}`;
            return (
              <div className="sl-group" key={group.label}>
                <p className="sl-group-label" id={labelId}>
                  {group.label}
                </p>
                <ul className="sl-list" aria-labelledby={labelId}>
                  {group.items.map((item) => {
                    const isActive = item.id === active;
                    const cls = isActive ? 'sl-item sl-item--active' : 'sl-item';
                    return (
                      <li key={item.id}>
                        {item.href ? (
                          <a
                            className={cls}
                            href={item.href}
                            aria-current={isActive ? 'page' : undefined}
                            onClick={(e) => {
                              handleLinkClick(e, item.href);
                              onSelect?.(item.id);
                            }}
                          >
                            {item.label}
                          </a>
                        ) : (
                          <button
                            type="button"
                            className={cls}
                            aria-current={isActive ? 'page' : undefined}
                            onClick={() => onSelect?.(item.id)}
                          >
                            {item.label}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </nav>
      )}
      <div className="sl-content">{children}</div>
    </div>
  );
}
