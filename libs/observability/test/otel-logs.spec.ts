// The OTel log bridge and the resource/instrumentation choices in telemetry.ts.
//
// The structured logger writes its JSON line to stdout as before AND emits the same record
// through the OTel Logs API. These specs register a real SDK `LoggerProvider` with an
// in-memory exporter (what `NodeSDK` does in production with the OTLP exporter) and a real
// tracer, and read back what would have left the process.
import { context, trace } from '@opentelemetry/api';
import { logs, SeverityNumber } from '@opentelemetry/api-logs';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { detectResources, envDetector, resourceFromAttributes } from '@opentelemetry/resources';
import { InMemoryLogRecordExporter, LoggerProvider, SimpleLogRecordProcessor } from '@opentelemetry/sdk-logs';
import { BasicTracerProvider } from '@opentelemetry/sdk-trace-base';
import { OTEL_LOGGER_NAME, StructuredLogger } from '../src/logging/structured-logger';
import {
  autoInstrumentationConfig,
  baseResourceAttributes,
  logRecordProcessorsFor,
  prismaInstrumentationConfig,
  SERVICE_NAMESPACE,
} from '../src/telemetry';

describe('StructuredLogger → OTel logs', () => {
  const exporter = new InMemoryLogRecordExporter();
  let provider: LoggerProvider;
  let contextManager: AsyncLocalStorageContextManager;
  let stdout: jest.SpyInstance;
  let stderr: jest.SpyInstance;

  beforeAll(() => {
    contextManager = new AsyncLocalStorageContextManager().enable();
    context.setGlobalContextManager(contextManager);
    provider = new LoggerProvider({ processors: [new SimpleLogRecordProcessor({ exporter })] });
    logs.setGlobalLoggerProvider(provider);
  });

  afterAll(async () => {
    await provider.shutdown();
    logs.disable();
    contextManager.disable();
  });

  beforeEach(() => {
    exporter.reset();
    stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    stdout.mockRestore();
    stderr.mockRestore();
  });

  it('emits one record per line, with severity, body, the context and the details', () => {
    new StructuredLogger('TriggersService').warn('remote trigger refused', { connectionId: 'c1' });

    const [record] = exporter.getFinishedLogRecords();
    expect(exporter.getFinishedLogRecords()).toHaveLength(1);
    expect(record.instrumentationScope.name).toBe(OTEL_LOGGER_NAME);
    expect(record.severityNumber).toBe(SeverityNumber.WARN);
    expect(record.severityText).toBe('WARN');
    expect(record.body).toBe('remote trigger refused');
    expect(record.attributes).toEqual({ 'log.context': 'TriggersService', details: '{"connectionId":"c1"}' });
  });

  it('keeps the stdout line unchanged (stdout for log/warn, stderr for error)', () => {
    const logger = new StructuredLogger('Ctx');
    logger.log('hello');
    logger.error('broken', 'Error: broken\n    at x', 'Ctx');

    const out = JSON.parse(String(stdout.mock.calls[0][0]));
    expect(out).toMatchObject({ level: 'log', message: 'hello', context: 'Ctx' });
    const err = JSON.parse(String(stderr.mock.calls[0][0]));
    expect(err).toMatchObject({ level: 'error', message: 'broken', details: 'Error: broken\n    at x' });
    expect(exporter.getFinishedLogRecords().map((r) => r.severityText)).toEqual(['INFO', 'ERROR']);
    expect(exporter.getFinishedLogRecords()[1].attributes['details']).toBe('Error: broken\n    at x');
  });

  it('maps every Nest level to an OTel severity', () => {
    const logger = new StructuredLogger();
    logger.verbose('v');
    logger.debug('d');
    logger.log('l');
    logger.warn('w');
    logger.error('e');
    logger.fatal('f');
    expect(exporter.getFinishedLogRecords().map((r) => r.severityNumber)).toEqual([
      SeverityNumber.TRACE,
      SeverityNumber.DEBUG,
      SeverityNumber.INFO,
      SeverityNumber.WARN,
      SeverityNumber.ERROR,
      SeverityNumber.FATAL,
    ]);
  });

  it('carries the active span’s trace and span ids, the same ones the JSON line has', () => {
    const tracer = new BasicTracerProvider().getTracer('test');
    const span = tracer.startSpan('request');
    context.with(trace.setSpan(context.active(), span), () => {
      new StructuredLogger('Req').log('inside a request');
    });
    span.end();

    const [record] = exporter.getFinishedLogRecords();
    expect(record.spanContext?.traceId).toBe(span.spanContext().traceId);
    expect(record.spanContext?.spanId).toBe(span.spanContext().spanId);
    const line = JSON.parse(String(stdout.mock.calls[0][0]));
    expect(line.traceId).toBe(span.spanContext().traceId);
  });

  it('never throws when the OTel side does', () => {
    const getLogger = jest.spyOn(logs, 'getLogger').mockImplementation(() => {
      throw new Error('provider exploded');
    });
    try {
      expect(() => new StructuredLogger('X').log('still logged')).not.toThrow();
      expect(stdout).toHaveBeenCalledTimes(1);
    } finally {
      getLogger.mockRestore();
    }
  });
});

