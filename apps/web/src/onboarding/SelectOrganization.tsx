// SelectOrganization (feature 037) — "join an existing organization": shown
// after register/login when the caller already belongs to one or more orgs,
// so returning users (and anyone who was invited before or after their own
// sign-up) land somewhere useful instead of only ever being offered "create
// a new organization".
//
// specs/20261018-ui-overhaul T078: no subtitle under the title (it restated
// it). Each row is the organization's name with the person's role as a small
// tag; the address ("acme") is in a tooltip, not printed under every name.
import React from 'react';
import { Tooltip } from '@landfall/warroom-ui';
import type { MyOrganization } from '../api';

interface SelectOrganizationProps {
  organizations: MyOrganization[];
  onSelect: (slug: string) => void;
  onCreateNew: () => void;
}

export function SelectOrganization({
  organizations,
  onSelect,
  onCreateNew,
}: SelectOrganizationProps): React.ReactElement {
  return (
    <div className="card">
      <h1>Choose an organization</h1>
      <ul className="org-select-list">
        {organizations.map((org) => (
          <li key={org.slug}>
            <Tooltip content={`Address: ${org.slug}`} side="right">
              <button
                type="button"
                className="org-select-item"
                onClick={() => onSelect(org.slug)}
              >
                <span className="org-select-name">{org.name}</span>
                {org.role ? <span className="org-select-role">{org.role}</span> : null}
              </button>
            </Tooltip>
          </li>
        ))}
      </ul>
      <button type="button" className="link" onClick={onCreateNew}>
        + New organization
      </button>
    </div>
  );
}
