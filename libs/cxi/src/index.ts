// @landfall/cxi — the CXI-1 context driver interface (feature 117): a pure TS
// port + two implementations + a driver-agnostic conformance suite. Formalizes
// the seam feature 116 deliberately built narrow (RoomStateService) into a
// real, swappable contract.
//
// Feature 118 (CXI-2) adds the out-of-process gRPC form's shared pieces
// (proto path, loader options, payload codec, error-code mapping) — the
// gRPC client/server themselves live in apps/core-api/src/edge, since they
// depend on PostgresContextDriver and the rest of that app's DI graph.
export * from './types';
export * from './driver';
export * from './in-memory-driver';
export * from '../conformance/conformance-suite';
export * from './grpc/loader-options';
export * from './grpc/proto-path';
export * from './grpc/payload-codec';
export * from './grpc/error-codes';
export * from './grpc/wire-codec';
