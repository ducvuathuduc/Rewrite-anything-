# Credits

This file names the author and the licence of every image, font and icon file in `site/` (Requirement 24.3).
The site check reads it, so add a row whenever you add such a file.

## Fonts

| File | Family | Author | Licence | Source |
| --- | --- | --- | --- | --- |
| `fonts/inter-latin-var.woff2` | Inter 4.1, variable (`wght` 100 to 900, `opsz` 14 to 32) | The Inter Project Authors (Rasmus Andersson) | SIL Open Font License 1.1, text in `fonts/LICENSE-Inter.txt` | https://github.com/rsms/inter/releases/tag/v4.1, file `web/InterVariable.woff2` |
| `fonts/jetbrains-mono-latin-var.woff2` | JetBrains Mono 2.304, variable (`wght` 100 to 800) | The JetBrains Mono Project Authors | SIL Open Font License 1.1, text in `fonts/LICENSE-JetBrainsMono.txt` | https://github.com/JetBrains/JetBrainsMono/releases/tag/v2.304, file `fonts/variable/JetBrainsMono[wght].ttf` |

Both files are subsets made with fontTools `pyftsubset` (Basic Latin, Latin-1 and common punctuation; JetBrains Mono also keeps box-drawing characters).
Neither licence declares a Reserved Font Name, so the subsets keep the family names.
Each licence file ships next to its font, as OFL 1.1 condition 2 requires.

## Images and icons

| File | What it is | Author | Licence |
| --- | --- | --- | --- |
| `assets/logo-dark.svg` | Twinport logo, bracket pair with a check, for dark backgrounds | Twinport project | MIT, see `LICENSE` |
| `assets/logo-light.svg` | Twinport logo for light backgrounds | Twinport project | MIT, see `LICENSE` |
| `assets/wordmark-dark.svg` | "TWINPORT" pixel wordmark for dark backgrounds | Twinport project | MIT, see `LICENSE` |
| `assets/wordmark-light.svg` | "TWINPORT" pixel wordmark for light backgrounds | Twinport project | MIT, see `LICENSE` |
| `assets/icons.svg` | Pixel icon sprite: sun, moon, menu, close, copy, search, check | Twinport project | MIT, see `LICENSE` |
| `assets/mark.svg` | Earlier project mark, used as the old favicon | Twinport project | MIT, see `LICENSE` |
| `assets/header-dark.svg` | Earlier README header art, dark | Twinport project | MIT, see `LICENSE` |
| `assets/header-light.svg` | Earlier README header art, light | Twinport project | MIT, see `LICENSE` |
| `assets/architecture.svg` | Architecture diagram | Twinport project | MIT, see `LICENSE` |
| `assets/demo.gif` | Terminal recording of a project run | Twinport project | MIT, see `LICENSE` |

The logo, the wordmark and the icons are drawn from scratch as square cells on an integer grid.
No Charm logo, wordmark, mascot, artwork, font or icon file is used or traced.
