import type { Slot } from '@hl/contracts';
import { dayKey, type TenantFmt } from '@hl/i18n';

export type SlotView =
  | { status: 'error' }
  | { status: 'empty' }
  | { status: 'ready'; days: string[]; activeDay: string; daySlots: Slot[] };

/**
 * Slot picker view. `slots === null` means availability could not be loaded (show an error with retry), which is
 * different from a week without free times. Days are tenant-local calendar days (YYYY-MM-DD).
 */
export function slotView(slots: readonly Slot[] | null, sel: { providerId: string; day: string }, fmt: TenantFmt): SlotView {
  if (slots === null) return { status: 'error' };
  const visible = slots.filter((s) => !sel.providerId || s.providerId === sel.providerId);
  const days = [...new Set(visible.map((s) => dayKey(s.startsAt, fmt)))];
  if (days.length === 0) return { status: 'empty' };
  const activeDay = days.includes(sel.day) ? sel.day : days[0]!;
  return { status: 'ready', days, activeDay, daySlots: visible.filter((s) => dayKey(s.startsAt, fmt) === activeDay) };
}
