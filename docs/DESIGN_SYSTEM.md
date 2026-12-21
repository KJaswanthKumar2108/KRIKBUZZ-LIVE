# FLOODLIT PAVILION — Design System

**Product:** Krikbuzz Live  
**Tokens Source:** `apps/web/src/index.css` (`:root` CSS variables) & `apps/web/tailwind.config.js`

## 1. Color Palette & Surface Hierarchy

| Token | Hex | Role |
| --- | --- | --- |
| Stadium Night (`stadium`) | `#07130F` | Primary page canvas with subtle floodlit radial atmosphere |
| Deep Pavilion (`pavilion`) | `#0D1E18` | Primary cards and panels (`Panel`) |
| Raised Pitch (`pitch`) | `#142A22` | Elevated inner panels, form inputs, table headers |
| Forest Edge (`forest`) | `#1D382D` | Hover states and secondary button surfaces |
| Border (`edge`) | `#263B31` | 1px structural borders and dividers |

## 2. Brand & Semantic Color Roles

| Token | Hex | Semantic Usage |
| --- | --- | --- |
| Boundary Lime (`boundary`) | `#C7F36B` | Primary CTAs, active navigation indicator, selected prediction bucket, 6-run ball chips, primary chart series |
| Scoreboard Teal (`teal`) | `#43D6B5` | Live status, AI insights (Ask the Match, AI commentary badges), 4-run ball chips, secondary chart series, healthy diagnostics |
| Championship Amber (`amber`) | `#F2B95F` | Warnings, pending predictions, over-lock indicators, extras (`wd`/`nb`), top-3 leaderboard ranks, fallback notices |
| Wicket Coral (`coral`) | `#F0786A` | Wickets (`W` chips & wicket counts), offline/error states, chat moderation rejections |

### Text & Contrast (WCAG 2.2 AA)
- **Primary (`#F3F6EF`)**: >13:1 contrast on `#0D1E18` and `#07130F`.
- **Secondary (`#A9B8AE`)**: >6.5:1 contrast on `#0D1E18` and >7.5:1 on `#07130F`.
- **On Boundary Lime (`#102016`)**: >11:1 contrast on `#C7F36B`.
- **On Scoreboard Teal (`#07130F`)**: >9:1 contrast on `#43D6B5`.

## 3. Typography & Numerals
- **Display**: `Manrope` (700/800) for headlines, score totals, and section headers.
- **Body**: `Inter` (400/500/600/700) for commentary, chat, forms, and tables.
- **Tabular Numerals**: `.tabular-nums` applied to all scores, overs, run rates, sequence numbers, countdowns, and leaderboard/analytics tables.

## 4. Reusable Components (`apps/web/src/components/ui.tsx`)
- `Panel`: Surface-layered container (`pavilion` default, `pitch` when `elevated`).
- `StatusPill`: Semantic pill (`lime`, `teal`, `amber`, `coral`, `neutral`) pairing icon + text label (never color-only).
- `EmptyState` & `SkeletonBlock`: Consistent loading and empty feedback across all routes.
- `getBallChipStyle`: Semantic ball outcome chips (`W` coral, `6` lime, `4` teal, `wd`/`nb` amber, runs neutral).
