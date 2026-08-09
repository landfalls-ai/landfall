// Barrel for the source-plugin contract (feature 002, US2) and the concrete
// read-only plugins.
export * from './plugin';
export {
  CloudWatchPlugin,
  type AwsPluginConfig,
} from './cloudwatch/cloudwatch.plugin';
export {
  DatadogPlugin,
  type DatadogPluginConfig,
} from './datadog/datadog.plugin';
export {
  CoralogixPlugin,
  type CoralogixPluginConfig,
} from './coralogix/coralogix.plugin';
