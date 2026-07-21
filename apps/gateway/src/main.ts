// gateway — Phase 1 scaffold. Implemented in Foundational tasks (see specs/001-base-infrastructure/tasks.md).
// Health, config, auth, and observability are wired in Foundational tasks.
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  await app.listen(process.env.PORT ?? 3000);
}

bootstrap();
