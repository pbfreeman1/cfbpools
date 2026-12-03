import Link from "next/link";

export function Flash({ saved, error }: { saved?: string; error?: string }) {
  if (!saved && !error) return null;
  return (
    <p
      className={`mb-4 rounded-md px-3 py-2 text-sm ${
        error ? "bg-dead/10 text-dead" : "bg-alive/10 text-alive"
      }`}
    >
      {error ?? saved}
    </p>
  );
}

export function AdminBowlTabs({ active }: { active: "overview" | "games" | "entries" | "exclusions" }) {
  const tabs = [
    ["overview", "/admin/bowl", "Overview"],
    ["games", "/admin/bowl/games", "Games & Lines"],
    ["entries", "/admin/bowl/entries", "Entries"],
    ["exclusions", "/admin/bowl/exclusions", "Exclusions"],
  ] as const;
  return (
    <div className="no-scrollbar mb-6 flex gap-1 overflow-x-auto border-b border-edge">
      {tabs.map(([key, href, label]) => (
        <Link
          key={key}
          href={href}
          className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-semibold ${
            active === key ? "border-bowl-500 text-bowl-300" : "border-transparent text-muted hover:text-ink"
          }`}
        >
          {label}
        </Link>
      ))}
      <Link href="/bowl" className="ml-auto whitespace-nowrap px-3 py-2 text-sm text-muted hover:text-ink">
        View pool &rarr;
      </Link>
    </div>
  );
}

export function Card({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="mb-6 rounded-xl border border-edge bg-surface p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-display text-lg font-semibold uppercase tracking-wide text-ink">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export const inputCls =
  "w-full rounded-md border border-edge bg-app px-2 py-1.5 text-sm text-ink placeholder:text-muted focus:border-bowl-500 focus:outline-none";
export const labelCls = "mb-1 block text-xs font-medium text-muted";
export const btnCls =
  "rounded-md bg-bowl-500 px-4 py-1.5 text-sm font-semibold text-white transition hover:bg-bowl-600 disabled:opacity-50";
export const btnGhostCls =
  "rounded-md border border-edge px-3 py-1.5 text-sm font-medium text-ink transition hover:bg-surface-hover";
