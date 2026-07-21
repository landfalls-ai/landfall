// Helpers to read magic-link / invitation tokens out of MailHog.
//
// The onboarding + invitation flows deliver their single-use token only inside
// an email. Integration tests therefore recover the token exactly as a real
// client would: poll the MailHog HTTP API, find the newest message addressed to
// the recipient, decode the quoted-printable body, and extract `token=...`.

/** A single message as returned by MailHog's `/api/v2/messages`. */
interface MailhogMessage {
  Created: string;
  Content: {
    Headers: Record<string, string[]>;
    Body: string;
  };
  To: Array<{ Mailbox: string; Domain: string }>;
}

interface MailhogMessages {
  total: number;
  items: MailhogMessage[];
}

/** Decode a quoted-printable string (soft line breaks + `=XX` escapes). */
function decodeQuotedPrintable(input: string): string {
  return input
    .replace(/=\r\n/g, '')
    .replace(/=\n/g, '')
    .replace(/=([0-9A-Fa-f]{2})/g, (_, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    );
}

/** True if `message` was addressed to `email` (case-insensitive). */
function isForRecipient(message: MailhogMessage, email: string): boolean {
  const target = email.toLowerCase();
  return message.To.some(
    (t) => `${t.Mailbox}@${t.Domain}`.toLowerCase() === target,
  );
}

/**
 * Poll MailHog until an email addressed to `email` yields a `token=` value,
 * returning the newest matching token. Throws after `timeoutMs` if none arrives.
 */
export async function readTokenFromEmail(
  apiUrl: string,
  email: string,
  timeoutMs = 15_000,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  const tokenRe = /token=([A-Za-z0-9_-]{20,})/;

  let lastError = 'no messages captured';
  while (Date.now() < deadline) {
    const res = await fetch(`${apiUrl}/api/v2/messages`);
    if (res.ok) {
      const data = (await res.json()) as MailhogMessages;
      const matches = data.items
        .filter((m) => isForRecipient(m, email))
        .sort((a, b) => Date.parse(b.Created) - Date.parse(a.Created));

      for (const message of matches) {
        const body = decodeQuotedPrintable(message.Content.Body);
        const found = tokenRe.exec(body);
        if (found) {
          return found[1];
        }
      }
      lastError = `no token in ${matches.length} message(s) for ${email}`;
    } else {
      lastError = `MailHog API returned ${res.status}`;
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  throw new Error(`Timed out reading token for ${email}: ${lastError}`);
}
