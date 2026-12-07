import {isIP} from 'node:net';
import type {UpdateAccessPolicyRequest} from '@motionexai/contracts';
export interface Address { family:4|6; value:bigint; text:string; }
export interface Cidr { family:4|6; network:bigint; prefix:number; text:string; }
export interface ClientNetwork { ip:string|null; userAgent:string|null; }
const bits=(family:4|6)=>family===4?32:128;
function v4Value(ip:string){return ip.split('.').reduce((n,s)=>(n<<8n)+BigInt(s),0n);}
function textFor(family:4|6,value:bigint){return family===4?[24n,16n,8n,0n].map(n=>String(Number((value>>n)&255n))).join('.'):[112n,96n,80n,64n,48n,32n,16n,0n].map(n=>((value>>n)&65535n).toString(16)).join(':');}
export function parseAddress(raw:unknown):Address {
 if(typeof raw!=='string'||raw.length>45||raw!==raw.trim()||raw.includes('%'))throw Error('Invalid IP address');
 const family=isIP(raw);if(family===4){const value=v4Value(raw);return {family:4,value,text:textFor(4,value)};}if(family!==6)throw Error('Invalid IP address');
 let ip=raw.toLowerCase();if(ip.includes('.')){const split=ip.lastIndexOf(':');const v=v4Value(ip.slice(split+1));ip=ip.slice(0,split+1)+((v>>16n)&65535n).toString(16)+':'+(v&65535n).toString(16);}
 const split=ip.split('::');const left=split[0]?split[0].split(':'):[];const right=split.length===2&&split[1]?split[1].split(':'):[];const groups=split.length===2?[...left,...Array(8-left.length-right.length).fill('0'),...right]:left;
 if(groups.length!==8)throw Error('Invalid IPv6 address');const value=groups.reduce((n,g)=>(n<<16n)+BigInt('0x'+g),0n);
 // Canonicalize mapped IPv4 peers (common Node dual-stack listeners).
 if((value>>32n)===65535n){const v=value&0xffffffffn;return {family:4,value:v,text:textFor(4,v)};}
 return {family:6,value,text:textFor(6,value)};
}
export function parseCidr(raw:unknown):Cidr {
 if(typeof raw!=='string'||raw.length>64||raw!==raw.trim())throw Error('Invalid CIDR');const parts=raw.split('/');if(parts.length>2)throw Error('Invalid CIDR');
 const addr=parseAddress(parts[0]);const originalFamily=isIP(parts[0]);const originalBits=originalFamily===6?128:32;
 if(parts.length===2&&!/^(0|[1-9][0-9]{0,2})$/.test(parts[1]))throw Error('Invalid CIDR prefix');let prefix=parts.length===2?Number(parts[1]):originalBits;
 if(prefix<0||prefix>originalBits)throw Error('Invalid CIDR prefix');if(originalFamily===6&&addr.family===4){if(prefix<96)throw Error('Mapped IPv4 CIDR must be within /96');prefix-=96;}
 const shift=BigInt(bits(addr.family)-prefix);const network=(addr.value>>shift)<<shift;return {family:addr.family,network,prefix,text:`${textFor(addr.family,network)}/${prefix}`};
}
export function contains(c:Cidr,a:Address){if(c.family!==a.family)return false;const shift=BigInt(bits(c.family)-c.prefix);return (a.value>>shift)===(c.network>>shift);}
export function normalizeCidrs(values:unknown,max=64):string[]{if(!Array.isArray(values)||values.length>max)throw Error(`Provide at most ${max} IP/CIDR entries`);const result=values.map(parseCidr);if(result.some(x=>x.prefix===0))throw Error('Unrestricted /0 networks are not permitted');return [...new Set(result.map(x=>x.text))];}
export function policyAllows(policy:{enabled:boolean;cidrs:readonly string[]}|null,ip:string|null):boolean {if(!policy?.enabled)return true;if(!ip)return false;try{const a=parseAddress(ip),ranges=normalizeCidrs([...policy.cidrs]);return ranges.some(x=>contains(parseCidr(x),a));}catch{return false;}}
export function parsePolicyInput(value:unknown):UpdateAccessPolicyRequest {
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Policy body required');const v=value as Record<string,unknown>;
 if(typeof v.enabled!=='boolean'||typeof v.confirm!=='boolean'||typeof v.expectedVersion!=='number'||!Number.isSafeInteger(v.expectedVersion)||v.expectedVersion<0||v.expectedVersion>=2147483647)throw Error('Invalid policy version or flags');const cidrs=normalizeCidrs(v.cidrs);if(v.enabled&&(!cidrs.length||!v.confirm))throw Error('Enabled policy requires an allowlist and confirmation');return {enabled:v.enabled,cidrs,expectedVersion:v.expectedVersion,confirm:v.confirm};
}
export function canPublish(policy:{enabled:boolean;cidrs:string[]},currentIp:string|null){return !policy.enabled||policyAllows(policy,currentIp);}
/** Exact peer is authoritative. Only explicitly trusted proxies may contribute XFF; walk right-to-left. */
export function resolveClientIp(peer:unknown,forwarded:unknown,trusted:readonly Cidr[]):string|null {
 let address:Address;try{address=parseAddress(peer);}catch{return null;}
 const isTrusted=(a:Address)=>trusted.some(c=>contains(c,a));if(!isTrusted(address))return address.text;
 // A trusted proxy is not the end user. Missing, malformed or entirely trusted chains fail closed.
 if(typeof forwarded!=='string'||forwarded.length>4096)return null;const parts=forwarded.split(',');if(parts.length>16||!parts.length)return null;
 let hops:Address[];try{hops=parts.map(p=>parseAddress(p.trim()));}catch{return null;}
 for(let i=hops.length-1;i>=0;i--)if(!isTrusted(hops[i]))return hops[i].text;return null;
}
export function trustedProxyCidrs(raw:string|undefined):Cidr[]{if(!raw?.trim())return [];return normalizeCidrs(raw.split(',').map(x=>x.trim()),32).map(parseCidr);}
export function sanitizeUserAgent(raw:unknown):string|null {if(typeof raw!=='string')return null;const clean=raw.replace(/[\x00-\x1f\x7f-\x9f]/g,'').trim().slice(0,240);return clean||null;}
