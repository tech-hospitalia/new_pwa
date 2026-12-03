import { apiJson, type Fetched } from '@hl/web-bff/server';

export interface Member {
  userId: string;
  roles: string[];
  name: string | null;
}
type Page = { items: Member[]; nextCursor: string | null };

/** At most 20 pages of 50 (D-7): enough for a pilot tenant's clinicians; each page read is audited by the API. */
const MAX_PAGES = 20;

/** Members holding `role`, across pages of the paged members list (D-7). */
export async function membersWithRole(role: 'provider'): Promise<Fetched<{ items: Member[] }>> {
  const items: Member[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < MAX_PAGES; i++) {
    const r: Fetched<Page> = await apiJson<Page>(`/api/v1/admin/members?role=${role}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    if (r.kind !== 'ok') return r;
    items.push(...r.data.items);
    cursor = r.data.nextCursor;
    if (!cursor) break;
  }
  return { kind: 'ok', data: { items } };
}
