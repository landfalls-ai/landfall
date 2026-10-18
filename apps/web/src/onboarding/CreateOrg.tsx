import React, { useState } from 'react';
import { createOrganization, type Organization } from '../api';
import { queryClient } from '../app/queryClient';

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}$/;

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63);
}

/** The organization's real dashboard address prefix — `{host}/o/acme` is a
 * URL this SPA actually serves (`parseRoute`), and the same shape the
 * sign-in picker shows, so what someone is promised at creation is exactly
 * what they type at sign-in. (The old copy showed `landfall.app/acme` — a
 * domain that isn't even ours.) */
function orgAddressPrefix(): string {
  try {
    return `${window.location.host}/o/`;
  } catch {
    return 'app.landfalls.ai/o/';
  }
}

interface CreateOrgProps {
  onCreated: (org: Organization) => void;
}

export function CreateOrg({ onCreated }: CreateOrgProps): React.ReactElement {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [status, setStatus] = useState<'idle' | 'loading'>('idle');
  const [error, setError] = useState<string | null>(null);

  function onNameChange(value: string): void {
    setName(value);
    if (!slugEdited) {
      setSlug(slugify(value));
    }
  }

  const slugValid = SLUG_PATTERN.test(slug);

  async function onSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    setStatus('loading');
    try {
      const created = await createOrganization(name.trim(), slug);
      // `org.created` is emitted by the server (feature 102), so an
      // organization created through any other route is counted too.
      // A new membership: the cached organization list is no longer true.
      void queryClient.invalidateQueries({ queryKey: ['my-organizations'] });
      onCreated(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create organization');
    } finally {
      setStatus('idle');
    }
  }

  return (
    <div className="card">
      <h1>Create your organization</h1>
      <p className="muted">This is where your team&apos;s work will live.</p>
      <form onSubmit={onSubmit}>
        <label htmlFor="org-name">Organization name</label>
        <input
          id="org-name"
          type="text"
          required
          autoFocus
          placeholder="Acme Inc."
          value={name}
          onChange={(e) => onNameChange(e.target.value)}
        />

        <label htmlFor="org-slug">Your Landfall address</label>
        {slugEdited ? (
          <div className="slug-row">
            <span className="slug-prefix">{orgAddressPrefix()}</span>
            <input
              id="org-slug"
              type="text"
              required
              autoFocus
              placeholder="acme"
              value={slug}
              onChange={(e) => setSlug(e.target.value.toLowerCase())}
            />
          </div>
        ) : (
          // Derived live from the name above, so this is a preview, not a
          // second field asking the same question — "Edit" is the one way in
          // to the raw input, and clicking it is what marks the slug dirty
          // (`slugEdited`) and stops the live derivation from overwriting it.
          <div className="slug-row slug-row--preview">
            <span className="slug-prefix">{orgAddressPrefix()}</span>
            <span className="slug-preview-value">{slug}</span>
            <button
              type="button"
              className="link slug-edit"
              onClick={() => setSlugEdited(true)}
            >
              Edit
            </button>
          </div>
        )}
        {slug !== '' && !slugValid && (
          <p className="error">
            Use 2–63 characters: lowercase letters, numbers, and hyphens.
          </p>
        )}

        {error && <p className="error">{error}</p>}
        <button
          type="submit"
          disabled={status === 'loading' || name.trim() === '' || !slugValid} aria-busy={status === 'loading' || undefined}
        >
          {status === 'loading' ? 'Creating…' : 'Create organization'}
        </button>
      </form>
    </div>
  );
}
