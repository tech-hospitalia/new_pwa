import { z } from 'zod';

/** Hex color only — no CSS expressions, urls or variables can be injected. */
const hexColor = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'must be #RRGGBB');

/** Enumerated font stacks; tenants cannot supply arbitrary CSS. */
export const FONT_STACKS = {
  system: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  humanist: '"Noto Sans", "Noto Sans Arabic", system-ui, sans-serif',
  serif: '"Noto Serif", "Noto Naskh Arabic", Georgia, serif',
} as const;
export type FontStackKey = keyof typeof FONT_STACKS;

const bilingual = z.object({
  ar: z.string().trim().min(1).max(120),
  en: z.string().trim().min(1).max(120),
});

export const publicBrandingSchema = z
  .object({
    displayName: bilingual,
    tagline: bilingual,
    colors: z.object({
      primary: hexColor,
      primaryStrong: hexColor,
      onPrimary: hexColor,
      surface: hexColor,
      text: hexColor,
    }),
    font: z.enum(Object.keys(FONT_STACKS) as [FontStackKey, ...FontStackKey[]]),
    /** Opaque key resolved by the server to a private asset; never a URL supplied by the tenant. */
    logoAssetKey: z.string().regex(/^[a-z0-9-]{1,64}$/).nullable(),
    defaultLocale: z.enum(['ar', 'en']),
    supportContact: z.object({ phone: z.string().max(30).nullable(), email: z.string().email().nullable() }),
    legal: z.object({ privacyVersion: z.string().min(1), termsVersion: z.string().min(1) }),
    emergencyNotice: bilingual,
  })
  .strict();
export type PublicBranding = z.infer<typeof publicBrandingSchema>;

export const FEATURE_FLAGS = ['clinicVisits', 'telemedicine', 'homeServices', 'payments', 'notifications'] as const;
export type FeatureFlag = (typeof FEATURE_FLAGS)[number];

/** Secret *references* only (e.g. "secretmanager://tenant/x/stream"), never values. */
const secretRef = z.string().regex(/^secretref:\/\/[a-z0-9/_-]{1,200}$/);

export const privateConfigSchema = z
  .object({
    // Partial: an omitted flag is treated as disabled (fail closed).
    features: z.partialRecord(z.enum(FEATURE_FLAGS), z.boolean()),
    secretRefs: z.record(z.string().regex(/^[a-z_]{1,40}$/), secretRef),
  })
  .strict();
export type PrivateConfig = z.infer<typeof privateConfigSchema>;

// ---- WCAG 2.x relative luminance / contrast ----
function channel(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}
export function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

export interface ContrastIssue {
  pair: string;
  ratio: number;
}

/** Text pairs must meet 4.5:1 (WCAG 2.2 SC 1.4.3, normal text). Returns issues; empty = publishable. */
export function contrastIssues(b: PublicBranding): ContrastIssue[] {
  const pairs: [string, string, string][] = [
    ['text/surface', b.colors.text, b.colors.surface],
    ['onPrimary/primary', b.colors.onPrimary, b.colors.primary],
    ['onPrimary/primaryStrong', b.colors.onPrimary, b.colors.primaryStrong],
    ['primaryStrong/surface', b.colors.primaryStrong, b.colors.surface],
  ];
  return pairs
    .map(([pair, fg, bg]) => ({ pair, ratio: Math.round(contrastRatio(fg, bg) * 100) / 100 }))
    .filter((i) => i.ratio < 4.5);
}

/** Validate a config for publishing. Throws ZodError on schema failure; returns contrast problems. */
export function validateForPublish(branding: unknown, privateConfig: unknown) {
  const pub = publicBrandingSchema.parse(branding);
  const priv = privateConfigSchema.parse(privateConfig);
  return { branding: pub, privateConfig: priv, contrast: contrastIssues(pub) };
}

/**
 * Renderer-neutral design tokens: the validated tenant colors plus the enumerated font key. No new values — web maps
 * them to CSS variables below; a native renderer would map the same keys to its own style objects and fonts.
 */
export type BrandTokens = PublicBranding['colors'] & { font: FontStackKey };

export function brandTokens(b: PublicBranding): BrandTokens {
  return { ...b.colors, font: b.font };
}

/** Web mapping of each token to its CSS custom property (used by packages/ui/src/theme.css). */
export const BRAND_TOKEN_CSS_VARS: Readonly<Record<keyof BrandTokens, string>> = {
  primary: '--brand-primary',
  primaryStrong: '--brand-primary-strong',
  onPrimary: '--brand-on-primary',
  surface: '--brand-surface',
  text: '--brand-text',
  font: '--brand-font',
};

/** CSS custom properties for <html style>. Values are validated hex/enumerated stacks only. */
export function brandingCssVariables(b: PublicBranding): Record<string, string> {
  const t = brandTokens(b);
  const out: Record<string, string> = {};
  for (const k of Object.keys(BRAND_TOKEN_CSS_VARS) as (keyof BrandTokens)[]) {
    out[BRAND_TOKEN_CSS_VARS[k]] = k === 'font' ? FONT_STACKS[t.font] : t[k];
  }
  return out;
}

/** Features that may never be enabled while their integration is blocked (server-side override). */
export function effectiveFeatures(
  cfg: PrivateConfig,
  available: Readonly<Partial<Record<FeatureFlag, boolean>>>,
): Record<FeatureFlag, boolean> {
  const out = {} as Record<FeatureFlag, boolean>;
  for (const f of FEATURE_FLAGS) out[f] = cfg.features[f] === true && available[f] !== false;
  return out;
}
