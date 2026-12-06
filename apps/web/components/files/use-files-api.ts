'use client';
import * as React from 'react';
import { useAuth } from '@/lib/auth-provider';
import { FilesApi } from '@/lib/files-api';
export function useFilesApi(){
  const auth=useAuth();const userId=auth.identity?.userId;const tenantId=auth.activeWorkspace?.tenantId;
  const ready=auth.status==='authenticated'&&!!userId&&!!tenantId;
  const api=React.useMemo(()=>ready&&userId&&tenantId?new FilesApi(auth.runSessionRequest,userId,tenantId):null,[ready,userId,tenantId,auth.runSessionRequest]);
  return {api,key:`${userId??''}:${tenantId??''}:${auth.activeWorkspace?.role??''}`,ready};
}
