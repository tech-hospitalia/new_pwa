import { describe, expect, it } from 'vitest';
import { BRAND_TOKEN_CSS_VARS, brandTokens, brandingCssVariables, contrastRatio, effectiveFeatures, FONT_STACKS, publicBrandingSchema, validateForPublish, type PublicBranding } from './index.js';

const base: PublicBranding = {
  displayName: { ar: 'تجريبي', en: 'Demo' },
  tagline: { ar: 'رعاية', en: 'Care' },
  colors: { primary: '#155E75', primaryStrong: '#0F766E', onPrimary: '#FFFFFF', surface: '#FFFFFF', text: '#111827' },
  font: 'humanist',
  logoAssetKey: null,
  defaultLocale: 'ar',
  supportContact: { phone: null, email: null },
  legal: { privacyVersion: '2026-11-draft', termsVersion: '2026-11-draft' },
  emergencyNotice: { ar: 'تنبيه', en: 'Notice' },
};

describe('tenant branding', () => {
  it('computes known WCAG contrast', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 1);
  });
  it('accepts the seeded Hospitalia demo palette', () => {
    expect(validateForPublish(base, { features: {}, secretRefs: {} }).contrast).toEqual([]);
  });
  it('flags insufficient contrast', () => {
    const bad = { ...base, colors: { ...base.colors, onPrimary: '#A5F3FC' } };
    expect(validateForPublish(bad, { features: {}, secretRefs: {} }).contrast.length).toBeGreaterThan(0);
  });
  it('rejects CSS injection in colors and unknown keys', () => {
    expect(publicBrandingSchema.safeParse({ ...base, colors: { ...base.colors, primary: 'red;background:url(x)' } }).success).toBe(false);
    expect(publicBrandingSchema.safeParse({ ...base, customCss: 'body{}' }).success).toBe(false);
  });
  it('rejects raw secrets in private config', () => {
    expect(() => validateForPublish(base, { features: {}, secretRefs: { stream: 'sk_live_abc' } })).toThrow();
  });
  it('blocked integrations stay off even if tenant enables them', () => {
    const f = effectiveFeatures({ features: { telemedicine: true, clinicVisits: true }, secretRefs: {} }, { telemedicine: false });
    expect(f.telemedicine).toBe(false);
    expect(f.clinicVisits).toBe(true);
    expect(f.payments).toBe(false);
  });
  it('brand tokens are a renderer-neutral view of the validated branding (no new values)', () => {
    expect(brandTokens(base)).toEqual({ ...base.colors, font: 'humanist' });
  });
  it('web CSS variables are derived from the token contract and unchanged', () => {
    expect(brandingCssVariables(base)).toEqual({
      '--brand-primary': '#155E75',
      '--brand-primary-strong': '#0F766E',
      '--brand-on-primary': '#FFFFFF',
      '--brand-surface': '#FFFFFF',
      '--brand-text': '#111827',
      '--brand-font': FONT_STACKS.humanist,
    });
    expect(Object.keys(BRAND_TOKEN_CSS_VARS).sort()).toEqual(Object.keys(brandTokens(base)).sort());
  });
});
