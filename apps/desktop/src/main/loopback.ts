import { createServer } from 'node:http';
import { CALLBACK_PORT, parseCallback, type LoginResult } from '../shared/policy';
export interface LoopbackOptions { path:string; state:string; issuer?:string; signal:AbortSignal; open:(port:number)=>Promise<void>; port?:number; timeoutMs?:number }
/** Local one-shot callback. Invalid requests never consume the valid state. */
export function receiveCallback(options:LoopbackOptions): Promise<LoginResult | {state:string}> {
  return new Promise((resolve,reject)=>{
    let settled=false; let port=options.port ?? CALLBACK_PORT;
    const server=createServer({maxHeaderSize:8192},(req,res)=>{
      res.setHeader('Cache-Control','no-store'); res.setHeader('Referrer-Policy','no-referrer'); res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'"); res.setHeader('Content-Type','text/plain; charset=utf-8'); res.setHeader('Connection','close');
      if(settled || req.method!=='GET' || req.headers.host!==`127.0.0.1:${port}` || !req.url){res.writeHead(400).end('Invalid callback.');return;}
      try { const result=parseCallback(req.url,options.path,options.state,options.issuer,port); if(!result){res.writeHead(400).end('Invalid callback.');return;} res.end('MotionexAI request completed. You may close this tab.'); finish(undefined,result); }
      catch {res.writeHead(400).end('Sign-in or sign-out declined. Return to MotionexAI.');finish(new Error('Identity provider declined the request'));}
    });
    server.requestTimeout=5000; server.headersTimeout=5000; server.maxConnections=16;
    const abort=()=>finish(new Error('Desktop authentication cancelled'));
    const timeout=setTimeout(()=>finish(new Error('Desktop authentication timed out')),options.timeoutMs??180000);
    function finish(error?:Error,result?:LoginResult|{state:string}) { if(settled)return;settled=true;clearTimeout(timeout);options.signal.removeEventListener('abort',abort);server.close();server.closeIdleConnections(); if(error){server.closeAllConnections();reject(error);}else if(result)resolve(result); }
    options.signal.addEventListener('abort',abort,{once:true});
    server.once('error',()=>finish(new Error('Desktop authentication callback port unavailable')));
    if(options.signal.aborted){abort();return;}
    server.listen(port,'127.0.0.1',()=>{if(settled){server.close();return;} const address=server.address(); if(typeof address==='object'&&address)port=address.port; void options.open(port).catch(()=>finish(new Error('Could not open system browser')));});
  });
}
