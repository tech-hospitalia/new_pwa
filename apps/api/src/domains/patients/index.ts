/** Public API of the patients domain. Other domains must import from here only. */
export { PatientsController } from './patients.controller.js';
export { PrivacyController } from './privacy.controller.js';
export { acknowledgePrivacyRequest, closePrivacyRequest, toPrivacyRequest, type PrivacyRow } from './privacy.js';
export { runRetentionOnce, startRetentionJob } from './retention.js';
export { AdminPatientSearchController, ProviderPatientSearchController } from './search.controller.js';
