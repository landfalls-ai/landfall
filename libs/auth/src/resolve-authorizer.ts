// resolve-authorizer.ts — the Authorizer resolver (pluggable-core T111,
// contracts/plugin-contract.md §3): a plain function over the `AUTHORIZER`
// selector, unit-testable without the DI graph, failing closed on anything it
// does not recognise. Mirrors libs/events/src/resolve-event-bus.ts.
import type { AppConfigService } from '@landfall/config';
import { AuthorizerUnavailableError, type Authorizer } from './authorizer';
import { InMemoryAuthorizer } from './in-memory-authorizer';
import type { OpenFgaService } from './openfga.service';

export const AUTHORIZER_VALUES = ['openfga', 'memory'] as const;

/**
 * `openfga` (the default, today's behaviour) returns the OpenFGA instance the
 * module constructed; `memory` builds an {@link InMemoryAuthorizer} over the
 * same model. `openfga` is `null` when the module declined to construct it
 * (selector not `openfga`), so a mismatch is reported rather than papered over.
 */
export function resolveAuthorizer(config: AppConfigService, openfga: OpenFgaService | null): Authorizer {
  const selected: string = config.authorizer;
  switch (selected) {
    case 'openfga':
      if (!openfga) {
        throw new AuthorizerUnavailableError(
          'AUTHORIZER=openfga but no OpenFgaService was provided to resolveAuthorizer',
        );
      }
      return openfga;
    case 'memory':
      return new InMemoryAuthorizer({ nodeEnv: config.nodeEnv });
    default:
      throw new AuthorizerUnavailableError(
        `AUTHORIZER=${JSON.stringify(selected)} is not a known authorizer; accepted values: ${AUTHORIZER_VALUES.join(', ')}`,
      );
  }
}
