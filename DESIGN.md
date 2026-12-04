# Field Desk — design system

**World:** esports broadcast graphics, minimal. Score bugs, slanted name plates, VS match cards and tabular numbers — on a clean, cool light ground so phones read well under shop lights. The venue TV is the same system dark. Replaced the earlier cream-paper / serif / red editorial look (2026-12-04).

Source of truth: `src/styles/base.css` (tokens, primitives). Every other stylesheet reads these tokens.

## Colour

Restrained: cool neutrals, one strong colour, each status colour has one job.

| Token | Value | Job |
|---|---|---|
| `--paper` | `#f4f5f8` | page ground |
| `--paper-2` / `--paper-3` | `#ebedf2` / `#dfe2e9` | panels, tag plates |
| `--card` | `#ffffff` | station and match cards |
| `--ink` / `--ink-2` | `#0e1015` / `#353a45` | text, primary button, dark plates |
| `--muted` | `#5b616d` | secondary text (≥4.8:1 on every ground) |
| `--accent` | `#5531d9` | electric violet: actions, "now", live station plate, the player's own card ("you") |
| `--live` | `#c21f26` | the LIVE dot only |
| `--ok` | `#176b41` | won, checked in, open |
| `--warn` | `#8a4d00` | up next, waiting, before release |

TV (`.scr`, `.pb.pb-screen` in `screen.css`): graphite `#0d0f14` / `#161a22`, text `#f2f3f7`, muted `#a3a9b6`, violet `#9d84ff`, green `#5fd49a`, amber `#f0b25a`, red `#ff5a5f` — token overrides only.

All text colours meet WCAG AA (4.5:1) on their grounds; checked with the accessibility scan.

## Type

One family: **Geist** (400–800). Headings and player names bold (700–800), tight tracking (−0.03em). Labels: Geist 600, 11px, uppercase, +0.06em. Numbers are tabular everywhere (`font-variant-numeric: tabular-nums` on body). **Geist Mono** (`--code`) only for links and codes. `--serif` and `--mono` are kept as aliases of the sans so nothing falls back to a browser default.

Page title: 34px on phones, 46px from 720px; the page's meta line (campaign, kind of page) sits under the title, never above it.

## Shape and signature

- Corners square or 2px. Page header ends in a 2px ink rule.
- **The broadcast plate** — the signature: `clip-path` parallelogram leaning by `--slant` (7px), text upright. Used for `.chip` tags (LIVE, OPEN, UP NEXT), station names (dark plate; violet when live).
- Match cards: white card, seed square, bold name, W badge in green; the player's own match in violet.

## Motion

Short and functional (120–320ms): tap feedback, toasts, the check-in count bump, live dots pulsing. Respect `prefers-reduced-motion`.

## Don'ts

No serif display, no cream paper, no monospace on labels, no neon-on-black, no gradients or glass, no label above a page title.
