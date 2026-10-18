// The provider's detail pane: schema-driven config form, test/save actions.
// Secrets are password inputs and are never echoed back.
//
// specs/20261018-ui-overhaul (T056, FR-004): field help moved out of
// `placeholder` (it vanished on the first keystroke and truncated in a narrow
// box) into an InfoTip beside each label; the placeholder keeps only an example
// value when the help names one, and a value with a required format (a URL, a
// comma-separated list) keeps a short visible hint under the field. The footer
// paragraph is gone: "Checks the credentials live. Saves nothing." is a tooltip
// on Test connection, the vault line sits under every secret field, and the
// "Scopes / capabilities" chips (which repeated the header) are removed.
//
// Reopening a configured provider shows its saved NON-secret values (base URL,
// region, workspace) instead of an empty box (live Edge run, 2026-10-18). Secrets
// stay blank: the listing never carries one, and saving replaces the whole
// connection, so every required secret is typed again exactly as before. A
// stored secret's field says so, since a blank one is dropped on Save. Test on a
// form nobody has changed asks the server to check what is stored (`{}`, feature
// 081); sending the prefilled values without their secret would probe with no
// credential and record a failed check on a working connection. Changed values
// are tested only once every stored secret is typed again (`untypedStoredSecretsOf`):
// the server never fills a stored secret into typed values, since a changed base
// URL would then carry the vault's token to another host.
import { warRoomHost } from '@landfall/warroom-ui';
import React, { useState } from 'react';
import { Button, Field, InfoTip, LinkButton, SectionLabel, StatusDot, Tooltip } from '@landfall/warroom-ui';
import type { ConfigField, Health, Provider } from '../../api';
import { ProviderLogo } from './ProviderLogo';
import { exampleOf, formatHintOf, tipText } from './fieldHelp';

const CAP_LABEL: Record<string, string> = {
  paging: 'Paging',
  chat: 'Chat',
  telemetry: 'Telemetry',
  cloud: 'Cloud',
  // 627-aws-security-signals: AWS's new shared capability tag for GuardDuty/Security
  // Hub/WAFv2 read scope. Without this entry the label falls back to the raw string
  // (capabilityLabel's own defensive default), rendering "Telemetry · Cloud · security".
  security: 'Security',
};

export function capabilityLabel(c: string): string {
  return CAP_LABEL[c] ?? c;
}

/** The line kept visible under every secret field. */
export const SECRET_FIELD_HINT = 'Stored in the vault. Never shown again.';
/** Under a secret the connection already stores: Save replaces the whole connection. */
export const STORED_SECRET_HINT = 'Saved in the vault. Type it again to save or test changes.';
export const TEST_TIP = 'Checks the credentials live. Saves nothing.';
export const SAVE_TIP = 'Secrets go to the vault. Agents read through the credential wall.';

/** The connection this form saves to: `configureProvider` names none, and the server reads that as `default`. */
const FORM_CONNECTION_ID = 'default';

/** The saved connection the form edits: `default`, or nothing when the provider has connections but none
 * is `default`. A listing that predates `connections` has only the provider-level summary. */
function formConnectionOf(provider: Provider): { nonSecrets?: Record<string, string>; secretKeys?: string[] } | undefined {
  const connections = provider.connections ?? [];
  if (connections.length === 0) return { nonSecrets: provider.nonSecrets, secretKeys: provider.secretKeys };
  return connections.find((c) => c.connectionId === FORM_CONNECTION_ID);
}

/** The secret keys the form's connection already stores (names only; the values never leave the server). */
export function storedSecretKeysOf(provider: Provider): string[] {
  return provider.configured ? (formConnectionOf(provider)?.secretKeys ?? []) : [];
}

/**
 * What Test sends. A configured provider whose form nobody has changed (every value as saved, no secret
 * typed) sends `{}`, which the server reads as "check what is stored"; anything typed is tested as typed.
 */
export function testConfigOf(provider: Provider, values: Record<string, string>): Record<string, string> {
  if (!provider.configured) return values;
  const secretTyped = provider.configSchema.fields.some((f) => f.type === 'secret' && (values[f.key] ?? '') !== '');
  if (secretTyped) return values;
  const saved = savedValuesOf(provider);
  const keys = new Set([...Object.keys(saved), ...Object.keys(values)]);
  for (const k of keys) if ((values[k] ?? '') !== (saved[k] ?? '')) return values;
  return {};
}

