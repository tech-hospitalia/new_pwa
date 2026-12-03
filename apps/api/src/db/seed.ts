import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { validateForPublish, type PrivateConfig, type PublicBranding } from '@hl/tenant-config';

/** Same derivation as app.default_branch_uuid() (migration 0013): md5 of the tenant id with the version-4/variant bits set. */
export function defaultBranchId(tenantId: string): string {
  const h = createHash('md5').update(`branch-main:${tenantId}`).digest('hex');
  const u = `${h.slice(0, 12)}4${h.slice(13, 16)}8${h.slice(17, 32)}`;
  return `${u.slice(0, 8)}-${u.slice(8, 12)}-${u.slice(12, 16)}-${u.slice(16, 20)}-${u.slice(20)}`;
}

/** SYNTHETIC seed data only. Fixed IDs keep tests deterministic. No real organisations, people or logos. */
export const SEED = {
  tenantA: {
    id: '0a0a0a0a-0000-4000-8000-00000000000a',
    slug: 'hospitalia',
    host: 'hospitalia.localhost',
    providerHost: 'provider.hospitalia.localhost',
    adminHost: 'admin.hospitalia.localhost',
    pendingHost: 'pending.hospitalia.localhost',
  },
  tenantB: {
    id: '0b0b0b0b-0000-4000-8000-00000000000b',
    slug: 'saudi-demo',
    host: 'saudi-demo.localhost',
    providerHost: 'provider.saudi-demo.localhost',
    adminHost: 'admin.saudi-demo.localhost',
  },
  users: {
    patientA: { id: 'aaaa0001-0000-4000-8000-000000000001', sub: 'syn-patient-a' },
    patientB: { id: 'bbbb0001-0000-4000-8000-000000000001', sub: 'syn-patient-b' },
    patientA2: { id: 'aaaa0004-0000-4000-8000-000000000004', sub: 'syn-patient-a2' },
    providerA: { id: 'aaaa0002-0000-4000-8000-000000000002', sub: 'syn-provider-a' },
    adminA: { id: 'aaaa0003-0000-4000-8000-000000000003', sub: 'syn-admin-a' },
    adminB: { id: 'bbbb0003-0000-4000-8000-000000000003', sub: 'syn-admin-b' },
    /** D-24: clinical owner of tenant A; accepts releases on the admin licence screen. */
    supervisorA: { id: 'aaaa0005-0000-4000-8000-000000000005', sub: 'syn-supervisor-a' },
  },
  patients: {
    patientA: { id: 'aaaa1001-0000-4000-8000-000000000001' },
    patientB: { id: 'bbbb1001-0000-4000-8000-000000000001' },
    patientA2: { id: 'aaaa1004-0000-4000-8000-000000000004' },
  },
  services: {
    aConsult: 'a5e10001-0000-4000-8000-000000000001',
    aFollowUp: 'a5e10002-0000-4000-8000-000000000002',
    aVideo: 'a5e10003-0000-4000-8000-000000000003',
    aHomeNursing: 'a5e10004-0000-4000-8000-000000000004',
    aInactive: 'a5e10005-0000-4000-8000-000000000005',
    bConsult: 'b5e10001-0000-4000-8000-000000000001',
  },
  branches: {
    aMain: defaultBranchId('0a0a0a0a-0000-4000-8000-00000000000a'),
    aNorth: 'a8b00002-0000-4000-8000-000000000002',
    bMain: defaultBranchId('0b0b0b0b-0000-4000-8000-00000000000b'),
  },
  providers: {
    aDoctor: 'a9d00001-0000-4000-8000-000000000001',
    aSecond: 'a9d00002-0000-4000-8000-000000000002',
    aPending: 'a9d00003-0000-4000-8000-000000000003',
    bDoctor: 'b9d00001-0000-4000-8000-000000000001',
    /** The clinical supervisor's own clinician profile (licence holder); no services or hours, so never bookable. */
    aSupervisor: 'a9d00004-0000-4000-8000-000000000004',
  },
} as const;

interface ServiceSeed {
  id: string;
  tenantId: string;
  code: string;
  nameAr: string;
  nameEn: string;
  descAr: string;
  descEn: string;
  prepAr: string;
  prepEn: string;
  locAr: string;
  locEn: string;
  category: string;
  modality: string;
  duration: number;
  priceMinor: number;
  taxBp: number;
  currency: string;
  cancelHours: number;
  status: 'active' | 'inactive';
}

