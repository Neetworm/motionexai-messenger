import { describe, expect, it } from 'vitest';
import { lastValueFrom, Observable } from 'rxjs';
import { HttpException } from '@nestjs/common';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { UploadConcurrencyInterceptor } from '../upload-concurrency.interceptor';

const context = {} as ExecutionContext;
const delayed = (ms: number): CallHandler => ({ handle: () => new Observable<number>(subscriber => {
  const timer = setTimeout(() => { subscriber.next(1); subscriber.complete(); }, ms);
  return () => clearTimeout(timer);
}) });

describe('UploadConcurrencyInterceptor', () => {
  it('rejects excess uploads before the Multer body handler and releases slots after completion', async () => {
    const limiter = new UploadConcurrencyInterceptor();
    const work = Array.from({ length: 4 }, () => lastValueFrom(limiter.intercept(context, delayed(20))));
    let rejected: unknown;
    try { limiter.intercept(context, delayed(1)); } catch (error) { rejected = error; }
    expect(rejected).toBeInstanceOf(HttpException);
    expect((rejected as HttpException).getStatus()).toBe(429);
    await Promise.all(work);
    await expect(lastValueFrom(limiter.intercept(context, delayed(1)))).resolves.toBe(1);
  });
});
