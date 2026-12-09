# Twinport layout comparison

Captured on 2026-12-09 in Microsoft Edge 158.0.4370.61 using Playwright and the Cloudflare preview at commit `46c6b7d`. The deployed content security policy matches the submission baseline. The browser requested no web fonts. The dark captures use a fresh browser context with a light system preference. The light captures use the theme button and keep that choice across navigation.

| Viewport | Twinport homepage | Design reference homepage | Twinport docs | Design reference docs |
| --- | --- | --- | --- | --- |
| 390 × 844 | [Dark](homepage-390-dark.png), [light](homepage-390-light.png) | [Dark](../../../design-reference/home-390-dark.png), [light](../../../design-reference/home-390.png) | [Dark](getting-started-390-dark.png), [light](getting-started-390-light.png) | [Dark](../../../design-reference/installation-390-dark.png), [light](../../../design-reference/installation-390.png) |
| 1440 × 900 | [Dark](homepage-1440-dark.png), [light](homepage-1440-light.png) | [Dark](../../../design-reference/home-1440-dark.png), [light](../../../design-reference/home-1440.png) | [Dark](getting-started-1440-dark.png), [light](getting-started-1440-light.png) | [Dark](../../../design-reference/installation-1440-dark.png), [light](../../../design-reference/installation-1440.png) |

The reference image links resolve in the checkout that holds the gitignored Design_Reference. Its [capture log](../../../design-reference/screenshots.md) records the source URLs and viewport setup.

| Benchmark | Dark | Light |
| --- | --- | --- |
| 390 × 844 | [Screenshot](benchmark-390-dark.png) | [Screenshot](benchmark-390-light.png) |
| 1440 × 900 | [Screenshot](benchmark-1440-dark.png) | [Screenshot](benchmark-1440-light.png) |

## Region order

- At 1440 px, the Twinport docs top bar precedes the left navigation, main content and right table of contents. Their horizontal ranges are 96–336, 400–1064 and 1128–1344 px.
- The 1440 px reference shows a top bar, content and one right navigation rail. Twinport uses the three columns that Requirement 24.2 specifies. The captured reference and Twinport differ in visible desktop region order.
- At 390 px, both references place content under a compact top bar. Twinport docs place the collapsed table of contents above the first section, and the top bar opens the docs menu.
- The Twinport homepage uses a landing hero under the top bar. Every required hero element fits inside both viewports in both themes.

## Review

All twelve Twinport screenshots were visually reviewed. The document scroll width matched the viewport in every capture. Long shell examples scroll inside their code blocks on phones. Pages show the selected theme and fit without page-level horizontal scrolling or clipping.
