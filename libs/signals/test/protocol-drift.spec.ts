// protocol-drift.spec.ts, 20260906-204144-data-source-sdk (research R5, T051): the three
// forms of the Landfall Source Protocol cannot drift apart.
//   1. The committed OpenAPI document equals what the Zod schema renders today.
//   2. The committed JSON descriptor equals what parsing source.proto yields today.
//   3. Every rpc in the proto is a route in the schema, its request/response messages carry
//      exactly the fields the Zod schemas carry (snake_case to camelCase, `*_json` carrying
//      the free-form field of the same name), and every named message in the schema that
//      travels over gRPC has a proto twin.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import {
  buildOpenApiDocument,
  buildProtoDescriptor,
  renderOpenApiYaml,
  renderProtoDescriptorModule,
  resolveSourceProtoPath,
} from '../src/protocol/generate';
import { SOURCE_PROTOCOL_MESSAGES, SOURCE_PROTOCOL_ROUTES } from '../src/protocol/schema';
import { SOURCE_PROTO_JSON } from '../src/protocol/source-proto.json';

const LIB_ROOT = resolve(__dirname, '..');

interface ProtoField {
  type: string;
  id: number;
  rule?: string;
  keyType?: string;
}
interface ProtoType {
  fields?: Record<string, ProtoField>;
  methods?: Record<string, { requestType: string; responseType: string }>;
  oneofs?: Record<string, { oneof: string[] }>;
}

function protoTypes(): Record<string, ProtoType> {
  const descriptor = SOURCE_PROTO_JSON as unknown as { nested: { landfall: { nested: { source: { nested: { v1: { nested: Record<string, ProtoType> } } } } } } };
  return descriptor.nested.landfall.nested.source.nested.v1.nested;
}

function camel(snake: string): string {
  return snake.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase());
}

/** The Zod field the proto field carries: `params_json` is `params`, `from_ms` is `fromMs`. */
function zodFieldFor(protoField: string): string {
  return camel(protoField.replace(/_json$/, ''));
}

function zodObjectKeys(schema: z.ZodTypeAny): string[] {
  const inner = schema instanceof z.ZodEffects ? schema.innerType() : schema;
  if (!(inner instanceof z.ZodObject)) throw new Error('expected a ZodObject');
  return Object.keys((inner as z.ZodObject<z.ZodRawShape>).shape);
}

/**
 * Whether the Zod field is optional on the wire. `z.unknown()` reports optional (it accepts
 * undefined) but is a required slot carrying any JSON value, so it counts as required, which
 * is what its proto twin (`raw_json`, always present) says.
 */
function zodFieldOptional(schema: z.ZodTypeAny, key: string): boolean {
  const inner = schema instanceof z.ZodEffects ? schema.innerType() : schema;
  const field = (inner as z.ZodObject<z.ZodRawShape>).shape[key];
  if (field instanceof z.ZodUnknown) return false;
  return field.isOptional();
}

describe('Landfall Source Protocol drift (20260906-204144-data-source-sdk)', () => {
  it('the committed OpenAPI document equals a fresh render of the schema', () => {
    const committed = readFileSync(resolve(LIB_ROOT, 'protocol/source-protocol.openapi.yaml'), 'utf8');
    expect(committed).toBe(renderOpenApiYaml(buildOpenApiDocument()));
  });

  it('the committed JSON descriptor equals a fresh parse of source.proto', () => {
    const committed = readFileSync(resolve(LIB_ROOT, 'src/protocol/source-proto.json.ts'), 'utf8');
    const fresh = buildProtoDescriptor(readFileSync(resolveSourceProtoPath(), 'utf8'));
    expect(committed).toBe(renderProtoDescriptorModule(fresh));
    expect(SOURCE_PROTO_JSON).toEqual(fresh);
  });

  it('every rpc is a schema route with the same request and response messages', () => {
    const service = protoTypes()['Source'];
    expect(service.methods).toBeDefined();
    const rpcs = Object.keys(service.methods!);
    expect(rpcs).toEqual(SOURCE_PROTOCOL_ROUTES.map((r) => r.rpc));
    for (const route of SOURCE_PROTOCOL_ROUTES) {
      const method = service.methods![route.rpc];
      expect(method.responseType).toBe(route.responseName);
      expect(method.requestType).toBe(route.requestName ?? 'Empty');
    }
  });

  it('every proto message field exists in the Zod schema of the same name, with the same optionality', () => {
    const types = protoTypes();
    const skipped = new Set(['Empty', 'Source']);
    for (const [name, type] of Object.entries(types)) {
      if (skipped.has(name)) continue;
      const schema = SOURCE_PROTOCOL_MESSAGES[name];
      expect(schema).toBeDefined();
      const zodKeys = zodObjectKeys(schema);
      const protoKeys = Object.keys(type.fields ?? {}).map(zodFieldFor);
      expect(new Set(protoKeys)).toEqual(new Set(zodKeys));
      const optionalInProto = new Set(Object.values(type.oneofs ?? {}).flatMap((o) => o.oneof).map(zodFieldFor));
      for (const key of zodKeys) {
        expect({ message: name, field: key, optional: optionalInProto.has(key) }).toEqual({ message: name, field: key, optional: zodFieldOptional(schema, key) });
      }
    }
  });

  it('every Zod message that travels over gRPC has a proto twin (only the HTTP-only trigger payload is exempt)', () => {
    const types = protoTypes();
    const httpOnly = new Set(['SourceTriggerPayload', 'RawSeriesPoint', 'RawSeries', 'LogEntry']);
    for (const name of Object.keys(SOURCE_PROTOCOL_MESSAGES)) {
      if (httpOnly.has(name)) continue;
      expect(types[name]).toBeDefined();
    }
  });

  it('the OpenAPI document carries every route and every named component', () => {
    const doc = buildOpenApiDocument() as { paths: Record<string, Record<string, unknown>>; components: { schemas: Record<string, unknown> } };
    for (const route of SOURCE_PROTOCOL_ROUTES) {
      expect(doc.paths[route.path]?.[route.method.toLowerCase()]).toBeDefined();
    }
    for (const name of Object.keys(SOURCE_PROTOCOL_MESSAGES)) {
      expect(doc.components.schemas[name]).toBeDefined();
    }
  });
});
