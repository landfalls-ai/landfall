// resolve-context-driver.ts — the CONTEXT_DRIVER selection logic (feature
// 118, research.md R10), extracted from edge.module.ts's DI factory into a
// small, directly unit-testable function — mirroring this codebase's own
// established pattern for pulling decision logic out of a DI wiring site
// (shadowBadge.ts's own header names the identical reason: an inline
// useFactory arrow can only be exercised by building the whole DI graph,
// which is exactly the kind of test a real config-error path shouldn't need).
import type { AppConfigService } from '@landfall/config';
import type { ContextDriver } from '@landfall/cxi';
import type { PostgresContextDriver } from './postgres-context-driver';
import { GrpcContextDriver } from './grpc-context-driver';

/**
 * The default (`CONTEXT_DRIVER` unset or `'postgres'`) returns `postgresDriver`
 * directly — byte-identical to CXI-1's own compile-time-only wiring (FR-005).
 * `'grpc'` with no `CXI_ENDPOINT` set is an explicit configuration error
 * (thrown synchronously, never a silent fallback — research.md R10); a
 * populated endpoint delegates to `GrpcContextDriver.connect()`, whose own
 * rejection (an unreachable endpoint) propagates as a failed NestJS bootstrap
 * (FR-008).
 */
export function resolveContextDriver(
  config: AppConfigService,
  postgresDriver: PostgresContextDriver,
): ContextDriver | Promise<ContextDriver> {
  const { driver, cxiEndpoint } = config.contextDriver;
  if (driver !== 'grpc') return postgresDriver;
  if (!cxiEndpoint) {
    throw new Error('CXI_ENDPOINT is required when CONTEXT_DRIVER=grpc');
  }
  return GrpcContextDriver.connect(cxiEndpoint);
}
