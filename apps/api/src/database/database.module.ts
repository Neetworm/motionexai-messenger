import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';

/**
 * Database module — provides the centralized Prisma client.
 *
 * Marked @Global so `PrismaService` can be injected by any feature module
 * without re-importing DatabaseModule. All tenant-scoped database work must go
 * through PrismaService (including its transactionWithTenant helper) so the
 * tenant context is always established transaction-locally.
 */
@Global()
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class DatabaseModule {}
