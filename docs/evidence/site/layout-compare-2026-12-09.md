# Twinport layout comparison

Captured on 2026-12-09 with Playwright driving Microsoft Edge 158.0.4370.61 headless, device scale 1, against a local static server of `site/` on branch `tw/site2`. Crush was captured the same day from https://crush.charm.land/ and https://crush.charm.land/installation at the same viewports. The browser loads no web font, because the site's CSP sends `font-src 'none'`. Text uses the system stack `"Segoe UI Variable Display", "Segoe UI Variable Text", system-ui, -apple-system, "Helvetica Neue", Roboto, sans-serif`, the closest installed grotesk to Crush's typeface on Windows, Apple and Android.

Each Twinport dark capture ran in a browser context whose system preference was light, and each light capture in a context whose system preference was dark. The theme in every image therefore comes from the stored choice, never from the system setting.

## Screenshots

| Page | 390 × 844 | 1440 × 900 |
| --- | --- | --- |
| Homepage | [dark](homepage-390-dark.png), [light](homepage-390-light.png) | [dark](homepage-1440-dark.png), [light](homepage-1440-light.png) |
| Getting started | [dark](getting-started-390-dark.png), [light](getting-started-390-light.png) | [dark](getting-started-1440-dark.png), [light](getting-started-1440-light.png) |
| Benchmark | [dark](benchmark-390-dark.png), [light](benchmark-390-light.png) | [dark](benchmark-1440-dark.png), [light](benchmark-1440-light.png) |

The side-by-side images (Twinport on the left, Crush on the right, same viewport and theme) are in the gitignored `media/smoke/compare/` folder of the worktree: `home-{1440,390}-{dark,light}[-full].png` and `docs-{1440,390}-{dark,light}[-full].png`. The docs pair puts Twinport's Install page next to Crush's Installation page. The Crush captures and the measurement notes stay in the gitignored `design-reference/` folder (`crush-*.png`, `crush-measurements.md`).

## Measured regions at 1440 × 900 (x, y, width, height in CSS px)

| Region | Crush | Twinport | Difference |
| --- | --- | --- | --- |
| Shell | x 120, width 1200 | x 120, width 1200 | 0 |
| Top bar | height 64, padding 12 / 24, sticky | height 64, padding 12 / 24, sticky | 0 |
| Brand row | 144, 12, height 40 | 144, 12, height 40 | 0 |
| H1 | 144, 88, height 65, 57.6 px, weight 800 | 144, 88, height 65, 57.6 px, weight 800 | 0 |
| Lede | 144, 169, width 640, 16 / 24 px | 144, 169, width 640, 16 / 24 px | 0 |
| Content column | x 144, width 808 | x 144, width 808 | 0 |
| Terminal screenshot | width 808, radius 8 | width 808, radius 8 | 0 |
| Callout | width 808, padding 14.4 / 16, radius 19.2 | width 808, padding 14.4 / 16, radius 19.2 | 0 |
| H2 | height 57, 24 / 32 px, rule above, padding-top 24 | height 57, 24 / 32 px, rule above, padding-top 24 | 0 |
| Sidebar | x 1032, width 288, sticky under the top bar | x 1032, width 288, sticky under the top bar | 0 |
| Sidebar link | height 33, 15 px, weight 520 | height 35, 15 px, weight 520 | 2 |
| Sidebar group label | height 35, 16 px, weight 735 | height 36, 16 px, weight 735 | 1 |
| Next card | padding 12 / 16, radius 24, full width when alone | padding 12 / 16, radius 24, full width when alone | 0 |

At 390 × 844 both sites use a 64 px top bar, 20 px side gutters, a 50.4 px H1 with 54.4 px line height and a fixed "Menu" button at the bottom right that opens the page list. Crush shows an "On this page" strip under its top bar, so its H1 starts at y 125. Twinport's Homepage has no such strip and starts its H1 at y 96. On the docs pages, Twinport puts the collapsed "On this page" control above the first H2, as Requirement 26.3 asks.

## Region order

Both sites show, from top to bottom: top bar (logo, wordmark and "Docs" badge on the left; GitHub, search and theme controls on the right), H1, one-line lede, a large dark terminal screenshot, a "Note" callout, then H2 sections with a hairline above each. The Twinport Homepage adds the install command, its copy button and the Getting started link between the lede and the screenshot, because Requirement 25.1 puts them in the first screen.

At 1024 px and wider, both sites put the content on the left and one sidebar on the right. The sidebar lists the pages, nests the current page's headings under the active item on a thin rule, and folds the other pages into collapsible groups with a chevron. This follows the Owner's instruction of 2026-12-09 and differs from the left navigation, content and right table of contents order that Requirement 24.2 and the first version of this record describe. The right sidebar holds every H2 and H3 of the page, in document order, which covers the table of contents of Requirement 26.2.

## Checks

- Every one of the 12 screenshots shows the theme named in its file name, and the document scroll width equals the viewport width (390 or 1440) in all 12.
- At 390 px every button, copy button, theme toggle, "On this page" control and navigation link outside running text has a tap area of at least 44 × 44 px. Paragraph and list text is 16 px.
- The copy button put `npm install -g .` on the clipboard, showed "Copied" within 300 ms and returned to "Copy" after about 2 s.
- The theme toggle switched to light on the Enter key, and the choice held after a reload.
- The search control found "Safety" as a page and as a Homepage section; Escape closed it.
- With JavaScript off, the page stayed dark on a light system setting, the theme toggle, copy and search buttons stayed hidden, and the "On this page" control opened with its links.
- All 12 screenshots were reviewed by eye: no clipping, no overlap and no page-level horizontal scroll.

The look still needs the Owner's approval before the merge (Requirement 24.8).
