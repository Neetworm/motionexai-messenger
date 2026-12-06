/**
 * O-03 RBAC policy tests (unit tests, no database required).
 *
 * Verifies the O-03 permission matrix for department, team, and channel
 * actions against the centralized RBAC policy in @motionexai/contracts.
 */
import { describe, expect, it } from 'vitest';
import {
  canPerformAction,
  Roles,
} from '@motionexai/contracts';

describe('O-03 permission policy', () => {
  it('allows owner and admin to manage departments and teams', () => {
    for (const role of [Roles.Owner, Roles.Admin]) {
      expect(canPerformAction(role, 'manage_department')).toBe(true);
      expect(canPerformAction(role, 'manage_department_scope')).toBe(true);
      expect(canPerformAction(role, 'manage_team')).toBe(true);
      expect(canPerformAction(role, 'manage_team_scope')).toBe(true);
    }
  });

  it('denies org-wide management to managers and members; scoped eligibility is separate', () => {
    for (const role of [Roles.Manager, Roles.Member]) {
      expect(canPerformAction(role, 'manage_department')).toBe(false);
      expect(canPerformAction(role, 'manage_team')).toBe(false);
    }
    for (const action of ['manage_department_scope', 'manage_team_scope'] as const) {
      expect(canPerformAction(Roles.Manager, action)).toBe(true);
      expect(canPerformAction(Roles.Member, action)).toBe(false);
    }
  });

  it('allows owner and admin to manage channels', () => {
    for (const role of [Roles.Owner, Roles.Admin]) {
      expect(canPerformAction(role, 'manage_channel')).toBe(true);
      expect(canPerformAction(role, 'manage_channel_members')).toBe(true);
    }
  });

  it('requires separate scoped eligibility for managers and denies employee channel administration', () => {
    expect(canPerformAction(Roles.Manager, 'manage_channel')).toBe(false);
    expect(canPerformAction(Roles.Manager, 'manage_channel_scope')).toBe(true);
    expect(canPerformAction(Roles.Manager, 'manage_channel_members')).toBe(true);
    expect(canPerformAction(Roles.Member, 'manage_channel')).toBe(false);
    expect(canPerformAction(Roles.Member, 'manage_channel_scope')).toBe(false);
    expect(canPerformAction(Roles.Member, 'manage_channel_members')).toBe(false);
  });

  it('allows any active member to join, leave, and read channels', () => {
    for (const role of [Roles.Owner, Roles.Admin, Roles.Manager, Roles.Member]) {
      expect(canPerformAction(role, 'join_channel')).toBe(true);
      expect(canPerformAction(role, 'leave_channel')).toBe(true);
      expect(canPerformAction(role, 'read_channel')).toBe(true);
    }
  });

  it('allows any active member to read the organization directory', () => {
    for (const role of [Roles.Owner, Roles.Admin, Roles.Manager, Roles.Member]) {
      expect(canPerformAction(role, 'read')).toBe(true);
    }
  });
});
