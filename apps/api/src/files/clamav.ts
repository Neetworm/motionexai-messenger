import { createConnection } from 'node:net';
/** clamd INSTREAM: scan exactly the bytes that were written to private storage. */
export function scanBytes(bytes: Buffer, host = process.env.CLAMAV_HOST || '127.0.0.1', port = Number(process.env.CLAMAV_PORT || 3310), timeoutMs = 30000): Promise<'clean' | 'infected'> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host, port });
    let response = Buffer.alloc(0), done = false;
    const finish = (result?: 'clean' | 'infected') => {
      if (done) return; done = true; clearTimeout(timer); socket.destroy();
      if (result) resolve(result); else reject(new Error('Malware scanner unavailable or returned an invalid result'));
    };
    const timer = setTimeout(() => finish(), timeoutMs);
    socket.on('error', () => finish()); socket.on('close', () => finish());
    socket.on('data', chunk => {
      response = Buffer.concat([response, typeof chunk === 'string' ? Buffer.from(chunk) : chunk]);
      if (response.length > 4096) { finish(); return; }
      const end = response.indexOf(0);
      if (end < 0) return;
      const text = response.subarray(0, end).toString('utf8');
      if (text === 'stream: OK') finish('clean');
      else if (/^stream: [^\r\n]+ FOUND$/.test(text)) finish('infected');
      else finish();
    });
    socket.once('connect', () => {
      socket.write('zINSTREAM\0');
      for (let offset=0; offset<bytes.length; offset+=65536) {
        const chunk=bytes.subarray(offset,offset+65536); const size=Buffer.alloc(4); size.writeUInt32BE(chunk.length);
        socket.write(size); socket.write(chunk);
      }
      socket.write(Buffer.alloc(4));
    });
  });
}
