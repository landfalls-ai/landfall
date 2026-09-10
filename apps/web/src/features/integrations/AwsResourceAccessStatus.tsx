// AwsResourceAccessStatus.tsx — 604-aws-iam-onboarding (T034, Story 5): an
// on-demand, additive diagnostic reporting whether an already-authenticated
// role-mode AWS connection can actually reach CloudWatch metrics and logs.
//
// Rendered ALONGSIDE the connection's existing health/status display
// (AwsRoleWizard's "connected" view), never gating it (FR-025/FR-026): this
// is purely informational. It never runs automatically — only on the
// administrator's explicit click (FR-022/FR-024) — and its own failure or
// never-run state must never make the connection above it look unusable.
import React, { useState } from 'react';
import { Button } from '@landfall/warroom-ui';
import { checkAwsResourceAccess, isAwsResourceAccessUnauthenticated, type AwsResourceAccessResult } from '../../api/aws';

function CapabilityRow({
  label,
  cap,
}: {
  label: string;
  cap: { reachable: boolean; error?: string };
}): React.ReactElement {
  return (
    <div style={{ marginBottom: 6 }}>
      <span className={`integ-health ${cap.reachable ? 'integ-health--ok' : 'integ-health--bad'}`}>
        {cap.reachable ? `✓ ${label} reachable` : `✗ ${label} blocked`}
      </span>
      {!cap.reachable && cap.error && (
        <div className="muted small" style={{ marginTop: 2, wordBreak: 'break-word' }}>
          {cap.error}
        </div>
      )}
    </div>
  );
}

export function AwsResourceAccessStatus({
  slug,
  connectionId,
}: {
  slug: string;
  connectionId: string;
}): React.ReactElement {
  const [result, setResult] = useState<AwsResourceAccessResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const run = async (): Promise<void> => {
    setChecking(true);
    setError(null);
    try {
      const r = await checkAwsResourceAccess(slug, connectionId);
      setResult(r);
    } catch (e) {
      setResult(null);
      setError(
        isAwsResourceAccessUnauthenticated(e)
          ? 'This connection does not currently authenticate, so resource access could not be checked.'
          : (e as Error).message,
      );
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="integ-section" data-testid="aws-resource-access-status">
      <div className="integ-section-head">
        <span className="ds-label">Resource access</span>
        <Button variant="outline" small onClick={() => void run()} disabled={checking}>
          {checking ? 'Checking…' : 'Test resource access'}
        </Button>
      </div>
      <p className="muted small" style={{ margin: '6px 0' }}>
        Separate from the authentication status above — whether this role&apos;s policy actually reaches
        CloudWatch metrics and logs, checked live on demand.
      </p>
      {error && (
        <p className="integ-health integ-health--bad" style={{ marginTop: 6 }}>
          {error}
        </p>
      )}
      {result && (
        <div style={{ marginTop: 8 }}>
          <CapabilityRow label="CloudWatch metrics" cap={result.metrics} />
          <CapabilityRow label="CloudWatch logs" cap={result.logs} />
          <p className="muted small" style={{ marginTop: 4 }}>Checked {new Date(result.checkedAt).toLocaleString()}.</p>
        </div>
      )}
    </div>
  );
}
