// Jest globalSetup for apps/edge — T008.
//
// Runs once, before any spec. Fails the whole run loudly rather than letting a
// coexistence assertion pass vacuously against an empty submodule directory.
import { assertCliSubmoduleReady } from './require-cli-submodule';

export default async function globalSetup(): Promise<void> {
  assertCliSubmoduleReady();
}
