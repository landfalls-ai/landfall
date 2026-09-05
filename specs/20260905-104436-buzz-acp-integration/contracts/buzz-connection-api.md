# Contract: Buzz connection API (Settings, admin only)

All routes: `@Controller('o/:slug/buzz')`, `@UseGuards(SessionAuthGuard, PoliciesGuard)`,
`@RequirePermission('admin', { objectType: 'organization', param: 'slug' })`. Audited by the
global `AuditInterceptor`. Non-admins receive 403 on every route (settings-scoping rule).
No route ever returns `secretKey`.

## GET /o/:slug/buzz
```json
{
  "state": "unconfigured | needsMembership | active | paused",
  "relayUrl": "https://…", "channelId": "uuid",
  "pubkey": "64-hex", "npub": "npub1…",
  "membershipVerifiedAt": "ISO|null",
  "approval": { "templateVersion": "v1", "currentTemplateVersion": "v1", "approvedAt": "ISO|null", "approvedByName": "…|null" },
  "egress": { "realEgressEnabled": true, "effective": "real | simulated" },
  "attestation": { "present": false, "ownerPubkey": null },
  "commands": {
    "addMember": "buzz channels add-member --channel <uuid> --pubkey <hex> --role bot",
    "attest": "<owner-side attestation step for this pubkey; Buzz's relay verifies the auth tag for closed channels, so this is a first-class step 2>"
  },
  "trigger": { "secretIssuedAt": "ISO|null", "webhookUrl": "https://api…/triggers/buzz/<slug>" }
}
```
`paused` = `templateVersion` differs from `currentTemplateVersion` (posting stops until re-approved).

## POST /o/:slug/buzz  (connect or update)
Body `{ relayUrl, channelId }`. Generates the identity on first connect (never on update),
stores the secret first, then the row. Returns the GET shape. Errors: 400 invalid relay URL
(must be `https:`; private/loopback hosts rejected outside `NODE_ENV=test`), 409 if a
connection exists and `relayUrl` changes (must disconnect first, since membership is per relay).

## POST /o/:slug/buzz/attestation
Body `{ authTag: ["auth", ownerPubkey, conditions, sig] }`. Validates the Schnorr signature
over `"nostr:agent-auth:" || pubkey || ":" || conditions` against `ownerPubkey`, stores the
tag as a non-secret, and injects it into every event Landfall signs from then on. Audit
`buzz.attestation.recorded`. `DELETE` removes it.

## POST /o/:slug/buzz/verify
Runs the adapter's `verify()`: NIP-98 `POST /count` for the channel. On success sets
`membershipVerifiedAt`, state `active` (if approved). Returns `{ ok, status, message }`.

## POST /o/:slug/buzz/approve
Body `{ templateVersion }` must equal the current version. Records the standing approval
(`approvedAt/ByUserId/ByName`). Audit action `buzz.approval.recorded`.

## POST /o/:slug/buzz/rotate
Generates a new identity, stores the new secret, updates `pubkey/npub/rotatedAt`, clears
`membershipVerifiedAt` (state `needsMembership`). Audit `buzz.key.rotated` (by value only:
old and new `pubkey`, never a secret). Open incidents start a new thread root on their next post.

## DELETE /o/:slug/buzz
Removes the row and deletes the secret ref. Pending `BuzzDelivery` rows become `abandoned`.
Audit `buzz.connection.removed`.

## POST /o/:slug/triggers/buzz-secret
Issues the per-org webhook secret (raw returned once), stores SHA-256 on the organization
row. Audit `trigger.buzz_webhook_secret.issued`. Rotating replaces the hash (old secret stops
working immediately). Lives beside the Opsgenie/Alertmanager secret routes in
`triggers.controller.ts`.

## Web client (`apps/web/src/api/buzz.ts`)
`getBuzz(slug)`, `connectBuzz(slug, body)`, `verifyBuzz(slug)`, `approveBuzz(slug, v)`,
`rotateBuzz(slug)`, `disconnectBuzz(slug)`, `issueBuzzTriggerSecret(slug)`.
`BuzzConnection.tsx` is selected by the provider switch in
`apps/web/src/features/integrations/IntegrationsPanel.tsx` (`selected.id === 'buzz'`, beside
the GitHub case) and renders only when `useMyRole().isAdmin`; otherwise
`SettingsManagedByAdmins`. The `buzz` adapter appears in the Chat group once registered in
`IntegrationsService`'s `register(...)` chain.