const SERVICES: ServiceSeed[] = [
  { id: SEED.services.aConsult, tenantId: SEED.tenantA.id, code: 'gp-consult', nameAr: 'استشارة طبيب عام', nameEn: 'General physician consultation',
    descAr: 'زيارة عيادة لتقييم الأعراض الشائعة ووضع خطة متابعة.', descEn: 'Clinic visit to assess common symptoms and agree a follow-up plan.',
    prepAr: 'أحضر قائمة أدويتك الحالية.', prepEn: 'Bring a list of your current medicines.', locAr: 'عيادة المعادي التجريبية', locEn: 'Maadi demo clinic',
    category: 'general-practice', modality: 'clinic', duration: 30, priceMinor: 50000, taxBp: 0, currency: 'EGP', cancelHours: 24, status: 'active' },
  { id: SEED.services.aFollowUp, tenantId: SEED.tenantA.id, code: 'gp-follow-up', nameAr: 'زيارة متابعة', nameEn: 'Follow-up visit',
    descAr: 'متابعة قصيرة بعد زيارة سابقة.', descEn: 'Short follow-up after a previous visit.', prepAr: '', prepEn: '',
    locAr: 'عيادة المعادي التجريبية', locEn: 'Maadi demo clinic', category: 'general-practice', modality: 'clinic', duration: 15,
    priceMinor: 25000, taxBp: 0, currency: 'EGP', cancelHours: 12, status: 'active' },
  { id: SEED.services.aVideo, tenantId: SEED.tenantA.id, code: 'video-follow-up', nameAr: 'متابعة بالفيديو', nameEn: 'Video follow-up',
    descAr: 'متابعة عن بُعد.', descEn: 'Remote follow-up.', prepAr: '', prepEn: '', locAr: '', locEn: '', category: 'general-practice',
    modality: 'video', duration: 20, priceMinor: 30000, taxBp: 0, currency: 'EGP', cancelHours: 12, status: 'active' },
  { id: SEED.services.aHomeNursing, tenantId: SEED.tenantA.id, code: 'home-nursing', nameAr: 'تمريض منزلي', nameEn: 'Home nursing visit',
    descAr: 'زيارة تمريض منزلية.', descEn: 'Home nursing visit.', prepAr: '', prepEn: '', locAr: '', locEn: '', category: 'nursing',
    modality: 'home_nursing', duration: 60, priceMinor: 80000, taxBp: 0, currency: 'EGP', cancelHours: 24, status: 'active' },
  { id: SEED.services.aInactive, tenantId: SEED.tenantA.id, code: 'retired-service', nameAr: 'خدمة متوقفة', nameEn: 'Retired service',
    descAr: '', descEn: '', prepAr: '', prepEn: '', locAr: '', locEn: '', category: 'general-practice', modality: 'clinic', duration: 30,
    priceMinor: 10000, taxBp: 0, currency: 'EGP', cancelHours: 24, status: 'inactive' },
  { id: SEED.services.bConsult, tenantId: SEED.tenantB.id, code: 'family-medicine', nameAr: 'استشارة طب الأسرة', nameEn: 'Family medicine consultation',
    descAr: 'زيارة عيادة لطب الأسرة.', descEn: 'Family medicine clinic visit.', prepAr: 'يرجى الحضور قبل الموعد بعشر دقائق.',
    prepEn: 'Please arrive ten minutes early.', locAr: 'عيادة الواحة التجريبية - الرياض', locEn: 'Oasis demo clinic, Riyadh',
    category: 'family-medicine', modality: 'clinic', duration: 20, priceMinor: 20000, taxBp: 1500, currency: 'SAR', cancelHours: 24, status: 'active' },
];

const PROVIDERS = [
  { id: SEED.providers.aDoctor, tenantId: SEED.tenantA.id, userId: SEED.users.providerA.id, ar: 'د. مزيف أحمد (تجريبي)', en: 'Dr. Synthetic Ahmed',
    specAr: 'طب عام', specEn: 'General practice', status: 'approved', cred: 'verified', services: [SEED.services.aConsult, SEED.services.aFollowUp, SEED.services.aVideo] },
  { id: SEED.providers.aSecond, tenantId: SEED.tenantA.id, userId: null, ar: 'د. مزيفة سارة (تجريبي)', en: 'Dr. Synthetic Sara',
    specAr: 'طب عام', specEn: 'General practice', status: 'approved', cred: 'verified', services: [SEED.services.aConsult] },
  { id: SEED.providers.aPending, tenantId: SEED.tenantA.id, userId: null, ar: 'د. قيد المراجعة (تجريبي)', en: 'Dr. Pending Review',
    specAr: 'طب عام', specEn: 'General practice', status: 'pending', cred: 'pending', services: [SEED.services.aConsult] },
  { id: SEED.providers.bDoctor, tenantId: SEED.tenantB.id, userId: null, ar: 'د. مزيف خالد (تجريبي)', en: 'Dr. Synthetic Khalid',
    specAr: 'طب الأسرة', specEn: 'Family medicine', status: 'approved', cred: 'verified', services: [SEED.services.bConsult] },
] as const;