describe('telemetry.ts choices', () => {
  const saved = process.env.OTEL_RESOURCE_ATTRIBUTES;
  afterEach(() => {
    if (saved === undefined) delete process.env.OTEL_RESOURCE_ATTRIBUTES;
    else process.env.OTEL_RESOURCE_ATTRIBUTES = saved;
  });

  it('names the service and the landfall namespace', () => {
    expect(baseResourceAttributes('core-api')).toEqual({ 'service.name': 'core-api', 'service.namespace': 'landfall' });
    expect(SERVICE_NAMESPACE).toBe('landfall');
  });

  // NodeSDK merges the env detector's resource over the one passed in (sdk-node's start()).
  it('lets OTEL_RESOURCE_ATTRIBUTES add attributes and override the namespace', () => {
    process.env.OTEL_RESOURCE_ATTRIBUTES = 'deployment.environment=local,service.namespace=elsewhere';
    const merged = resourceFromAttributes(baseResourceAttributes('core-api')).merge(
      detectResources({ detectors: [envDetector] }),
    );
    expect(merged.attributes).toMatchObject({
      'service.name': 'core-api',
      'service.namespace': 'elsewhere',
      'deployment.environment': 'local',
    });

    delete process.env.OTEL_RESOURCE_ATTRIBUTES;
    const plain = resourceFromAttributes(baseResourceAttributes('core-api')).merge(
      detectResources({ detectors: [envDetector] }),
    );
    expect(plain.attributes['service.namespace']).toBe('landfall');
  });

  it('builds no log processor for none, and one batching OTLP processor for otlp', async () => {
    expect(logRecordProcessorsFor('none', 'http://127.0.0.1:4318')).toEqual([]);
    const processors = logRecordProcessorsFor('otlp', 'http://127.0.0.1:4318/');
    expect(processors).toHaveLength(1);
    expect(processors[0].constructor.name).toBe('BatchLogRecordProcessor');
    await Promise.all(processors.map((p) => p.shutdown()));
  });

  it('stops tracing Express middleware layers and nothing else', () => {
    expect(autoInstrumentationConfig()).toEqual({
      '@opentelemetry/instrumentation-express': { ignoreLayersType: ['middleware'] },
    });
  });

  it('keeps Prisma operation, transaction and query spans, not its serialization ones', () => {
    const { ignoreSpanTypes } = prismaInstrumentationConfig();
    expect(ignoreSpanTypes).toContain('prisma:engine:serialize');
    for (const kept of ['prisma:client:operation', 'prisma:client:transaction', 'prisma:engine:db_query', 'prisma:engine:query']) {
      expect(ignoreSpanTypes).not.toContain(kept);
    }
  });
});
