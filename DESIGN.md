# Field Desk — design system

**World:** esports broadcast graphics, minimal. Score bugs, slanted name plates, VS match cards and tabular numbers. Two themes on one system: **dark graphite + safety orange** (the default, tournament night) and **warm light + burnt orange** (for bright shop light), switched per device in the top bar. The venue TV is always the dark one. Replaced the earlier cream-paper / serif / red editorial look, then a violet trial the owner rejected (2026-12-04).

Source of truth: `src/styles/base.css` (tokens, primitives). Every other stylesheet reads these tokens.

## Colour

Restrained: one strong colour (orange), each status colour has one job. Never violet, indigo or blue as the accent.

| Token | Dark (default) | Light | Job |
|---|---|---|---|
| `--paper` | `#18191b` | `#f4f1ea` | page ground |
| `--paper-2` / `--paper-3` | `#222427` / `#2e3034` | `#ebe6dc` / `#ded7c9` | panels, tag plates |
| `--card` | `#222427` | `#fbfaf7` | station and match cards |
| `--ink` / `--ink-2` | `#eff0f1` / `#c9ccd1` | `#17140f` / `#3d372e` | text, primary button, plates |
| `--muted` | `#a4a8b0` | `#6a6255` | secondary text |
| `--accent` | `#ff4a1f` safety orange | `#b23c0a` burnt orange | actions, "now", live station plate, the player's own card ("you") |
| `--live` | `#ff3045` | `#d61f2c` | the LIVE dot only (never text) |
| `--ok` | `#3fcf8e` | `#1f6b3a` | won, checked in, open |
| `--warn` | `#f5b14c` | `#8a4d00` | up next, waiting, before release |

**`--on-*` tokens** (`--on-ink`, `--on-accent`, `--on-ok`, `--on-warn`) are the text colour for a plate of that colour: graphite `#18191b` in dark, white in light. Use them instead of `#fff` on any filled plate or button, so it reads in both themes.

Contrast: every text colour is ≥4.5:1 on `--paper`, `--paper-2` and `--card` in its theme (lowest: dark accent on cards 4.6:1, light muted on `--paper-2` 4.8:1); plates ≥5.2:1. The accessibility scan reports no violations on the player, check-in and TV pages.

## Themes

- `:root` holds **light**, because exported reports and printing inline `base.css` and need a light page. `:root[data-theme='dark']` overrides.
- `index.html` sets `data-theme` before paint from `localStorage['fd.theme']` (`'light'` or anything else → dark), and the meta `theme-color`.
- The switch is `ThemeToggle` in `src/components/ui.tsx` (sun/moon button in the staff top bar). Player pages follow the saved choice, default dark.
- The venue TV's views: Rounds, Full bracket, Split bracket (two halves meeting at the final — the broadcast layout). The Follow-on-your-phone QR is part of the TV header (right end, after a rule), on a small white tile for its quiet zone; never a floating card.
- Always dark, whatever the device choice: the venue TV (`.scr`, `.pb.pb-screen` in `screen.css`) and the venue board (`.board` in `app.css`), by token overrides only.

## Type

One family: **Geist** (400–800). Headings and player names bold (700–800), tight tracking (−0.03em). Labels: Geist 600, 11px, uppercase, +0.06em. Numbers are tabular everywhere (`font-variant-numeric: tabular-nums` on body). **Geist Mono** (`--code`) only for links and codes. `--serif` and `--mono` are kept as aliases of the sans so nothing falls back to a browser default.

Page title: 34px on phones, 46px from 720px; the page's meta line (campaign, kind of page, date) sits under the title, never above it — the player check-in page too.

## Shape and signature

- Corners square or 2px. Page header ends in a 2px ink rule.
- **The broadcast plate** — the signature: `clip-path` parallelogram leaning by `--slant` (7px), text upright. Used for `.chip` tags (LIVE, OPEN, UP NEXT), station names (ink plate; orange when live).
- Match cards: card ground, seed square, bold name, W badge in green; the player's own match in orange.

## Motion

Short and functional (120–320ms): tap feedback, toasts, the check-in count bump, live dots pulsing. Respect `prefers-reduced-motion`.

## Don'ts

No violet/indigo/blue accent, no serif display, no cream-paper editorial look, no monospace on labels, no neon glow, no gradients or glass, no label above a page title, no hardcoded `#fff` text on a plate (use `--on-*`).
