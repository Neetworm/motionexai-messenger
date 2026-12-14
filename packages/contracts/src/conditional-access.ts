export interface AccessPolicyView { enabled:boolean; version:number; cidrs:string[]|null; updatedAt:string|null; canEdit:boolean; }
export interface UpdateAccessPolicyRequest { enabled:boolean; cidrs:string[]; expectedVersion:number; confirm:boolean; }
export interface AccessPolicyResponse { tenantId:string; observedClientIp:string|null; policy:AccessPolicyView; }
/** A server-observed application session, not an attested physical device. */
export interface AccessSessionView { sessionId:string; membershipId:string; displayName:string; role:string; membershipStatus:string; current:boolean; canRevoke:boolean; createdAt:string; expiresAt:string; firstSeenAt:string|null; lastSeenAt:string|null; lastClientIp:string|null; userAgent:string|null; }
export interface AccessSessionsPage { tenantId:string; items:AccessSessionView[]; nextCursor:string|null; }
