// wasm-inspect.ts — minimal WebAssembly binary inspection for the build boundary.
//
// The JS WebAssembly API exposes imports/exports (used directly in the pipeline)
// but NOT a module's declared memory limits. We need the declared memory maximum
// to enforce MAX_MEMORY_PAGES at build time (a module must declare a bounded
// memory), so we scan the binary's memory section (id 5) ourselves.

/** Decode an unsigned LEB128 at `offset`; returns [value, nextOffset]. */
function readVarUint(bytes: Uint8Array, offset: number): [number, number] {
  let result = 0;
  let shift = 0;
  let pos = offset;
  for (;;) {
    const byte = bytes[pos++];
    result |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7;
  }
  return [result >>> 0, pos];
}

export interface MemoryLimits {
  min: number;
  /** Declared maximum in pages, or `undefined` when the module declares no cap. */
  max?: number;
}

/**
 * Return the first memory's declared limits, or `null` if the module declares no
 * memory section. Throws only on a truncated/invalid header.
 */
export function readDeclaredMemory(bytes: Uint8Array): MemoryLimits | null {
  // magic (0x00 0x61 0x73 0x6d) + version (4 bytes)
  if (bytes.length < 8 || bytes[0] !== 0x00 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) {
    throw new Error('not a WebAssembly binary');
  }
  let pos = 8;
  while (pos < bytes.length) {
    const sectionId = bytes[pos++];
    const [sectionLen, afterLen] = readVarUint(bytes, pos);
    pos = afterLen;
    const sectionEnd = pos + sectionLen;
    if (sectionId === 5) {
      // memory section: count, then each entry = flags, min, [max]
      const [count, afterCount] = readVarUint(bytes, pos);
      let p = afterCount;
      if (count === 0) return null;
      const flags = bytes[p++];
      const [min, afterMin] = readVarUint(bytes, p);
      p = afterMin;
      if ((flags & 0x01) === 0) return { min };
      const [max] = readVarUint(bytes, p);
      return { min, max };
    }
    pos = sectionEnd;
  }
  return null;
}
