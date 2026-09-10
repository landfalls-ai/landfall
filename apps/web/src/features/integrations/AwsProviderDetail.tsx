// AwsProviderDetail.tsx — 604-aws-iam-onboarding (T027): the small wrapper
// that OWNS auth-mode selection for AWS, so `ProviderDetail.tsx` itself never
// has to become authMode-aware (FR-020 keeps it byte-for-byte unchanged —
// every provider's keys-mode path, including AWS's own, keeps rendering
// through that exact component).
//
// `ProviderDetail` renders every `configSchema` field unconditionally with no
// show/hide logic (confirmed: no derived state anywhere in that file reads
// `values.authMode`), so it structurally cannot express "IAM role" as a real,
// guided step sequence on its own — a bespoke wrapper is the only way to get
// there without touching the shared, every-provider component (research.md
// R8).
//
// Three states:
//   - unconfigured: a small local keys/role mode picker (two buttons) — never
//     added to ProviderDetail's own props/state, keeping it generic.
//   - configured, `nonSecrets.authMode !== 'role'` (absent, or 'keys'): the
//     unmodified <ProviderDetail>, exactly like every other provider today.
//   - configured, `authMode === 'role'`: <AwsRoleWizard mode="connected">
//     (status + the Story 5 diagnostic), never the setup steps again.
import React, { useState } from 'react';
import { Button, SectionLabel } from '@landfall/warroom-ui';
import type { Health, Provider } from '../../api';
import { ProviderDetail, capabilityLabel } from './ProviderDetail';
import { AwsRoleWizard } from './AwsRoleWizard';
import { ProviderLogo } from './ProviderLogo';

type AuthModeChoice = 'keys' | 'role';

interface AwsProviderDetailProps {
  slug: string;
  provider: Provider;
  onTest: (config: Record<string, string>) => Promise<Health>;
  onSave: (config: Record<string, string>) => Promise<void>;
  saving: boolean;
}

export function AwsProviderDetail({ slug, provider, onTest, onSave, saving }: AwsProviderDetailProps): React.ReactElement {
  const [pickedMode, setPickedMode] = useState<AuthModeChoice | null>(null);
  const authMode = provider.nonSecrets?.authMode;

  if (provider.configured) {
    if (authMode === 'role') {
      return <AwsRoleWizard slug={slug} provider={provider} mode="connected" />;
    }
    return <ProviderDetail provider={provider} onTest={onTest} onSave={onSave} saving={saving} />;
  }

  if (pickedMode === 'keys') {
    return <ProviderDetail provider={provider} onTest={onTest} onSave={onSave} saving={saving} />;
  }
  if (pickedMode === 'role') {
    return <AwsRoleWizard slug={slug} provider={provider} mode="setup" onCancelSetup={() => setPickedMode(null)} />;
  }

  return (
    <aside className="integ-detail" key={provider.id} data-testid="aws-mode-picker">
      <div className="integ-detail-head">
        <ProviderLogo id={provider.id} name={provider.name} large />
        <div>
          <div className="integ-detail-name">{provider.name}</div>
          <div className="integ-detail-sub">{provider.capabilities.map(capabilityLabel).join(' · ')}</div>
        </div>
      </div>

      <div className="integ-section">
        <SectionLabel>How do you want to authenticate?</SectionLabel>
        <p style={{ margin: '8px 0 14px', color: 'var(--ds-text-secondary, #666)' }}>
          Static access keys are the fastest way in. An IAM role never leaves a long-lived key in Landfall&apos;s
          hands — short-lived credentials only — and is the form most enterprise customers require; Landfall
          walks you through generating a least-privilege policy for it.
        </p>
        <div className="integ-actions" style={{ marginTop: 0 }}>
          <Button variant="outline" onClick={() => setPickedMode('keys')}>
            Static access keys
          </Button>
          <Button variant="primary" onClick={() => setPickedMode('role')}>
            IAM role (recommended)
          </Button>
        </div>
      </div>
    </aside>
  );
}