const legal = { privacyVersion: '2026-11-draft', termsVersion: '2026-11-draft' };

const brandingA: PublicBranding = {
  displayName: { ar: 'هوسبيتاليا (تجريبي)', en: 'Hospitalia Demo' },
  tagline: { ar: 'رعاية منزلية وعيادات ومتابعة عن بُعد', en: 'Home, clinic and follow-up care' },
  colors: { primary: '#8A0F8E', primaryStrong: '#6A0B6D', onPrimary: '#FFFFFF', surface: '#FFFFFF', text: '#0F172A' },
  font: 'humanist',
  logoAssetKey: null,
  defaultLocale: 'ar',
  supportContact: { phone: null, email: 'support@hospitalia.example.test' },
  legal,
  emergencyNotice: {
    ar: 'هذه الخدمة ليست خدمة طوارئ. في حالة الطوارئ اتصل برقم الطوارئ المحلي فورًا.',
    en: 'This is not an emergency service. In an emergency, call your local emergency number immediately.',
  },
};

const brandingB: PublicBranding = {
  displayName: { ar: 'عيادات الواحة التجريبية', en: 'Oasis Demo Clinics' },
  tagline: { ar: 'بيئة عرض مصطنعة للمملكة العربية السعودية', en: 'Fictional Saudi demonstration tenant' },
  colors: { primary: '#6D28D9', primaryStrong: '#4C1D95', onPrimary: '#FFFFFF', surface: '#FFFBF5', text: '#1C1917' },
  font: 'serif',
  logoAssetKey: null,
  defaultLocale: 'ar',
  supportContact: { phone: null, email: 'support@oasis-demo.example.test' },
  legal,
  emergencyNotice: {
    ar: 'هذه الخدمة ليست خدمة طوارئ. في حالة الطوارئ اتصل بالرقم 997 أو رقم الطوارئ المحلي.',
    en: 'This is not an emergency service. In an emergency, call 997 or your local emergency number.',
  },
};

// All third-party integrations disabled until approved sandbox setup (CLAUDE.md §4).
const privateCfg: PrivateConfig = {
  features: { clinicVisits: true, telemedicine: false, homeServices: false, payments: false, notifications: false },
  secretRefs: {},
};

