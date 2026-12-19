import Link from "next/link";
import { SiteHeader } from "@/app/_components/site-header";
import { SiteFooter } from "@/app/_components/SiteFooter";
import { PageTexture } from "@/app/_components/PageTexture";

// Branded 404 (audit P2.4). Rendered when a route segment calls notFound() — e.g. an
// unknown city/POI slug — instead of the unstyled default.
export default function NotFound() {
  return (
    <div className="min-h-screen">
      <PageTexture />
      <SiteHeader />
      <main className="mx-auto flex min-h-[60vh] max-w-2xl flex-col items-center justify-center px-6 pt-28 text-center">
        <p className="font-mono text-sm uppercase tracking-widest text-ink-mute">404</p>
        <h1 className="mt-3 font-display text-4xl font-semibold text-ink sm:text-5xl">
          We couldn&rsquo;t find that.
        </h1>
        <p className="mt-3 max-w-md text-ink-soft">
          The place, city or page you&rsquo;re looking for isn&rsquo;t in the graph — it may
          have moved, or the link may be off.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/"
            className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-paper transition hover:bg-ink/90"
          >
            Back to home
          </Link>
          <Link
            href="/developers"
            className="rounded-lg border border-line px-4 py-2 text-sm font-medium text-ink transition hover:border-ink/30"
          >
            Explore the API
          </Link>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
