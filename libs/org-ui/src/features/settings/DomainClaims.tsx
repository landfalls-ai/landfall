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

/** The row's right-hand word: "None", "1 verified", "2 domains". */
export function domainsMeta(claims: readonly DomainClaimView[]): string {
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

export function DomainClaims({ slug, initialClaims }: Props): React.ReactElement {
  const seeded = initialClaims !== undefined;
  const [claims, setClaims] = useState<DomainClaimView[]>(initialClaims ?? []);
  const [domain, setDomain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useDisclosureState(claims.length > 0);

  async function refresh(): Promise<void> {
    try {
      setClaims(await listDomainClaims(slug));
    } catch {
      setClaims([]);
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
      meta={domainsMeta(claims)}
      open={open}
      onToggle={setOpen}
      testId="domains-panel"
    >
      <form className="st-inline-add" onSubmit={(e) => e.preventDefault()} onKeyDown={enterRuns(claim)}>
        <Field label="Domain">
          <input placeholder="your-company.com" value={domain} onChange={(e) => setDomain(e.target.value)} />
        </Field>
        <Button variant="primary" disabled={!domain.trim()} busy={busy} onClick={claim}>
          Claim this domain
        </Button>
      </form>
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
