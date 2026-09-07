// generate.ts, 20260906-204144-data-source-sdk (research R5): the two derivations of the
// protocol schema, as pure functions so `scripts/gen-protocol.mjs` (writes the files) and
// `test/protocol-drift.spec.ts` (regenerates in memory and compares) run the same code.
//
//   * `buildOpenApiDocument()` renders `schema.ts` through zod-to-openapi's registry into an
//     OpenAPI 3.0 document; `renderOpenApiYaml()` serializes it with keys in a deterministic
//     order (sorted at every level except the ordered `paths` and `components.schemas`
//     blocks, which follow the contract's own order) so a regeneration is byte-stable.
//   * `buildProtoDescriptor()` parses `proto/source.proto` with protobufjs and returns the
//     `root.toJSON()` descriptor that `@grpc/proto-loader`'s `fromJSON()` consumes at runtime.
//
// The YAML emitter is deliberately tiny (the JSON-compatible subset, every string quoted):
// no YAML library resolves from this workspace, and a fixed emitter is what keeps the
// committed document stable across dependency bumps.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { OpenAPIRegistry, OpenApiGeneratorV3 } from '@asteasolutions/zod-to-openapi';
import { parse as parseProto, type INamespace } from 'protobufjs';
import { SOURCE_PROTOCOL_MESSAGES, SOURCE_PROTOCOL_ROUTES, SOURCE_PROTOCOL_VERSION } from './schema';

/** Absolute path of the hand-written proto, resolved from this module's own location. */
export function resolveSourceProtoPath(): string {
  return resolve(__dirname, '..', '..', 'proto', 'source.proto');
}

/** The OpenAPI 3.0 document for the HTTP form, as a plain object. */
export function buildOpenApiDocument(): Record<string, unknown> {
  const registry = new OpenAPIRegistry();
  // Register every named message first so each appears under components.schemas once, in
  // the contract's order, and every route references it by name.
  // zod-to-openapi's own typings bind to a different Zod major in this pnpm layout; the
  // schemas are Zod 3 and the library speaks Zod 3, so the cast is a typing seam only.
  for (const [name, schema] of Object.entries(SOURCE_PROTOCOL_MESSAGES)) {
    registry.register(name, schema as never);
  }
  registry.registerComponent('securitySchemes', 'bearer', {
    type: 'http',
    scheme: 'bearer',
    description: 'Authorization: Bearer <token>, the token stored on the Landfall connection.',
  });
  for (const route of SOURCE_PROTOCOL_ROUTES) {
    registry.registerPath({
      method: route.method.toLowerCase() as 'get' | 'post',
      path: route.path,
      operationId: route.rpc,
      summary: route.summary,
      security: [{ bearer: [] }],
      ...(route.request
        ? { request: { body: { required: true, content: { 'application/json': { schema: route.request as never } } } } }
        : {}),
      responses: {
        200: { description: route.responseName, content: { 'application/json': { schema: route.response as never } } },
        401: { description: 'Credentials rejected (Landfall records a partial result with error "credentials rejected").' },
        403: { description: 'Credentials rejected (as 401).' },
        ...(route.rpc === 'Invoke' ? { 404: { description: 'Unknown operation (Landfall records a partial result).' } } : {}),
      },
    });
  }
  const generator = new OpenApiGeneratorV3(registry.definitions);
  const document = generator.generateDocument({
    openapi: '3.0.3',
    info: {
      title: 'Landfall Source Protocol',
      version: `${SOURCE_PROTOCOL_VERSION}.0.0`,
      description:
        'The HTTP form of the Landfall Source Protocol: what a hosted data source implements so a Landfall organization can connect it by URL. Generated from libs/signals/src/protocol/schema.ts; do not edit.',
    },
    servers: [{ url: 'https://{host}', variables: { host: { default: 'source.example.com' } } }],
  });
  return document as unknown as Record<string, unknown>;
}

function yamlKey(key: string): string {
  return /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(key) ? key : JSON.stringify(key);
}

function yamlScalar(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return JSON.stringify(String(value));
}

/** Keys whose order carries meaning and is therefore kept as built rather than sorted. */
const ORDERED_KEYS = new Set(['paths', 'schemas', 'properties', 'required', 'enum']);

function sortedEntries(record: Record<string, unknown>, keepOrder: boolean): Array<[string, unknown]> {
  const entries = Object.entries(record).filter(([, v]) => v !== undefined);
  return keepOrder ? entries : entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

function emit(value: unknown, indent: number, keepOrder: boolean, lines: string[]): void {
  const pad = ' '.repeat(indent);
  if (Array.isArray(value)) {
    if (value.length === 0) {
      lines[lines.length - 1] += ' []';
      return;
    }
    for (const item of value) {
      if (item !== null && typeof item === 'object') {
        lines.push(`${pad}-`);
        emit(item, indent + 2, keepOrder, lines);
      } else {
        lines.push(`${pad}- ${yamlScalar(item)}`);
      }
    }
    return;
  }
  if (value !== null && typeof value === 'object') {
    const entries = sortedEntries(value as Record<string, unknown>, keepOrder);
    if (entries.length === 0) {
      lines[lines.length - 1] += ' {}';
      return;
    }
    for (const [key, child] of entries) {
      const childKeepsOrder = ORDERED_KEYS.has(key) || (keepOrder && key === 'schemas');
      if (child !== null && typeof child === 'object') {
        lines.push(`${pad}${yamlKey(key)}:`);
        emit(child, indent + 2, childKeepsOrder, lines);
      } else {
        lines.push(`${pad}${yamlKey(key)}: ${yamlScalar(child)}`);
      }
    }
    return;
  }
  lines.push(`${pad}${yamlScalar(value)}`);
}

/** Deterministic YAML for the document (JSON-compatible subset, every string quoted). */
export function renderOpenApiYaml(document: Record<string, unknown>): string {
  const lines: string[] = [
    '# source-protocol.openapi.yaml, 20260906-204144-data-source-sdk.',
    '# Generated by libs/signals/scripts/gen-protocol.mjs from libs/signals/src/protocol/schema.ts; do not edit.',
    '# Regenerate with: pnpm nx run signals:gen-protocol',
  ];
  emit(document, 0, false, lines);
  return `${lines.join('\n')}\n`;
}

/** The protobufjs JSON descriptor of `proto/source.proto` (what `fromJSON()` loads at runtime). */
export function buildProtoDescriptor(protoSource = readFileSync(resolveSourceProtoPath(), 'utf8')): INamespace {
  const parsed = parseProto(protoSource, { keepCase: true });
  parsed.root.resolveAll();
  return parsed.root.toJSON() as INamespace;
}

/** The TypeScript module text that embeds the descriptor as a const. */
export function renderProtoDescriptorModule(descriptor: INamespace): string {
  const json = JSON.stringify(descriptor, null, 2);
  return [
    '// source-proto.json.ts, 20260906-204144-data-source-sdk.',
    '// Generated by libs/signals/scripts/gen-protocol.mjs from libs/signals/proto/source.proto; do not edit.',
    '// Regenerate with: pnpm nx run signals:gen-protocol',
    '//',
    '// The protobufjs JSON descriptor the gRPC client and the reference server load with',
    "// @grpc/proto-loader's fromJSON(), so the .proto file itself is never read at runtime.",
    '',
    '/** The `root.toJSON()` descriptor of proto/source.proto. */',
    `export const SOURCE_PROTO_JSON = ${json} as const;`,
    '',
  ].join('\n');
}
