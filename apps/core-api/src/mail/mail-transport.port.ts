// mail-transport.port.ts — the outbound-mail seam (pluggable-core T011,
// specs/20260906-202137-pluggable-core/contracts/plugin-contract.md §1 and
// contracts/phase-0-ports.md "MailTransport", research.md R4).
//
// The abstract class doubles as the Nest DI token, exactly as
// `object-store/object-store.port.ts`'s `ObjectStore` does: `MailerService`
// injects `MailTransport` and never learns whether it is talking to SMTP
// (`SmtpMailTransport`, today's behaviour) or a recording fake
// (`InMemoryMailTransport`). This file is pure — no `@nestjs/*` import — so the
// port and its error taxonomy can be exercised without the DI graph.
//
// The single input shape is `RenderedEmail`: every outbound email is a template
// from `@landfall/email-templates`, which is what keeps the port one method.
import type { RenderedEmail } from '@landfall/email-templates';

/** What a transport can do; the conformance suite skips what it cannot. */
export interface MailTransportCapabilities {
  /** True when the html part of a `RenderedEmail` is delivered, not dropped. */
  html: boolean;
}

export abstract class MailTransport {
  /** Short implementation name (`smtp`, `memory`) for logs and the pluggability map. */
  abstract readonly name: string;
  /** The From header every message carries. */
  abstract readonly from: string;
  abstract capabilities(): MailTransportCapabilities;
  /**
   * Deliver `email` to `to`. Rejects with {@link MailTransportRejectedError}
   * when the message is one the transport will not accept (a malformed
   * recipient, an envelope the relay refused); any other rejection is an
   * unexpected transport failure and propagates as-is.
   */
  abstract send(to: string, email: RenderedEmail): Promise<void>;
}

/** The transport refused the message itself (plugin-contract.md §1 "typed error taxonomy"). */
export class MailTransportRejectedError extends Error {
  constructor(
    message: string,
    readonly to: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'MailTransportRejectedError';
  }
}

// Deliberately minimal: one `@`, a non-empty local part and domain, and no
// whitespace or angle brackets (which would let a caller smuggle a second
// recipient or a display name into the envelope). Not RFC 5322 — that is the
// relay's job; this is the shape every transport agrees to refuse up front so
// "malformed address rejects" behaves identically whether or not a relay is
// behind the port.
const ADDRESS_SHAPE = /^[^\s@<>]+@[^\s@<>]+$/;

/** Shared by every implementation: throw the port's typed error for a malformed `to`. */
export function assertWellFormedAddress(to: string): void {
  if (typeof to !== 'string' || !ADDRESS_SHAPE.test(to)) {
    throw new MailTransportRejectedError(`Malformed recipient address: ${JSON.stringify(to)}`, to);
  }
}
