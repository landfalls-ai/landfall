// cli-handoff-client.ts: which app a browser handoff is for, as far as WORDING goes.
//
// The `landfall` CLI and Landfall Edge both sign in through the same browser handoff
// (`POST /auth/cli-handoff`, then the nonce poll), and both mint the same CLI-audience
// session. The only difference worth saying out loud is who the person is signing in:
// the confirm page names "Landfall Edge" instead of "the command line", and the audit log
// reads "Signed in from Landfall Edge" instead of a neutral desktop-or-terminal line.
//
// So the client travels as a label and nothing else. It is allow-listed (anything but the
// exact word `edge` is dropped, so a caller cannot put free text into an audit row), it is
// self-reported (the browser page and the Edge poll each say it), and NOTHING reads it for
// an authorization decision: not the audience, not the lifetime, not the organization pin.
// A missing client is today's behaviour, the CLI's.

/** The clients that name themselves. The CLI does not; it is the default. */
export type HandoffClient = 'edge';

export function handoffClientOf(value: unknown): HandoffClient | undefined {
  return value === 'edge' ? 'edge' : undefined;
}
