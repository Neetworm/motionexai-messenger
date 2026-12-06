import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { HARD_MAX } from './file-validation';

/** Private, server-only bucket. No public object URLs or browser credentials. */
@Injectable()
export class ObjectStorage implements OnModuleDestroy {
  private client?: S3Client;
  private bucket?: string;
  private config() {
    if (!this.client) {
      const { FILE_S3_ENDPOINT, FILE_S3_ACCESS_KEY, FILE_S3_SECRET_KEY, FILE_S3_BUCKET } = process.env;
      if (!FILE_S3_ENDPOINT || !FILE_S3_ACCESS_KEY || !FILE_S3_SECRET_KEY || !FILE_S3_BUCKET) throw new Error('File storage not configured');
      this.client = new S3Client({ endpoint: FILE_S3_ENDPOINT, region: process.env.FILE_S3_REGION || 'us-east-1', forcePathStyle: true, credentials: { accessKeyId: FILE_S3_ACCESS_KEY, secretAccessKey: FILE_S3_SECRET_KEY }, maxAttempts: 1, requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED' });
      this.bucket = FILE_S3_BUCKET;
    }
    return { client: this.client, bucket: this.bucket! };
  }
  async put(key: string, bytes: Buffer) {
    const {client,bucket}=this.config();
    await client.send(new PutObjectCommand({Bucket:bucket,Key:key,Body:bytes,ContentLength:bytes.length,ContentType:'application/octet-stream'}), {abortSignal:AbortSignal.timeout(30000)});
  }
  async get(key: string, expectedSize: number): Promise<Buffer> {
    const {client,bucket}=this.config(); const signal=AbortSignal.timeout(30000);
    const r=await client.send(new GetObjectCommand({Bucket:bucket,Key:key}), {abortSignal:signal});
    if (!r.Body || r.ContentLength !== expectedSize || expectedSize>HARD_MAX) { (r.Body as {destroy?:()=>void}|undefined)?.destroy?.(); throw new Error('Stored object size mismatch'); }
    const stream=r.Body as unknown as AsyncIterable<Uint8Array> & { destroy: (error?:Error)=>void };
    const chunks:Buffer[]=[];let size=0;
    const abort=()=>stream.destroy(new Error('Storage read timed out'));
    signal.addEventListener('abort',abort,{once:true}); if(signal.aborted) abort();
    try { for await (const chunk of stream) {size+=chunk.byteLength;if(size>expectedSize) {stream.destroy();throw new Error('Stored object size mismatch');}chunks.push(Buffer.from(chunk));} }
    finally {signal.removeEventListener('abort',abort);}
    if(size!==expectedSize) throw new Error('Stored object size mismatch');
    return Buffer.concat(chunks,size);
  }
  async remove(key: string) {const {client,bucket}=this.config();await client.send(new DeleteObjectCommand({Bucket:bucket,Key:key}), {abortSignal:AbortSignal.timeout(30000)});}
  onModuleDestroy(){this.client?.destroy();}
}
