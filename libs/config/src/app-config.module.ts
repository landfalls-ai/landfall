import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppConfigService } from './app-config.service';
import { validate } from './config.schema';

/**
 * Global configuration module.
 *
 * `forRoot()` wires `@nestjs/config` with zod-based validation of `process.env`
 * and exposes {@link AppConfigService} application-wide.
 */
@Global()
@Module({})
export class AppConfigModule {
  static forRoot() {
    return {
      module: AppConfigModule,
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          validate,
        }),
      ],
      providers: [AppConfigService],
      exports: [AppConfigService],
    };
  }
}
