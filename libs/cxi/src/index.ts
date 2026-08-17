// @landfall/cxi — the CXI-1 context driver interface (feature 117): a pure TS
// port + two implementations + a driver-agnostic conformance suite. Formalizes
// the seam feature 116 deliberately built narrow (RoomStateService) into a
// real, swappable contract. No gRPC/.proto — CXI-2, out of scope here.
export * from './types';
export * from './driver';
export * from './in-memory-driver';
export * from '../conformance/conformance-suite';
