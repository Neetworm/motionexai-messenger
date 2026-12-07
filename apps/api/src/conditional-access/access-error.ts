import {ForbiddenException} from '@nestjs/common';
export class AccessPolicyDeniedError extends ForbiddenException {constructor(){super('This workspace is restricted to approved network addresses. Connect through an approved network or contact your workspace owner.');}}
