// MemberProviderDetail: the read-only detail a member (not an administrator)
// gets for a source in the Integrations catalog. Connecting, testing and saving
// are administrator routes, so there is no form: the card says whether the
// organization has a connection and whom to ask. The "Use in investigations"
// row above it (ProviderDetailHost) shows the source's state with the switch
// locked. Vendor Status Watch is not here: its inbox and Declare incident are
// member-level, so it keeps its own detail (VendorStatusDetail).
import React from 'react';
import { LinkButton, StatusDot, warRoomHost } from '@landfall/warroom-ui';
import type { Provider } from '../../api';
import { ProviderLogo } from './ProviderLogo';

/** Visible, because a locked switch with only a tooltip is no explanation on touch. */
export const MEMBER_DETAIL_NOTE = 'Administrators connect this source and choose whether investigations use it.';

export function MemberProviderDetail({ provider }: { provider: Provider }): React.ReactElement {
  const connected = Boolean(provider.configured);
  return (
    <aside className="integ-detail" data-testid="member-provider-detail" key={provider.id}>
      <div className="integ-detail-head">
        <ProviderLogo id={provider.id} name={provider.name} large />
        <div className="integ-detail-titles">
          <div className="integ-detail-name">{provider.name}</div>
          <div className="integ-detail-sub">Telemetry</div>
        </div>
        <span className={`integ-status integ-status--head${connected ? ' integ-status--on' : ''}`}>
          <StatusDot tone={connected ? 'success' : 'neutral'} />
          {connected ? 'Connected' : 'Not connected'}
        </span>
      </div>
      <p className="integ-hint">{MEMBER_DETAIL_NOTE}</p>
      {provider.docsPath && (
        <LinkButton href={`${docsBase()}/${provider.docsPath}`} target="_blank" rel="noopener" variant="ghost" small>
          Setup docs ↗
        </LinkButton>
      )}
    </aside>
  );
}

/** The docs site's origin, from the host (P3a). */
function docsBase(): string {
  return (warRoomHost().docsBase ?? 'https://docs.landfalls.ai').replace(/\/+$/, '');
}