/**
 * The labels of the stored secrets still blank in a form whose values were changed: Test of the changed
 * values needs them typed again, because a check of typed values runs on exactly those values and is
 * recorded on the connection. Empty when nothing changed (Test checks what is stored) or before the
 * provider is connected.
 */
export function untypedStoredSecretsOf(provider: Provider, values: Record<string, string>): string[] {
  const config = testConfigOf(provider, values);
  if (Object.keys(config).length === 0) return [];
  const stored = new Set(storedSecretKeysOf(provider));
  return provider.configSchema.fields
    .filter((f) => f.type === 'secret' && stored.has(f.key) && (values[f.key] ?? '') === '')
    .map((f) => f.label);
}

/**
 * What the form starts with: the saved values of every field that is not a secret. They come from the
 * listing's `nonSecrets` for the connection the form saves to (`default`); a provider with connections
 * but no `default` starts empty, and a listing that predates `connections` uses its summary. A field the schema marks `secret` is never read, even if a
 * stored value sits under its key, so nothing secret can reach an input. A `select` keeps only a saved
 * option it still offers, and a `boolean` the saved on or off.
 */
export function savedValuesOf(provider: Provider): Record<string, string> {
  const saved: Record<string, unknown> = formConnectionOf(provider)?.nonSecrets ?? {};
  const values: Record<string, string> = {};
  for (const f of provider.configSchema.fields) {
    if (f.type === 'secret') continue;
    const v = saved[f.key];
    if (v === undefined || v === null) continue;
    if (f.type === 'boolean') {
      values[f.key] = isChecked(v) ? 'true' : 'false';
      continue;
    }
    if (typeof v !== 'string' && typeof v !== 'number') continue;
    const text = String(v);
    if (text === '') continue;
    if (f.type === 'select' && !(f.options ?? []).includes(text)) continue;
    values[f.key] = text;
  }
  return values;
}

interface ProviderDetailProps {
  provider: Provider;
  onTest: (config: Record<string, string>) => Promise<Health>;
  onSave: (config: Record<string, string>) => Promise<void>;
  saving: boolean;
}

