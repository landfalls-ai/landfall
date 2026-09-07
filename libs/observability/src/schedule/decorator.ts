// `@ScheduledJobProvider()` — marks a provider class as a ScheduledJob so the
// registry can find it with `DiscoveryService.getProviders({ metadataKey })`.
//
// `DiscoveryService.createDecorator()` is the framework's own mechanism for
// exactly this: it stores metadata under a generated key AND links the class
// into the discoverable-host collection that `getProviders({ metadataKey })`
// reads from. A hand-rolled `Reflect.defineMetadata` under a Symbol would be
// invisible to that filter (the collection is keyed by string), so the decorator
// is created here rather than reinvented.
import { DiscoveryService } from '@nestjs/core';

/**
 * Class decorator. The decorated provider must implement `ScheduledJob`; the
 * registry verifies the shape at runtime and refuses providers that do not.
 */
export const ScheduledJobProvider = DiscoveryService.createDecorator<void>();

/** The metadata key the registry filters providers by. */
export const SCHEDULED_JOB_METADATA_KEY: string = ScheduledJobProvider.KEY;
