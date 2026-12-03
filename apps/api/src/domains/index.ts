import { Module, type Type } from '@nestjs/common';
import { AccountLocksController, AdminController, BranchesController, ConfigController, DomainsController, PrivacyAdminController, ProviderOnboardingController } from './admin/index.js';
import { CatalogController } from './catalog/index.js';
import { ConsentController } from './consent/index.js';
import { EncountersController, PatientEncounterController } from './encounters/index.js';
import { AuthController, MeController } from './identity/index.js';
import { NotificationsController } from './notifications/index.js';
import { AdminPatientSearchController, PatientsController, PrivacyController, ProviderPatientSearchController } from './patients/index.js';
import { PaymentsController } from './payments/index.js';
import { HealthController } from './platform/index.js';
import { ProviderController } from './provider/index.js';
import { ReleaseController, ReleaseUpdateGateController } from './release/index.js';
import { AppointmentsController } from './scheduling/index.js';
import { TelemedicineController } from './telemedicine/index.js';
import { TenantsController } from './tenants/index.js';

/**
 * Bounded domains of the modular monolith (CLAUDE.md §3). Each becomes its own Nest module; shared infrastructure
 * (config, database, OIDC) is provided once by the global core module in create-app.ts.
 */
export const DOMAINS: Record<string, Type[]> = {
  platform: [HealthController],
  tenants: [TenantsController],
  identity: [AuthController, MeController],
  patients: [PatientsController, PrivacyController, AdminPatientSearchController, ProviderPatientSearchController],
  consent: [ConsentController],
  catalog: [CatalogController],
  scheduling: [AppointmentsController],
  notifications: [NotificationsController],
  provider: [ProviderController],
  encounters: [EncountersController, PatientEncounterController],
  admin: [AccountLocksController, AdminController, BranchesController, ConfigController, DomainsController, ProviderOnboardingController, PrivacyAdminController],
  telemedicine: [TelemedicineController],
  payments: [PaymentsController],
  release: [ReleaseController, ReleaseUpdateGateController],
};

export const ALL_CONTROLLERS: Type[] = Object.values(DOMAINS).flat();

function domainModule(name: string, controllers: Type[]): Type {
  @Module({ controllers })
  class DomainModule {}
  Object.defineProperty(DomainModule, 'name', { value: `${name[0]!.toUpperCase()}${name.slice(1)}Module` });
  return DomainModule;
}

export const DOMAIN_MODULES: Type[] = Object.entries(DOMAINS).map(([name, controllers]) => domainModule(name, controllers));
