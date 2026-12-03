/** Public API of the notifications domain. Other domains must import from here only. */
export { NotificationsController } from './notifications.controller.js';
export { enqueue, enqueueReminder, MAX_ATTEMPTS, notifyHandler, processOutboxOnce, REMINDER_LEAD_MS, startOutboxWorker } from './outbox.js';
export type { BookingPayload, Handler, Topic } from './outbox.js';
