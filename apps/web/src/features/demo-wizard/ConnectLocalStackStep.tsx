// ConnectLocalStackStep — US3 step 1: copy-pasteable AWS CLI setup pointed at
// the hosted LocalStack sandbox (FR-010, no placeholders — the real endpoint is
// interpolated), with a client-side reachability poll (research.md Decision 3:
// an honest "the shared sandbox is up" signal, never a per-user connection
// proof — LocalStack has no per-user session model to observe).
import React from 'react';
import { SANDBOX_BASE } from '../../api/client';

const POLL_MS = 4000;

export function ConnectLocalStackStep({
  confirmed,
  onReachable,
}: {
  confirmed: boolean;
  onReachable: () => void;
}): React.ReactElement {
  const [checking, setChecking] = React.useState(!confirmed);

  React.useEffect(() => {
    if (confirmed) return undefined;
    let cancelled = false;

    const check = async (): Promise<void> => {
      try {
        const res = await fetch(`${SANDBOX_BASE}/_localstack/health`);
        if (!cancelled && res.ok) onReachable();
      } catch {
        /* not reachable yet — keep polling */
      } finally {
        if (!cancelled) setChecking(false);
      }
    };

    void check();
    const id = window.setInterval(() => void check(), POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [confirmed, onReachable]);

  const commands = [
    'aws configure set aws_access_key_id test --profile landfall-demo',
    'aws configure set aws_secret_access_key test --profile landfall-demo',
    'aws configure set region us-east-1 --profile landfall-demo',
    `export AWS_PROFILE=landfall-demo AWS_ENDPOINT_URL=${SANDBOX_BASE}`,
    `aws sts get-caller-identity --endpoint-url ${SANDBOX_BASE}`,
  ].join('\n');

  return (
    <div className="demo-step">
      <h3 className="demo-step-title">1. Connect your AWS CLI</h3>
      <p className="demo-step-copy">
        Paste this into your own terminal — it points your <code>aws</code> CLI at the real,
        hosted sandbox this demo just seeded with a broken deploy.
      </p>
      <pre className="demo-commands" onClick={(e) => window.getSelection()?.selectAllChildren(e.currentTarget)}>
        {commands}
      </pre>
      <div className={`demo-status${confirmed ? ' demo-status--ok' : ''}`}>
        {confirmed ? '✓ Sandbox reachable' : checking ? 'Checking sandbox…' : 'Waiting for the sandbox to come up…'}
      </div>
    </div>
  );
}
