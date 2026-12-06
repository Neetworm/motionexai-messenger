import { describe, expect, it } from 'vitest';
import { canChangeRole, canPerformAction, canManageInvitationRole, canSuspend, canReactivate, Roles } from '@motionexai/contracts';

describe('O-02 permission policy', () => {
  it('lets owner assign admin; denies admin assigning admin or owner', () => {
    expect(canChangeRole(Roles.Owner, Roles.Member, Roles.Admin)).toBe(true);
    expect(canChangeRole(Roles.Admin, Roles.Member, Roles.Admin)).toBe(false);
    expect(canChangeRole(Roles.Admin, Roles.Member, Roles.Owner)).toBe(false);
  });
  it('protects owner and restricts admin target roles', () => {
    expect(canChangeRole(Roles.Owner, Roles.Owner, Roles.Member)).toBe(false);
    expect(canSuspend(Roles.Owner, Roles.Owner)).toBe(false);
    expect(canReactivate(Roles.Owner, Roles.Owner)).toBe(false);
    expect(canSuspend(Roles.Admin, Roles.Admin)).toBe(false);
    expect(canChangeRole(Roles.Admin, Roles.Admin, Roles.Member)).toBe(false);
    expect(canChangeRole(Roles.Admin, Roles.Member, Roles.Manager)).toBe(true);
  });
  it('does not let ordinary members or managers mutate org membership', () => {
    for (const role of [Roles.Member, Roles.Manager]) {
      expect(canPerformAction(role, 'read')).toBe(true);
      expect(canPerformAction(role, 'create_invitation')).toBe(false);
      expect(canChangeRole(role, Roles.Member, Roles.Manager)).toBe(false);
      expect(canSuspend(role, Roles.Member)).toBe(false);
    }
  });
  it('only lets owner manage admin invitations', () => {
    expect(canManageInvitationRole(Roles.Owner, Roles.Admin)).toBe(true);
    expect(canManageInvitationRole(Roles.Admin, Roles.Admin)).toBe(false);
    expect(canManageInvitationRole(Roles.Admin, Roles.Member)).toBe(true);
    expect(canManageInvitationRole(Roles.Owner, Roles.Owner)).toBe(false);
  });
});
