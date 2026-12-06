import { UnauthorizedException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { InvitationController } from '../invitation.controller';
import type { InvitationService } from '../invitation.service';
import type { SessionService } from '../session.service';
import type { AuthedRequest } from '../tenant-guard';
import type { TokenValidator } from '../token-validator';

const req = { headers: { authorization: 'Bearer fixture-session' } } as AuthedRequest;
const body = { token: 'fixture-invitation' };
function fixture(sub: string, verified: boolean) {
  const accept = vi.fn().mockResolvedValue({ membershipId: 'membership' });
  const invitations = { accept } as unknown as InvitationService;
  const sessions = { validate: vi.fn().mockResolvedValue({ session: { userId: 'user-a', keycloakSub: 'subject-a' } }) } as unknown as SessionService;
  const validator: TokenValidator = { validate: vi.fn().mockResolvedValue({ sub, email: 'invitee@example.com', emailVerified: verified }) };
  return { controller: new InvitationController(invitations, sessions, validator), accept };
}

describe('O-02 invitation proof', () => {
  it('rejects missing proof', async () => {
    const { controller, accept } = fixture('subject-a', true);
    await expect(controller.accept(req, body)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(accept).not.toHaveBeenCalled();
  });
  it('rejects proof for a different authenticated subject', async () => {
    const { controller, accept } = fixture('subject-b', true);
    await expect(controller.accept(req, body, 'proof')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(accept).not.toHaveBeenCalled();
  });
  it('rejects an unverified email claim', async () => {
    const { controller, accept } = fixture('subject-a', false);
    await expect(controller.accept(req, body, 'proof')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(accept).not.toHaveBeenCalled();
  });
  it('passes only server-verified identity and email to the service', async () => {
    const { controller, accept } = fixture('subject-a', true);
    await controller.accept(req, body, 'proof');
    expect(accept).toHaveBeenCalledWith('user-a', 'invitee@example.com', true, body.token);
  });
});
