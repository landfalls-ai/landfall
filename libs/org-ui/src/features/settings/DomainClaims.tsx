// DomainClaims: feature 043, task T054; reworked by specs/20261018-ui-overhaul (T062).
//
// Claim an email domain, publish a DNS TXT record, verify it.
//
// The block exists because a verified domain is the trust anchor for two things
// that are unsafe without it: routing a person to an organization's provider by
// their email domain, and auto-linking a provider identity to an existing
// Landfall account. The paragraph that said so is the InfoTip on the title now,
// and the block is closed until a domain has been claimed.
//
// One thing this screen never does: name the organization that already holds a
// domain. A conflict says "already verified by another organization" and stops
// (FR-012), otherwise anyone could enumerate which companies use Landfall by
// trying to claim their domains.
//
// A failed read says so (review of phase 4, finding 25): the row's word is "Could not load", the
// block opens, and the reason shows beside a Retry. It used to turn into an empty list, which the
// row then called "None".
import React, { useEffect, useState } from 'react';
import { Badge, Button, Field, InfoTip, Menu, Notice, type MenuItemSpec } from '@landfall/warroom-ui';
import { claimDomain, listDomainClaims, revokeDomain, verifyDomain, type DomainClaimView } from '../../api';
// Feature 048 (task 8): no raw API error code ever reaches this screen.
import { humanizeApiError } from '../org/apiErrors';
import { Disclosure, useDisclosureState } from './Disclosure';
import { enterRuns } from './formKeys';
import './settings.css';

interface Props {
  slug: string;
  /** Render with these claims and skip the first read. For string-render tests. */
  initialClaims?: DomainClaimView[];
  /** Render as if the last read failed with this reason. For string-render tests. */
  initialLoadError?: string;
}

const STATUS_COPY: Record<DomainClaimView['status'], string> = {
  pending: 'Waiting for the DNS record',
  verified: 'Verified',
  lapsed: 'The DNS record disappeared. Routing is paused',
};

const STATUS_TONE: Record<DomainClaimView['status'], 'accent' | 'success' | 'warning'> = {
  pending: 'accent',
  verified: 'success',
  lapsed: 'warning',
};

/** The row's right-hand word: "None", "1 verified", "2 domains", or "Could not load" when we do not know. */
export function domainsMeta(claims: readonly DomainClaimView[], loadFailed = false): string {
  if (loadFailed) return 'Could not load';
  if (claims.length === 0) return 'None';
  const verified = claims.filter((c) => c.status === 'verified').length;
  if (verified === claims.length) return `${verified} verified`;
  return `${claims.length} domain${claims.length === 1 ? '' : 's'}`;
}

/**
 * A claim's row menu. Remove is `disabled` while any request runs (the Menu lists enabled items
 * only, as the row's Verify button is disabled the same way), and the handler checks the flag too.
 */
export function domainMenuItems(busy: boolean, onRemove: () => void): MenuItemSpec[] {
  return [{ id: 'remove', label: 'Remove domain', disabled: busy, onSelect: () => (busy ? undefined : onRemove()) }];
}

export function DomainClaims({ slug, initialClaims, initialLoadError }: Props): React.ReactElement {
  const seeded = initialClaims !== undefined || initialLoadError !== undefined;
  const [claims, setClaims] = useState<DomainClaimView[]>(initialClaims ?? []);
  // Why the list could not be read. Null once a read has worked; the last good list stays on screen meanwhile.
  const [loadError, setLoadError] = useState<string | null>(initialLoadError ?? null);
  const [retrying, setRetrying] = useState(false);
  const [domain, setDomain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // A failed read opens the row: the person must see that it failed, not find it behind a closed row.
  const [open, setOpen] = useDisclosureState(claims.length > 0 || loadError !== null);

  async function refresh(): Promise<void> {
    try {
      setClaims(await listDomainClaims(slug));
      setLoadError(null);
    } catch (err) {
      setLoadError(humanizeApiError(err, 'Could not load the email domains.'));
    }
  }

  async function retry(): Promise<void> {
    setRetrying(true);
    try {
      await refresh();
    } finally {
      setRetrying(false);
    }
  }

  useEffect(() => {
    if (!seeded) void refresh();
  }, [slug, seeded]);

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

  const claim = (): void => {
    if (busy || !domain.trim()) return;
    void run('Domain claimed. Publish the DNS record below, then verify.', async () => {
      await claimDomain(slug, domain.trim());
      setDomain('');
    });
  };

  return (
    <Disclosure
      title="Email domains"
      info={<InfoTip label="About email domains">Verified domains route sign-ins and link accounts.</InfoTip>}
      meta={domainsMeta(claims, loadError !== null)}
      open={open}
      onToggle={setOpen}
      testId="domains-panel"
    >
      <form className="st-inline-add" onSubmit={(e) => e.preventDefault()} onKeyDown={enterRuns(claim)}>
        <Field label="Domain">
          <input placeholder="your-company.com" value={domain} onChange={(e) => setDomain(e.target.value)} />
        </Field>
        {/* Outline, not primary: Sign-in and SSO has one primary at a time, the identity provider's next step. */}
        <Button variant="outline" disabled={!domain.trim()} busy={busy} onClick={claim}>
          Claim this domain
        </Button>
      </form>
      {loadError && (
        <div data-testid="domains-load-failed">
          <Notice tone="danger">
            {loadError}{' '}
            <Button variant="outline" small busy={retrying} onClick={() => void retry()}>
              Retry
            </Button>
          </Notice>
        </div>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
      {notice && !error && (
        <p className="st-note" role="status">
          {notice}
        </p>
      )}

      {claims.length > 0 && (
        <ul className="st-claims">
          {claims.map((c) => (
            <li key={c.domain} className="st-claim">
              <div className="st-claim-head">
                <span className="st-claim-domain">{c.domain}</span>
                <Badge small tone={STATUS_TONE[c.status]}>
                  {STATUS_COPY[c.status]}
                </Badge>
                {c.verifiedAt && <span className="st-claim-date">{new Date(c.verifiedAt).toLocaleDateString()}</span>}
                <div className="st-claim-actions">
                  <Button variant="outline" small disabled={busy} onClick={() => void run(`Checked ${c.domain}.`, () => verifyDomain(slug, c.domain))}>
                    {c.status === 'verified' ? 'Re-check' : 'Verify now'}
                  </Button>
                  <Menu
                    label={`Actions for ${c.domain}`}
                    items={domainMenuItems(busy, () => void run(`Removed ${c.domain}.`, () => revokeDomain(slug, c.domain)))}
                  />
                </div>
              </div>
              {c.status !== 'verified' && (
                <Notice tone="info">
                  Publish a <code className="st-inline-code">TXT</code> record at <code className="st-inline-code">{c.recordName}</code> with the value{' '}
                  <code className="st-inline-code">{c.recordValue}</code>. DNS changes can take a few minutes to propagate.
                </Notice>
              )}
            </li>
          ))}
        </ul>
      )}
    </Disclosure>
  );
}
