import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { it } from 'vitest';
import { HARD_MAX, maxBytes, safeName, storageKey, validateFile, digest } from '../file-validation';
import { scanBytes } from '../clamav';
const tenant='00000000-0000-4000-8000-000000000001', id='00000000-0000-4000-8000-000000000002';
it('validates size, UTF-8, digest and supported signatures',()=>{
  const b=Buffer.from('Hello workspace');assert.deepEqual(validateFile('hello.txt',b,'text/plain',HARD_MAX),{name:'hello.txt',size:b.length,mediaType:'text/plain',sha256:digest(b)});
  assert.equal(validateFile('test.pdf',Buffer.from('%PDF-1.7\n%%EOF\n'),'application/pdf',HARD_MAX).mediaType,'application/pdf');
  assert.equal(validateFile('test.jpeg',Buffer.from([255,216,255,217]),'image/jpeg',HARD_MAX).mediaType,'image/jpeg');
  assert.throws(()=>validateFile('test.png',b,'image/png',HARD_MAX));assert.throws(()=>validateFile('test.txt',Buffer.from([0xff]),'text/plain',HARD_MAX));
});
it('rejects unsupported content, executable filenames, traversal and control characters',()=>{
  for(const n of ['../secret.txt','..\\secret.txt','a/b.txt','a\n.txt','a\u202e.txt','a\ud800.txt','CON.txt','file.txt.',' file.txt'])assert.throws(()=>safeName(n));
  assert.throws(()=>validateFile('a.exe',Buffer.from('text'),'application/octet-stream',HARD_MAX));
  assert.throws(()=>validateFile('a.txt',Buffer.from('text'),'image/png',HARD_MAX));
  assert.throws(()=>validateFile('a.txt',Buffer.alloc(0),'text/plain',HARD_MAX));
  assert.throws(()=>validateFile('a.txt',Buffer.from('text'),'text/plain',2));
});
it('enforces configured limits and immutable tenant/id storage keys',()=>{
  assert.equal(maxBytes('1024'),1024);for(const n of ['0','abc','10485761','1.2'])assert.throws(()=>maxBytes(n));
  assert.equal(storageKey(tenant,id),`tenants/${tenant}/files/${id}`);assert.throws(()=>storageKey(tenant,'../elsewhere'));
});
/** Real loopback TCP; fake scanner replies exercise the actual clamd wire protocol. */
async function withScanner(reply:string|null,fn:(port:number)=>Promise<void>){
  const sockets=new Set<import('node:net').Socket>();let received=Buffer.alloc(0);let responded=false;
  const server=createServer(s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));s.on('data',b=>{received=Buffer.concat([received,typeof b==='string'?Buffer.from(b):b]);const marker=Buffer.from('zINSTREAM\0');if(received.length<marker.length||responded)return;let at=marker.length;for(;;){if(received.length<at+4)return;const size=received.readUInt32BE(at);at+=4;if(size===0){responded=true;if(reply!==null){const bytes=Buffer.from(reply+'\0');s.write(bytes.subarray(0,5));s.end(bytes.subarray(5));}return;}if(received.length<at+size)return;at+=size;}});});
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  try{await fn((server.address() as {port:number}).port);return received;}finally{for(const s of sockets)s.destroy();await new Promise<void>(r=>server.close(()=>r()));}
}
it('streams exact binary bytes in length-prefixed chunks and accepts only explicit clean result',async()=>{
  const bytes=Buffer.alloc(70000,0xab);const wire=await withScanner('stream: OK',async port=>assert.equal(await scanBytes(bytes,'127.0.0.1',port,1000),'clean'));
  assert.equal(wire.subarray(0,10).toString(),'zINSTREAM\0');let pos=10;const chunks:Buffer[]=[];while(pos+4<=wire.length){const length=wire.readUInt32BE(pos);pos+=4;if(!length)break;chunks.push(wire.subarray(pos,pos+length));pos+=length;}assert.deepEqual(Buffer.concat(chunks),bytes);assert.equal(pos,wire.length);
});
it('rejects scanner errors, malformed success, timeout and recognizes malware rejection',async()=>{
  await withScanner('stream: Test-Signature FOUND',async p=>assert.equal(await scanBytes(Buffer.from('sample'),'127.0.0.1',p,1000),'infected'));
  for(const response of ['stream: size limit exceeded. ERROR','OK','stream: OK extra',null])await withScanner(response,async p=>{await assert.rejects(scanBytes(Buffer.from('sample'),'127.0.0.1',p,100));});
});
