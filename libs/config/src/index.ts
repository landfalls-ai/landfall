// @landfall/config — validated environment configuration for the Landfall monorepo.
export { AppConfigService } from './app-config.service';
export { AppConfigModule } from './app-config.module';
export { configSchema, validate, type AppConfig } from './config.schema';
export { validatedFlag } from './validate-flag';
export { assertNotProduction, NotProductionError } from './not-production';
export { resolveModelProviderName, MODEL_PROVIDER_NAMES, type ModelProviderName } from './model-provider-name';
export type { BackgroundRole } from './app-config.service';
