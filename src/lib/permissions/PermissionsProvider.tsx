"use client";

import * as React from "react";
import {
  fullPermissions,
  type PermissionModule,
  type TeamPermissions,
} from "@/lib/permissions/types";

/**
 * Client-side access to the signed-in user's permissions in the CURRENT
 * team. The dashboard layout resolves them server-side
 * (`getMyTeamPermissions`) and mounts this provider; views call the hooks
 * to hide/disable controls the user can't use.
 *
 * The default (no provider) is full permissions — the UI fails OPEN and
 * RLS remains the enforcement boundary, so a missed provider can never
 * lock an owner out; at worst a member sees a button whose action is
 * rejected server-side.
 */

const PermissionsContext = React.createContext<TeamPermissions>(
  fullPermissions(),
);

export function PermissionsProvider({
  value,
  children,
}: {
  value: TeamPermissions;
  children: React.ReactNode;
}) {
  return (
    <PermissionsContext.Provider value={value}>
      {children}
    </PermissionsContext.Provider>
  );
}

export function usePermissions(): TeamPermissions {
  return React.useContext(PermissionsContext);
}

/** 'none' | 'view' | 'edit' for a module in the current team. */
export function useModulePermission(module: PermissionModule) {
  const perms = usePermissions();
  return perms.isOwner ? "edit" : perms.modules[module];
}

/** True when the user may create/update/delete in the module. */
export function useCanEdit(module: PermissionModule): boolean {
  return useModulePermission(module) === "edit";
}
