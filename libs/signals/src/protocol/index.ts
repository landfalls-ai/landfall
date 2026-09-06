// Barrel for the Landfall Source Protocol (20260906-204144-data-source-sdk, research R5): the
// Zod schema (the one source of truth), the gRPC wire codec and loader, and the reference
// server. The generated descriptor is re-exported so a consumer never resolves a .proto path.
export * from './schema';
export * from './wire';
export { SOURCE_PROTO_JSON } from './source-proto.json';
export {
  startReferenceServer,
  ReferenceSourceService,
  REFERENCE_SERVER_DEFAULT_TOKEN,
  type ReferenceServer,
  type ReferenceServerOptions,
} from './reference-server';
