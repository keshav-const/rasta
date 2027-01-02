// Canonical public origin for absolute URLs (sitemap, robots, Open Graph). Set
// NEXT_PUBLIC_SITE_URL in Vercel when a custom domain goes live; until then the
// production Vercel URL is the canonical one.
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://khoj-beta-five.vercel.app").replace(/\/$/, "");
