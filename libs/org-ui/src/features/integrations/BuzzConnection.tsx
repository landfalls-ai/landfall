// BuzzConnection.tsx — feature 20260905-104436-buzz-acp-integration (T053): the
// Buzz provider's detail pane, rendered by IntegrationsPanel.tsx INSTEAD OF the
// generic ProviderDetail form (the GitHubConnection precedent). Data wiring only;
// the pane itself is `BuzzConnectionView`. Admin-gated: a member who is not an
// owner/admin sees `SettingsManagedByAdmins` (feature 20260904-091743, FR-002),
// and the server refuses every route for them regardless.
import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  approveBuzz,
  clearBuzzAttestation,
  connectBuzz,
  disconnectBuzz,
  getBuzz,
  rotateBuzz,
  setBuzzAttestation,
  verifyBuzz,
} from '../../api/buzz';
import { useMyRole } from '../../hooks/useMyRole';
import { SettingsManagedByAdmins } from '../settings/SettingsManagedByAdmins';
import { BuzzConnectionView } from './BuzzConnectionView';

export function BuzzConnection({ slug }: { slug: string }): React.ReactElement {
  const role = useMyRole(slug);
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [verifyResult, setVerifyResult] = useState<{ ok: boolean; message: string } | null>(null);
  const status = useQuery({ queryKey: ['buzz', slug], queryFn: () => getBuzz(slug), enabled: role.isAdmin });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['buzz', slug] });

  // A hook (it calls useMutation), named as one so the rules-of-hooks lint and a
  // reader both see it; called unconditionally in the same order every render.
  const useRunMutation = <T,>(fn: () => Promise<T>) =>
    useMutation({
      mutationFn: fn,
      onMutate: () => setError(null),
      onSuccess: () => void refresh(),
      onError: (e: Error) => setError(e.message),
    });

  const connect = useMutation({
    mutationFn: (b: { relayUrl: string; channelId: string }) => connectBuzz(slug, b),
    onMutate: () => setError(null),
    onSuccess: () => void refresh(),
    onError: (e: Error) => setError(e.message),
  });
  const verify = useMutation({
    mutationFn: () => verifyBuzz(slug),
    onMutate: () => setError(null),
    onSuccess: (r) => {
      setVerifyResult(r);
      void refresh();
    },
    onError: (e: Error) => setError(e.message),
  });
  const approve = useMutation({
    mutationFn: (v: string) => approveBuzz(slug, v),
    onMutate: () => setError(null),
    onSuccess: () => void refresh(),
    onError: (e: Error) => setError(e.message),
  });
  const attest = useMutation({
    mutationFn: (json: string) => setBuzzAttestation(slug, JSON.parse(json)),
    onMutate: () => setError(null),
    onSuccess: () => void refresh(),
    onError: (e: Error) => setError(e instanceof SyntaxError ? 'The attestation must be a JSON array' : e.message),
  });
  const clearAttestation = useRunMutation(() => clearBuzzAttestation(slug));
  const rotate = useRunMutation(() => rotateBuzz(slug));
  const disconnect = useRunMutation(() => disconnectBuzz(slug));

  if (!role.ready) return <p className="muted">Loading…</p>;
  if (!role.isAdmin) return <SettingsManagedByAdmins slug={slug} />;

  const busy = [connect, verify, approve, attest, clearAttestation, rotate, disconnect].some((m) => m.isPending);
  return (
    <BuzzConnectionView
      status={status.data ?? null}
      busy={busy}
      error={error ?? (status.error ? (status.error as Error).message : null)}
      verifyResult={verifyResult}
      onConnect={(relayUrl, channelId) => connect.mutate({ relayUrl, channelId })}
      onVerify={() => verify.mutate()}
      onApprove={(v) => approve.mutate(v)}
      onAttest={(json) => attest.mutate(json)}
      onClearAttestation={() => clearAttestation.mutate()}
      onRotate={() => rotate.mutate()}
      onDisconnect={() => {
        if (window.confirm('Disconnect Buzz? Pending posts are abandoned and the bot identity is deleted.')) disconnect.mutate();
      }}
    />
  );
}
