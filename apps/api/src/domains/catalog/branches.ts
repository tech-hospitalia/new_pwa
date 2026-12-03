import type { Branch } from '@hl/contracts';

/** D-22 branch row and mapping, shared by the public catalog and the admin endpoints. */
export interface BranchRow {
  id: string;
  code: string;
  name_ar: string;
  name_en: string;
  address_ar: string | null;
  address_en: string | null;
  phone: string | null;
  is_default: boolean;
  status: Branch['status'];
  version: number;
}

const SELECT_BRANCHES = `SELECT id, code, name_ar, name_en, address_ar, address_en, phone, is_default, status, version FROM app.branches`;
// Fully composed SQL (compile-time constants only, never request data).
export const SQL_BRANCHES_ACTIVE = `${SELECT_BRANCHES} WHERE status = 'active' ORDER BY is_default DESC, name_en, id`;
export const SQL_BRANCHES_ALL = `${SELECT_BRANCHES} ORDER BY is_default DESC, status, name_en, id`;
export const SQL_BRANCH_FOR_UPDATE = `${SELECT_BRANCHES} WHERE id = $1 FOR UPDATE`;

export function toBranch(r: BranchRow): Branch {
  return {
    id: r.id,
    code: r.code,
    name: { ar: r.name_ar, en: r.name_en },
    address: { ar: r.address_ar, en: r.address_en },
    phone: r.phone,
    isDefault: r.is_default,
    status: r.status,
    version: r.version,
  };
}
