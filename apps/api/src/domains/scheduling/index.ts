/** Public API of the scheduling domain. Other domains must import from here only. */
export { AppointmentsController, HOLD_MINUTES, MAX_ACTIVE_HOLDS } from './appointments.controller.js';
export { recordBookingTransition } from './booking-transition.js';