export async function seed(connectionString: string, issuer: string): Promise<void> {
  for (const b of [brandingA, brandingB]) {
    const { contrast } = validateForPublish(b, privateCfg);
    if (contrast.length) throw new Error(`seed branding fails contrast: ${JSON.stringify(contrast)}`);
  }
  const c = new pg.Client({ connectionString });
  await c.connect();
  try {
    await c.query('BEGIN');
    const tenants = [
      { ...SEED.tenantA, country: 'EG', currency: 'EGP', tz: 'Africa/Cairo', region: 'eg-local-dev', branding: brandingA },
      { ...SEED.tenantB, country: 'SA', currency: 'SAR', tz: 'Asia/Riyadh', region: 'sa-local-dev', branding: brandingB },
    ];
    for (const t of tenants) {
      await c.query(
        `INSERT INTO app.tenants (id, slug, status, country, currency, timezone, data_region)
         VALUES ($1,$2,'active',$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING`,
        [t.id, t.slug, t.country, t.currency, t.tz, t.region],
      );
      // D-22: every tenant has one default branch (same id as the migration backfill, so existing databases converge).
      await c.query(
        `INSERT INTO app.branches (id, tenant_id, code, name_ar, name_en, address_ar, address_en, is_default)
         VALUES (app.default_branch_uuid($1), $1, 'main', 'الفرع الرئيسي', 'Main clinic', $2, $3, true) ON CONFLICT DO NOTHING`,
        [t.id, t.id === SEED.tenantA.id ? 'شارع تجريبي ١، القاهرة' : 'شارع تجريبي ٢، الرياض', t.id === SEED.tenantA.id ? '1 Synthetic Street, Cairo' : '2 Synthetic Street, Riyadh'],
      );
      for (const [host, surface] of [
        [t.host, 'patient'],
        [t.providerHost, 'provider'],
        [t.adminHost, 'admin'],
      ] as const) {
        await c.query(
          `INSERT INTO app.tenant_domains (tenant_id, hostname, status, verified_at, tls_verified_at, is_primary, surface)
           VALUES ($1,$2,'verified',now(),NULL,true,$3) ON CONFLICT (hostname) DO NOTHING`,
          [t.id, host, surface],
        );
      }
      await c.query(
        `INSERT INTO app.tenant_config_versions (tenant_id, version, status, public_branding, private_config, published_at)
         VALUES ($1,1,'published',$2,$3,now()) ON CONFLICT (tenant_id, version) DO NOTHING`,
        [t.id, JSON.stringify(t.branding), JSON.stringify(privateCfg)],
      );
    }
    // A pending (unverified) domain that must never resolve.
    await c.query(
      `INSERT INTO app.tenant_domains (tenant_id, hostname, status) VALUES ($1,$2,'pending') ON CONFLICT (hostname) DO NOTHING`,
      [SEED.tenantA.id, SEED.tenantA.pendingHost],
    );
    for (const u of Object.values(SEED.users)) {
      await c.query(`INSERT INTO app.users (id, idp_issuer, idp_subject) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [u.id, issuer, u.sub]);
    }
    const memberships: [string, string, string][] = [
      [SEED.tenantA.id, SEED.users.patientA.id, 'patient'],
      [SEED.tenantB.id, SEED.users.patientB.id, 'patient'],
      [SEED.tenantA.id, SEED.users.patientA2.id, 'patient'],
      [SEED.tenantA.id, SEED.users.providerA.id, 'provider'],
      [SEED.tenantA.id, SEED.users.adminA.id, 'tenant_admin'],
      [SEED.tenantB.id, SEED.users.adminB.id, 'tenant_admin'],
      [SEED.tenantA.id, SEED.users.supervisorA.id, 'clinical_supervisor'],
    ];
    for (const [t, u, r] of memberships) {
      await c.query(`INSERT INTO app.memberships (tenant_id, user_id, role) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [t, u, r]);
    }
    await c.query(
      `INSERT INTO app.patients (id, tenant_id, user_id, given_name, family_name, preferred_locale) VALUES
       ($1,$2,$3,'Synthetic','Patient-A','ar'), ($4,$5,$6,'Synthetic','Patient-B','ar'), ($7,$2,$8,'Synthetic','Patient-A2','en')
       ON CONFLICT DO NOTHING`,
      [SEED.patients.patientA.id, SEED.tenantA.id, SEED.users.patientA.id, SEED.patients.patientB.id, SEED.tenantB.id, SEED.users.patientB.id,
       SEED.patients.patientA2.id, SEED.users.patientA2.id],
    );
    for (const sv of SERVICES) {
      await c.query(
        `INSERT INTO app.services (id, tenant_id, code, name_ar, name_en, description_ar, description_en, preparation_ar, preparation_en,
           location_ar, location_en, category, modality, duration_minutes, price_minor, tax_rate_bp, currency, cancellation_hours, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) ON CONFLICT (id) DO NOTHING`,
        [sv.id, sv.tenantId, sv.code, sv.nameAr, sv.nameEn, sv.descAr, sv.descEn, sv.prepAr, sv.prepEn, sv.locAr, sv.locEn, sv.category,
         sv.modality, sv.duration, sv.priceMinor, sv.taxBp, sv.currency, sv.cancelHours, sv.status],
      );
    }
    await c.query(
      `INSERT INTO app.branches (id, tenant_id, code, name_ar, name_en, address_ar, address_en)
       VALUES ($1, $2, 'north', 'فرع الشمال (تجريبي)', 'North branch (synthetic)', 'شارع تجريبي ٩، القاهرة', '9 Synthetic Street, Cairo') ON CONFLICT DO NOTHING`,
      [SEED.branches.aNorth, SEED.tenantA.id],
    );
    for (const p of PROVIDERS) {
      await c.query(
        `INSERT INTO app.providers (id, tenant_id, user_id, display_name_ar, display_name_en, specialty_ar, specialty_en, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (id) DO NOTHING`,
        [p.id, p.tenantId, p.userId, p.ar, p.en, p.specAr, p.specEn, p.status],
      );
      const verifier = p.tenantId === SEED.tenantA.id ? SEED.users.adminA.id : SEED.users.adminB.id;
      await c.query(
        `INSERT INTO app.provider_credentials (tenant_id, provider_id, credential_type, issuing_authority, reference, valid_from, valid_until,
           status, verified_by, verified_at)
         SELECT $1::uuid, $2::uuid, 'medical_license', 'Synthetic licensing authority (demo)', 'SYN-' || substr($2::text, 1, 8),
           current_date - 365, current_date + 365, $3::app.credential_status,
           CASE WHEN $3::text = 'verified' THEN $4::uuid END, CASE WHEN $3::text = 'verified' THEN now() END
         WHERE NOT EXISTS (SELECT 1 FROM app.provider_credentials WHERE provider_id = $2::uuid)`,
        [p.tenantId, p.id, p.cred, verifier],
      );
      for (const sid of p.services) {
        await c.query(`INSERT INTO app.provider_services (tenant_id, provider_id, service_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [p.tenantId, p.id, sid]);
      }
      // EG clinics: Sun–Thu 09:00–13:00 Cairo. SA clinic: Sun–Thu 16:00–20:00 Riyadh. Also Sat for wider test coverage.
      const [start, end] = p.tenantId === SEED.tenantA.id ? [9 * 60, 13 * 60] : [16 * 60, 20 * 60];
      await c.query(
        `INSERT INTO app.availability_rules (tenant_id, provider_id, weekday, start_minute, end_minute, valid_from)
         SELECT $1::uuid, $2::uuid, wd, $3::int, $4::int, current_date - 1 FROM unnest(ARRAY[0,1,2,3,4,6]) AS wd
         WHERE NOT EXISTS (SELECT 1 FROM app.availability_rules WHERE provider_id = $2::uuid)`,
        [p.tenantId, p.id, start, end],
      );
      // Dr. Sara works at the North branch (two branches in tenant A for testing and demos).
      if (p.id === SEED.providers.aSecond) {
        await c.query(`UPDATE app.availability_rules SET branch_id = $1 WHERE provider_id = $2 AND branch_id <> $1`, [SEED.branches.aNorth, p.id]);
      }
    }
    // D-24: the clinical supervisor holds a verified, in-date licence on their own clinician profile (not bookable).
    await c.query(
      `INSERT INTO app.providers (id, tenant_id, user_id, display_name_ar, display_name_en, specialty_ar, specialty_en, status)
       VALUES ($1, $2, $3, 'د. مشرفة سريرية (تجريبي)', 'Dr. Synthetic Clinical Lead', 'الإشراف السريري', 'Clinical oversight', 'approved')
       ON CONFLICT (id) DO NOTHING`,
      [SEED.providers.aSupervisor, SEED.tenantA.id, SEED.users.supervisorA.id],
    );
    await c.query(
      `INSERT INTO app.provider_credentials (tenant_id, provider_id, credential_type, issuing_authority, reference, valid_from, valid_until,
         status, verified_by, verified_at)
       SELECT $1::uuid, $2::uuid, 'medical_license', 'Synthetic licensing authority (demo)', 'SYN-LEAD-0001', current_date - 365, current_date + 365,
         'verified', $3::uuid, now()
       WHERE NOT EXISTS (SELECT 1 FROM app.provider_credentials WHERE provider_id = $2::uuid)`,
      [SEED.tenantA.id, SEED.providers.aSupervisor, SEED.users.adminA.id],
    );
    // Seeded patients have accepted the current legal versions (synthetic). Marketing is never pre-granted.
    for (const [tenantId, userId] of [
      [SEED.tenantA.id, SEED.users.patientA.id],
      [SEED.tenantA.id, SEED.users.patientA2.id],
      [SEED.tenantB.id, SEED.users.patientB.id],
    ]) {
      for (const purpose of ['privacy_notice', 'terms_of_use', 'clinical_processing']) {
        await c.query(
          `INSERT INTO app.consents (tenant_id, user_id, purpose, version, decision, actor_user_id, source)
           SELECT $1::uuid, $2::uuid, $3::app.consent_purpose, $4::text, 'granted', $2::uuid, 'seed'
           WHERE NOT EXISTS (SELECT 1 FROM app.consents WHERE tenant_id = $1::uuid AND user_id = $2::uuid AND purpose = $3::app.consent_purpose)`,
          [tenantId, userId, purpose, purpose === 'terms_of_use' ? legal.termsVersion : legal.privacyVersion],
        );
      }
    }
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    await c.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const url = process.env.MIGRATION_DATABASE_URL;
  const issuer = process.env.AUTH_ISSUER;
  if (!url || !issuer) {
    console.error('MIGRATION_DATABASE_URL and AUTH_ISSUER are required');
    process.exit(1);
  }
  seed(url, issuer)
    .then(() => console.log('synthetic seed applied'))
    .catch((e: Error) => {
      console.error(e.message);
      process.exit(1);
    });
}
