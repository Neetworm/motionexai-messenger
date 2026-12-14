import type { Prisma } from '@prisma/client';
import type { CurrentActorContext } from '../auth/rbac.service';
import { adminRole, type ScopeSnapshot } from './policy';
/** Called only under currentActor's tenant lock. Explicit assignments, never role alone. */
export async function loadScope(tx: Prisma.TransactionClient, tenantId: string): Promise<ScopeSnapshot> {
  const [members, departments, teams] = await Promise.all([
    tx.membership.findMany({ where: {tenantId, status:'active'}, select:{id:true,role:true} }),
    tx.department.findMany({where:{tenantId,status:'active'},select:{id:true,members:{where:{tenantId},select:{membershipId:true}},managers:{where:{tenantId},select:{membershipId:true}}}}),
    tx.team.findMany({where:{tenantId,status:'active',department:{status:'active',tenantId}},select:{id:true,departmentId:true,members:{where:{tenantId},select:{membershipId:true}},managers:{where:{tenantId},select:{membershipId:true}}}}),
  ]);
  const roles = new Map(members.map(m=>[m.id,m.role]));
  const convert = (s:{id:string; members:{membershipId:string}[]; managers:{membershipId:string}[]}) => {
    const managers=s.managers.map(m=>m.membershipId).filter(id=>roles.get(id)==='manager');
    return {id:s.id, managers, members:[...new Set([...s.members.map(m=>m.membershipId).filter(id=>roles.has(id)),...managers])]};
  };
  return {members:members.map(m=>({id:m.id,role:m.role})),departments:departments.map(convert),teams:teams.map(t=>({...convert(t),departmentId:t.departmentId}))};
}
export function scopeOptions(scope:ScopeSnapshot, actor:CurrentActorContext) {
  const admin=adminRole(actor.role);
  const departments=scope.departments.filter(s=>admin || (actor.role==='manager' && s.managers.includes(actor.membershipId)));
  const teams=scope.teams.filter(s=>admin || (actor.role==='manager' && s.managers.includes(actor.membershipId)));
  const ids=new Set([...departments,...teams].flatMap(s=>s.members));
  return {tenantId:actor.tenantId, canManage:admin || departments.length>0 || teams.length>0, organization:admin, departmentIds:departments.map(s=>s.id),teamIds:teams.map(s=>s.id),membershipIds:scope.members.filter(m=>admin || (ids.has(m.id)&&m.role==='member')).map(m=>m.id)};
}
