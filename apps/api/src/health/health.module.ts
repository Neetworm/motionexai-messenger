import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';

/** Health module — exposes liveness/readiness for the API. */
@Module({
  controllers: [HealthController],
})
export class HealthModule {}
