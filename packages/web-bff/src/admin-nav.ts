import { can, isRole, type Permission } from '@hl/domain';
import type { MessageKey } from '@hl/i18n';
import type { IconName } from '@hl/ui';

/** One admin page in the menu, with the permission its API requires (the same check the API makes, so the menu cannot drift). */
export interface AdminNavItem {
  href: string;
  labelKey: MessageKey;
  icon?: IconName;
  requires: Permission;
}
export interface AdminNavGroup {
  labelKey: MessageKey;
  items: AdminNavItem[];
}

/** D-46: only the pages the signed-in roles can open; groups left empty are dropped. Unknown role strings grant nothing. */
export function visibleNav(groups: readonly AdminNavGroup[], roles: readonly string[]): AdminNavGroup[] {
  const known = roles.filter(isRole);
  return groups.map((g) => ({ ...g, items: g.items.filter((i) => can(known, i.requires)) })).filter((g) => g.items.length > 0);
}

/** The first page these roles can open, or null when there is none. */
export function homeHref(groups: readonly AdminNavGroup[], roles: readonly string[]): string | null {
  return visibleNav(groups, roles)[0]?.items[0]?.href ?? null;
}
