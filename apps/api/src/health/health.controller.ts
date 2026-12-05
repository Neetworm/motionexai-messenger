import { Controller, Get } from '@nestjs/common';
import { HttpStatus, type ApiErrorBody } from '@motionexai/contracts';

/** Health endpoint used by load balancers, Docker and the desktop shell. */
@Controller('health')
export class HealthController {
  @Get()
  check(): { status: 'ok'; uptime: number } {
    return { status: 'ok', uptime: process.uptime() };
  }
}

/** Re-exported for clarity when the controller is wired with a prefix. */
export const HEALTH_PATH = 'health';
export const HEALTH_STATUS = HttpStatus.OK;
export type HealthError = ApiErrorBody;
