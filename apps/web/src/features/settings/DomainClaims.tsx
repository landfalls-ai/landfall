// DomainClaims — feature 043, task T054.
//
// Claim an email domain, publish a DNS TXT record, verify it.
//
// The screen exists because a verified domain is the trust anchor for two
// things that are unsafe without it: routing a person to an organization's
// provider by their email domain, and auto-linking a provider identity to an
// existing Landfall account. Both are stated in the copy, because an admin who
// does not know what a claim is FOR will not understand why it needs a DNS
// change.
//
// One thing this screen never does: name the organization that already holds a
// domain. A conflict says "already verified by another organization" and stops
// (FR-012) — otherwise anyone could enumerate which companies use Landfall by
// trying to claim their domains.

import React, { useEffect, useState } from 'react';
import {
  claimDomain,
  listDomainClaims,
  revokeDomain,
  verifyDomain,
  type DomainClaimView,
} from '../../api';
// Feature 048 (task 8): no raw API error code ever reaches this screen.
import { humanizeApiError } from '../org/apiErrors';

interface Props {
  slug: string;
}

const STATUS_COPY: Record<DomainClaimView['status'], string> = {
  pending: 'Waiting for the DNS record',
  verified: 'Verified',
  lapsed: 'The DNS record disappeared — routing is paused',
};

export function DomainClaims({ slug }: Props): React.ReactElement {
  const [claims, setClaims] = useState<DomainClaimView[]>([]);
  const [domain, setDomain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function refresh(): Promise<void> {
    try {
      setClaims(await listDomainClaims(slug));
    } catch {
      setClaims([]);
    }
  }

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  async function run(label: string, action: () => Promise<unknown>): Promise<void> {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await action();
      await refresh();
      setNotice(label);
    } catch (err) {
      setError(humanizeApiError(err, 'Something went wrong.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>Email domains</h2>
      <p>
        Proving you own a domain lets people at that domain be routed to your provider when they
        sign in, and lets their existing Landfall account be linked automatically. Until a domain
        is verified, neither happens — your people can still sign in through your organization&apos;s
        own sign-in address.
      </p>

      <label htmlFor="domain-input">Domain</label>
      <input
        id="domain-input"
        placeholder="your-company.com"
        value={domain}
        onChange={(e) => setDomain(e.target.value)}
      />
      {error && <p className="error">{error}</p>}
      {notice && <p className="notice">{notice}</p>}
      {/* #988: was a bare, classless `<button type="button">` — unstyled
          browser default, not a deliberate "quiet" treatment. */}
      <button
        type="button"
        className="button"
        disabled={busy || !domain.trim()}
        onClick={() =>
          void run('Domain claimed — publish the DNS record below, then verify.', async () => {
            await claimDomain(slug, domain.trim());
            setDomain('');
          })
        }
      >
        Claim this domain
      </button>

      <ul className="domain-list">
        {claims.map((claim) => (
          <li key={claim.domain}>
            <p>
              <strong>{claim.domain}</strong> — {STATUS_COPY[claim.status]}
              {claim.verifiedAt ? ` (${new Date(claim.verifiedAt).toLocaleDateString()})` : ''}
            </p>
            {claim.status !== 'verified' && (
              <p className="hint">
                Publish a <code>TXT</code> record at <code>{claim.recordName}</code> with the value{' '}
                <code>{claim.recordValue}</code>. DNS changes can take a few minutes to propagate.
              </p>
            )}
            <button
              type="button"
              className="button-secondary"
              disabled={busy}
              onClick={() => void run(`Checked ${claim.domain}.`, () => verifyDomain(slug, claim.domain))}
            >
              {claim.status === 'verified' ? 'Re-check' : 'Verify now'}
            </button>
            <button
              type="button"
              className="button-secondary danger"
              disabled={busy}
              title="Stops routing and auto-linking for this domain. Nobody is signed out."
              onClick={() =>
                void run(`Removed ${claim.domain}.`, () => revokeDomain(slug, claim.domain))
              }
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
