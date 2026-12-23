---
name: keeping-pages-fast
description: Guides keeping web pages fast for the people who load them, measured by Core Web Vitals (LCP, INP, CLS at the 75th percentile) and bundle size. Covers measuring before changing, the largest image and fonts, long tasks that slow interactions, layout shift, code splitting and budgets, images, third-party scripts and caching headers, with the framework's own tools when a stack pack covers them. Use when a change adds a route, a heavy dependency, images, fonts, a third-party script or a large list, when a budget fails, or when the person says a page is slow, mentions Lighthouse, Core Web Vitals, LCP, INP, CLS or bundle size. Not for build and CI time (speeding-up-builds, tuning-pipelines), backend latency (instrumenting-services), or accessibility (making-uis-accessible).
---

# Keeping pages fast

Speed is what the person's phone experiences, not what the developer's laptop shows. Google ranks by field data at the 75th percentile, and Lighthouse runs in a lab; use the lab to find causes and the field to know whether it matters. Measure first, change one thing, measure again: a performance change without a before and after number is a guess.

Framework specifics (Angular `@defer` and `NgOptimizedImage`, Next.js `next/image` and server components, Flutter web renderers) live in the stack pack for that framework; this skill is what holds across them.

## Targets

| Metric | Good (p75) | What it measures | Usual cause when bad |
|---|---|---|---|
| LCP, Largest Contentful Paint | 2.5 s or less | when the main content shows | big or late hero image, render-blocking CSS or fonts, client-only rendering, slow server response |
| INP, Interaction to Next Paint | 200 ms or less | how fast the page reacts to taps and keys | long JavaScript tasks, heavy handlers, large re-renders, third-party scripts |
| CLS, Cumulative Layout Shift | 0.1 or less | how much things jump | images and embeds without size, late banners, web fonts swapping, content injected above |

The project's own limits (`ui.budgets` in the config, `budgets` in `angular.json`, a bundle-size check in CI) come first; these are the defaults when there are none.

## Build it fast

- **The LCP element loads first.** Find it (Lighthouse names it). If it is an image: no `loading="lazy"`, add `fetchpriority="high"`, serve it at the displayed size. If it is text: the font loads early (`<link rel="preload">` for the one weight used above the fold) with `font-display: swap` or `optional`.
- **Ship less JavaScript on first load.** Split by route and by below-the-fold or rarely used parts; import heavy libraries (charts, editors, maps, date libraries) only where used; check that a new dependency is tree-shakable and how much it adds (the bundler's stats file, `source-map-explorer` or the framework's analyzer).
- **Keep tasks short.** Work over 50 ms on the main thread delays the next interaction. Break loops with `await scheduler.yield()` (or a `setTimeout` fallback), move pure computation to a Web Worker, debounce input handlers, and render long lists virtually.
- **Reserve space.** `width` and `height` (or `aspect-ratio`) on every image, video and iframe; fixed slots for banners and ads; skeletons shaped like the content (`composing-screens`).
- **Images:** AVIF or WebP, `srcset` and `sizes` so phones get small files, lazy loading for what is below the fold, the framework's image component when there is one.
- **Third-party scripts** (analytics, chat, tag managers) load after the page is interactive (`defer`, `async`, or the framework's script strategy) and are reviewed when added, because each one runs on every visit.
- **Caching:** hashed file names served with a long `Cache-Control: max-age=31536000, immutable`; HTML not cached long; compression (Brotli or gzip) on text responses. These are server or CDN settings; name them in the reply when the change depends on them.

## Check it

1. **Lab:** Lighthouse on the changed page in mobile mode, through the Chrome DevTools MCP when installed (`checking-ui`, section 4) or `npx lighthouse <url> --only-categories=performance --form-factor=mobile --output=json`. Compare with the same run on the base branch; report LCP, CLS, Total Blocking Time (the lab stand-in for INP) and the transfer size.
2. **Bundle:** the build's size report for the touched entry points, before and after. A budget error is fixed by finding what grew, not by raising the limit (raising it is the person's decision, with the number).
3. **Field,** when the project collects it (the `web-vitals` library sending to analytics, a RUM vendor, CrUX for public sites): read the p75 after release, since lab numbers do not prove the change helped real users.

Report each finding with the metric, the before and after numbers, and the cause.

## Suggestions

- **Field data with the `web-vitals` library** sent to the analytics or logs the project already has. Cost: a small dependency and a dashboard; without it nobody knows the real p75.
- **A bundle-size budget in CI** for the main entry points. Cost: a config entry and deciding the number with the team.
- **Lighthouse CI on pull requests** for the main routes. Cost: a CI job of a minute or two and some noise between runs; set assertions on ranges, not exact scores.
- **Prerendering or server rendering** for content pages that render only on the client. Cost: a server or build step and code that must run without `window`; a migration, so only when LCP is the measured problem.

## This project

<!-- setup: rendering mode (client only, server rendering, static), the bundler and where its size report comes from -->
<!-- setup: budgets that exist (ui.budgets, angular.json budgets, CI bundle check) and the main routes to measure -->
<!-- setup: field data source (web-vitals, RUM vendor, CrUX) or "none" -->
<!-- setup: suggestions declined and why -->

## Examples

1. **"Add a hero image to the home page"**. Acceptance: the image has width and height, `fetchpriority="high"`, no lazy loading, a modern format with `srcset`; Lighthouse mobile before and after shows LCP not worse, and the numbers are in the reply.
2. **"Add a chart library to the dashboard"**. Acceptance: the library is imported only by the dashboard route (lazy), the bundle report shows the main entry unchanged, and the size added to the dashboard chunk is stated.
3. **"The search box feels laggy"**. Acceptance: a profile or Total Blocking Time reading names the long task (for example filtering 5,000 items on each key), the fix (debounce and virtual list, or a worker) is measured before and after, and nothing unrelated is changed.

## Maintenance

- Sources, checked 2026-12-23: [web.dev Core Web Vitals](https://web.dev/articles/vitals), [INP](https://web.dev/articles/inp), [optimize LCP](https://web.dev/articles/optimize-lcp), [CLS](https://web.dev/articles/cls), [scheduler.yield](https://developer.chrome.com/blog/use-scheduler-yield), [scheduler.yield support](https://caniuse.com/mdn-api_scheduler_yield) (read 2026-12-23), [DebugBear, 2026 in web performance](https://www.debugbear.com/blog/2026-in-web-performance) (2026-12-21), [addyosmani performance-optimization](https://github.com/addyosmani/agent-skills), [Vercel react-best-practices](https://github.com/vercel-labs/agent-skills).
- Known limits: `scheduler.yield` ships in Chromium 129+ and Firefox 142+ but not Safari, so keep the `setTimeout` fallback; Lighthouse scores vary between runs, so compare several runs or the metrics, not one score.
- Re-check when Google changes a Core Web Vital or its threshold (INP replaced FID in March 2024; thresholds still LCP 2.5 s, INP 200 ms, CLS 0.1 through 2026). Chrome 151 (July 2026) reports soft navigations separately and CrUX has published experimental soft-navigation metrics since October 2026; for a single-page app, check whether the project's field data counts route changes before comparing with older numbers.
