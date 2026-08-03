// SelectOrganization (feature 037) — "join an existing organization": shown
// after register/login when the caller already belongs to one or more orgs,
// so returning users (and anyone who was invited before or after their own
// sign-up) land somewhere useful instead of only ever being offered "create
// a new organization".
import React from 'react';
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
      <p className="muted">Pick an organization to continue, or create a new one.</p>
      <ul className="org-select-list">
        {organizations.map((org) => (
          <li key={org.slug}>
            <button
              type="button"
              className="org-select-item"
              onClick={() => onSelect(org.slug)}
            >
              <span className="org-select-name">{org.name}</span>
              <span className="org-select-meta">
                {org.slug}
                {org.role ? ` · ${org.role}` : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="link" onClick={onCreateNew}>
        + Create a new organization
      </button>
    </div>
  );
}
