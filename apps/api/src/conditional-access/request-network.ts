import {resolveClientIp,sanitizeUserAgent,trustedProxyCidrs,type Cidr,type ClientNetwork} from './ip-policy';
let trusted:readonly Cidr[]|undefined;
export function validateTrustedProxyConfiguration(){trusted=trustedProxyCidrs(process.env.ACCESS_TRUSTED_PROXY_CIDRS);}
/** Only server socket and headers, never Express req.ip or client payload. */
export function requestNetwork(req:{socket?:{remoteAddress?:string|null};headers?:Record<string,unknown>}):ClientNetwork{
 if(!trusted)validateTrustedProxyConfiguration();return {ip:resolveClientIp(req.socket?.remoteAddress,req.headers?.['x-forwarded-for'],trusted!),userAgent:sanitizeUserAgent(req.headers?.['user-agent'])};
}
