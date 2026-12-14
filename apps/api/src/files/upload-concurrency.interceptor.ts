import { HttpException, HttpStatus, Injectable, NestInterceptor } from '@nestjs/common';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { finalize } from 'rxjs';

const DEFAULT_MAX_CONCURRENT_UPLOADS = 4;
const ABSOLUTE_MAX_CONCURRENT_UPLOADS = 16;

export function maxConcurrentUploads(value = process.env.FILE_MAX_CONCURRENT_UPLOADS): number {
  if (value === undefined) return DEFAULT_MAX_CONCURRENT_UPLOADS;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > ABSOLUTE_MAX_CONCURRENT_UPLOADS) {
    throw new Error(`FILE_MAX_CONCURRENT_UPLOADS must be an integer from 1 to ${ABSOLUTE_MAX_CONCURRENT_UPLOADS}`);
  }
  return parsed;
}

/** Runs outside Multer's memory interceptor, so rejected excess requests never buffer file bodies. */
@Injectable()
export class UploadConcurrencyInterceptor implements NestInterceptor {
  private readonly limit = maxConcurrentUploads();
  private active = 0;

  intercept(_context: ExecutionContext, next: CallHandler) {
    if (this.active >= this.limit) throw new HttpException('Too many uploads are already in progress', HttpStatus.TOO_MANY_REQUESTS);
    this.active += 1;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      this.active = Math.max(0, this.active - 1);
    };
    try { return next.handle().pipe(finalize(release)); }
    catch (error) { release(); throw error; }
  }
}
