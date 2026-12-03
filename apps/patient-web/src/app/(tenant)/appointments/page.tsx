import type { Appointment } from "@hl/contracts";
import { createTranslator, type Locale, type MessageKey } from "@hl/i18n";
import { Alert, ButtonLink, Icon } from "@hl/ui";
import { dateTime, type TenantFmt } from "@hl/i18n";
import { apiJson, getLocale, getMe, requireTenant } from "@hl/web-bff/server";
import { MarkRead } from "@/components/mark-read";
import { statusKey } from "@hl/patient-flow";

type Page = { items: Appointment[]; nextCursor: string | null };

/** Text status pill (the label carries the meaning; colour only reinforces it). */
const TONE: Record<string, string> = {
  confirmed: "bg-emerald-50 text-emerald-800 ring-emerald-600/30",
  checked_in: "bg-emerald-50 text-emerald-800 ring-emerald-600/30",
  completed:
    "bg-[var(--brand-soft)] text-[var(--brand-primary-strong)] ring-black/10",
  service_delivered:
    "bg-[var(--brand-soft)] text-[var(--brand-primary-strong)] ring-black/10",
  cancelled: "bg-red-50 text-red-800 ring-red-600/30",
  no_show: "bg-red-50 text-red-800 ring-red-600/30",
  expired: "bg-black/5 text-black ring-black/15",
};

function List({
  items,
  empty,
  locale,
  tenant,
}: {
  items: Appointment[];
  empty: string;
  locale: Locale;
  tenant: TenantFmt;
}) {
  const t = createTranslator(locale, tenant.country);
  if (items.length === 0) return <p>{empty}</p>;
  return (
    <ul className="grid gap-3">
      {items.map((a) => (
        <li
          key={a.id}
          className="grid gap-3 rounded-2xl border border-black/10 bg-white p-4 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-sm font-medium ring-1 ${TONE[a.status] ?? "bg-black/5 text-black ring-black/15"}`}
            >
              <span
                aria-hidden="true"
                className="size-1.5 rounded-full bg-current"
              />
              {t(statusKey(a.status))}
            </span>
            <span className="text-sm">
              {dateTime(a.startsAt, locale, tenant)}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--brand-soft)] text-[var(--brand-primary-strong)]"
            >
              <Icon name="user" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{a.provider.displayName[locale]}</p>
              <p className="text-sm">{a.service.name[locale]}</p>
            </div>
            <ButtonLink variant="secondary" href={`/appointments/${a.id}`}>
              {t("appointments.view")}
              <span className="sr-only"> — {a.service.name[locale]}</span>
            </ButtonLink>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** F05 patient dashboard: upcoming, past, updates. */
export default async function AppointmentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const view = (await searchParams).view === "history" ? "history" : "upcoming";
  const tenant = await requireTenant();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  const me = await getMe();
  if (me.kind !== "ok") {
    return (
      <div className="grid gap-4">
        <h1 className="text-2xl font-bold">{t("appointments.title")}</h1>
        <Alert tone="warning">{t("error.unauthenticated")}</Alert>
        <div>
          <ButtonLink href="/api/v1/auth/login?returnTo=/appointments">
            {t("auth.signIn")}
          </ButtonLink>
        </div>
      </div>
    );
  }
  const [up, past, notes] = await Promise.all([
    apiJson<Page>("/api/v1/appointments?scope=upcoming"),
    apiJson<Page>("/api/v1/appointments?scope=past"),
    apiJson<{
      items: {
        id: string;
        templateKey: string;
        createdAt: string;
        read: boolean;
      }[];
    }>("/api/v1/notifications/me"),
  ]);
  const fmt = {
    country: tenant.country,
    timezone: tenant.timezone,
    currency: tenant.currency,
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <Icon
            name="calendar"
            className="size-6 text-[var(--brand-primary-strong)]"
          />
          {t("appointments.title")}
        </h1>
        <ButtonLink href="/services">
          {t("appointments.bookAnother")}
        </ButtonLink>
      </div>
      {/* Reference segmented control; only views the API supports (no separate "pending" list exists). */}
      <nav
        aria-label={t("appointments.viewsLabel")}
        data-testid="appointments-tabs"
      >
        <ul className="grid grid-cols-2 gap-1 rounded-2xl bg-black/5 p-1">
          {(
            [
              [
                "upcoming",
                "/appointments",
                "appointments.tabUpcoming",
                "calendar",
              ],
              [
                "history",
                "/appointments?view=history",
                "appointments.tabHistory",
                "list",
              ],
            ] as const
          ).map(([v, href, key, icon]) => (
            <li key={v}>
              <a
                href={href}
                aria-current={view === v ? "page" : undefined}
                className={`flex min-h-11 items-center justify-center gap-2 rounded-xl text-sm ${view === v ? "bg-white font-semibold text-[var(--brand-primary-strong)] shadow-sm" : ""}`}
              >
                <Icon name={icon} className="size-4" />
                {t(key)}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {view === "upcoming" ? (
        <section aria-labelledby="up-h" className="grid gap-3">
          <h2 id="up-h" className="text-xl font-semibold">
            {t("appointments.upcoming")}
          </h2>
          {up.kind === "ok" ? (
            <List
              items={up.data.items}
              empty={t("appointments.emptyUpcoming")}
              locale={locale}
              tenant={fmt}
            />
          ) : (
            <Alert tone="error">{t("error.generic")}</Alert>
          )}
        </section>
      ) : null}
      {view === "upcoming" ? (
        <section aria-labelledby="notes-h" className="grid gap-2">
          <h2 id="notes-h" tabIndex={-1} className="text-xl font-semibold">
            {t("appointments.notifications")}
          </h2>
          {notes.kind === "ok" && notes.data.items.length > 0 ? (
            <ul className="grid gap-1" data-testid="notifications">
              {notes.data.items.slice(0, 5).map((n) => (
                <li key={n.id} className="flex flex-wrap items-center gap-2">
                  {/* Generic, non-PHI copy rendered from a template key. */}
                  {!n.read ? (
                    <span className="rounded bg-amber-100 px-2 text-sm font-semibold text-amber-950">
                      {t("notifications.unread")}
                    </span>
                  ) : null}
                  <span id={`note-${n.id}`}>
                    {t(`notification.${n.templateKey}` as MessageKey)}
                  </span>{" "}
                  <span className="text-sm">
                    ({dateTime(n.createdAt, locale, fmt)})
                  </span>
                  {!n.read && me.kind === "ok" ? (
                    <MarkRead
                      id={n.id}
                      describedBy={`note-${n.id}`}
                      focusAfter="notes-h"
                      csrfToken={me.me.csrfToken}
                      locale={locale}
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p>{t("notification.empty")}</p>
          )}
        </section>
      ) : null}
      {view === "history" ? (
        <section aria-labelledby="past-h" className="grid gap-3">
          <h2 id="past-h" className="text-xl font-semibold">
            {t("appointments.past")}
          </h2>
          {past.kind === "ok" ? (
            <List
              items={past.data.items}
              empty={t("appointments.emptyPast")}
              locale={locale}
              tenant={fmt}
            />
          ) : (
            <Alert tone="error">{t("error.generic")}</Alert>
          )}
        </section>
      ) : null}
    </div>
  );
}
