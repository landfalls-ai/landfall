// billing — service entrypoint.
//
// ⚠️ Deliberately NOT wired to @landfall/observability's structured logger, unlike core-api,
// gateway and sandbox-worker. This is the one service that does not already depend on that
// library, and adding it is not the one-line change it appears to be:
//
//   - The barrel (`libs/observability/src/index.ts`) exports HealthModule first, which pulls
//     in @nestjs/terminus, and its audit module reaches @landfall/persistence and then
//     @prisma/client. Importing anything from the barrel drags in all of it.
//   - billing.Dockerfile has no `prisma generate` step (the only one of the four without it,
//     precisely because nothing here needed generated types), so the build fails with a wall
//     of "Module '@landfall/persistence' has no exported member 'Prisma'".
//   - Adding that step gets the builder stage green but not the runtime: webpack's
//     `generatePackageJson` under-reports these transitive dependencies — they arrive through
//     @landfall/* workspace libs that do not declare them — so the emitted package.json omits
//     @nestjs/terminus and @prisma/client while main.js still requires them. The container
//     then dies at startup with MODULE_NOT_FOUND.
//   - Worse, none of that was visible for a while: Docker replayed a cached builder layer
//     from before the change, so `docker build` kept producing an image that silently lacked
//     the new code while Terraform reported success on every apply. It only surfaced under
//     --no-cache.
//
// Doing this properly means either declaring the real dependencies on libs/observability and
// libs/persistence (so generatePackageJson can see them), or giving the library a secondary
// entry point that exposes only the logger and telemetry — both of which are workspace-wide
// packaging changes, not a billing change. Until then billing keeps Nest's default logger:
// its CloudWatch log group still collects, the lines just are not JSON and carry no traceId.
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  await app.listen(process.env.PORT ?? 3002);
}

bootstrap();
