import {test} from 'vitest';
import assert from 'node:assert/strict';
import {enterpriseFilters} from '../enterprise-access';
import type {CurrentActorContext} from '../../auth/rbac.service';
import type {ScopeSnapshot} from '../../announcements/policy';

const scope:ScopeSnapshot={members:[{id:'manager-membership',role:'manager'},{id:'employee-membership',role:'member'},{id:'another-employee',role:'member'}],departments:[{id:'department-current',members:['manager-membership','employee-membership'],managers:['manager-membership']}],teams:[{id:'team-current',departmentId:'department-current',members:['manager-membership','employee-membership'],managers:['manager-membership']} ]};
const actor:CurrentActorContext={tenantId:'tenant-current',userId:'user-current',membershipId:'manager-membership',role:'manager'};

test('enterprise inbox authorization is expressed as current-scope database predicates',()=>{
 const filters=enterpriseFilters(actor,scope);
 assert.equal(filters.length,3);
 const encoded=JSON.stringify(filters);
 assert.match(encoded,/announcement_published/);
 assert.match(encoded,/task_assigned/);
 assert.match(encoded,/task_submitted/);
 assert.match(encoded,/department-current/);
 assert.match(encoded,/team-current/);
 assert.match(encoded,/manager-membership/);
 assert.doesNotMatch(encoded,/historical-resource/);
});