export function ProviderDetail({
  provider,
  onTest,
  onSave,
  saving,
}: ProviderDetailProps): React.ReactElement {
  const [values, setValues] = useState<Record<string, string>>(() => savedValuesOf(provider));
  const [health, setHealth] = useState<(Health & { testing?: boolean }) | null>(null);
  const [saved, setSaved] = useState(false);

  const setField = (key: string, v: string): void => setValues((s) => ({ ...s, [key]: v }));

  const test = async (): Promise<void> => {
    const untyped = untypedStoredSecretsOf(provider, values);
    if (untyped.length > 0) {
      setHealth({ ok: false, status: 'failed', detail: `Type the ${untyped.join(' and ')} again to test the changed values.` });
      return;
    }
    setHealth({ ok: false, status: 'failed', testing: true });
    try {
      setHealth({ ...(await onTest(testConfigOf(provider, values))), testing: false });
    } catch (e) {
      setHealth({ ok: false, status: 'failed', detail: (e as Error).message, testing: false });
    }
  };

  const save = async (): Promise<void> => {
    setSaved(false);
    try {
      await onSave(values);
      setSaved(true);
    } catch (e) {
      setHealth({ ok: false, status: 'failed', detail: (e as Error).message });
    }
  };

  const control = (f: ConfigField): React.ReactElement => {
    const val = values[f.key] ?? '';
    if (f.type === 'select') {
      return (
        <select className="ds-select" value={val} onChange={(e) => setField(f.key, e.target.value)}>
          <option value="">Choose one</option>
          {(f.options ?? []).map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      );
    }
    return (
      <input
        className="ds-input"
        type={f.type === 'secret' ? 'password' : 'text'}
        // Help lives in the label's InfoTip; the placeholder is only ever an example value.
        placeholder={f.type === 'secret' ? undefined : exampleOf(f.help)}
        autoComplete={f.type === 'secret' ? 'off' : undefined}
        value={val}
        onChange={(e) => setField(f.key, e.target.value)}
      />
    );
  };

  const info = (f: ConfigField): React.ReactNode => {
    if (!f.help) return undefined;
    const tip = tipText(f.help);
    const learnMore = tip.trimmed && provider.docsPath ? `${docsBase()}/${provider.docsPath}` : undefined;
    return (
      <InfoTip label={`About ${f.label}`} learnMore={learnMore}>
        {tip.text}
      </InfoTip>
    );
  };

  const connected = provider.configured || saved;
  const storedSecrets = new Set(storedSecretKeysOf(provider));
  const secretHint = (f: ConfigField): string =>
    storedSecrets.has(f.key) && (values[f.key] ?? '') === '' ? STORED_SECRET_HINT : SECRET_FIELD_HINT;

  return (
    <aside className="integ-detail" key={provider.id}>
      <div className="integ-detail-head">
        <ProviderLogo id={provider.id} name={provider.name} large />
        <div className="integ-detail-titles">
          <div className="integ-detail-name">{provider.name}</div>
          <div className="integ-detail-sub">
            {provider.capabilities.map(capabilityLabel).join(' · ')}
          </div>
        </div>
        <span className={`integ-status integ-status--head${connected ? ' integ-status--on' : ''}`}>
          <StatusDot tone={connected ? 'success' : 'neutral'} />
          {connected ? 'Connected' : 'Not connected'}
        </span>
      </div>

      <div className="integ-section">
        <div className="integ-section-head">
          <SectionLabel>Connect {provider.name}</SectionLabel>
          {provider.docsPath && (
            <LinkButton
              href={`${docsBase()}/${provider.docsPath}`}
              target="_blank"
              rel="noopener"
              variant="ghost"
              small
            >
              Setup docs ↗
            </LinkButton>
          )}
        </div>
        <div className="integ-form integ-form--fields">
          {provider.configSchema.fields.map((f) =>
            f.type === 'boolean' ? (
              // A checkbox setting, e.g. the self-hosted providers' "allow plain http
              // to a private address". It shows the STORED value (the form starts from
              // `savedValuesOf`), since an unchecked box would otherwise misstate a setting
              // that is on, and saving sends it back rather than dropping it.
              // The whole integrations surface is admin-only (the listing route is
              // admin-gated), so only an org admin ever sees or changes it.
              <label key={f.key} className="integ-check">
                <input
                  type="checkbox"
                  checked={isChecked(values[f.key])}
                  onChange={(e) => setField(f.key, e.target.checked ? 'true' : 'false')}
                />
                <span>
                  <span className="ds-field-label">{f.label}</span>
                  {f.help && <span className="integ-check-help">{f.help}</span>}
                </span>
              </label>
            ) : (
              <Field
                key={f.key}
                label={f.label}
                required={f.required}
                info={info(f)}
                hint={f.type === 'secret' ? secretHint(f) : formatHintOf(f)}
              >
                {control(f)}
              </Field>
            ),
          )}
        </div>
      </div>

      <div className="integ-actions integ-actions--footer">
        <Tooltip content={TEST_TIP}>
          <Button variant="outline" onClick={() => void test()} busy={health?.testing}>
            {health?.testing ? 'Testing…' : 'Test connection'}
          </Button>
        </Tooltip>
        <Button variant="primary" onClick={() => void save()} busy={saving}>
          {saving ? 'Saving…' : 'Save integration'}
        </Button>
        <InfoTip label="About saving" side="bottom">
          {SAVE_TIP}
        </InfoTip>
        {health && !health.testing && (
          <span className={`integ-health ${health.status === 'connected' ? 'integ-health--ok' : 'integ-health--bad'}`}>
            {health.status === 'connected' ? '✓ connected' : '✗ failed'}
          </span>
        )}
        {saved && <span className="integ-health integ-health--ok">✓ saved</span>}
      </div>
      {health?.detail && !health.testing && (
        <div
          className={`integ-health integ-health--detail ${health.status === 'connected' ? 'integ-health--ok' : 'integ-health--bad'}`}
        >
          {health.detail}
        </div>
      )}
    </aside>
  );
}

/** A stored or form value for a `boolean` field: on only for `true`/`'true'`. */
function isChecked(v: unknown): boolean {
  return v === true || v === 'true';
}

/** The docs site's origin, from the host (P3a) — `VITE_DOCS_BASE` on the
 * web; the Edge panel supplies none and the link falls back to the public
 * docs site. */
function docsBase(): string {
  return (warRoomHost().docsBase ?? 'https://docs.landfalls.ai').replace(/\/+$/, '');
}
