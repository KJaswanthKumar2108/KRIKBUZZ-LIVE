# BOUNDARY GREEN — Design System

**Product:** Krikbuzz Live  
**Themes:** Daylight (Light), Floodlight (Dark), System (OS-aware)  
**Tokens:** `apps/web/src/index.css` (`:root` / `.dark`) & `apps/web/tailwind.config.js`

## 1. Exact Color Palette

| Semantic Role | Daylight (Light) | Floodlight (Dark) |
| --- | --- | --- |
| Canvas (`--bg-canvas`) | `#F5F7F2` | `#0C1511` |
| Main Card (`--bg-card`) | `#FFFFFF` | `#14211A` |
| Elevated Card (`--bg-elevated`) | `#FFFFFF` | `#1A2B22` |
| Soft Pitch (`--bg-pitch`) | `#E8F1E8` | `#1D3025` |
| Selected Surface (`--bg-selected`) | `#DCE8D9` | `#263A2D` |
| Primary Text (`--text-primary`) | `#17251D` | `#EAF1EA` |
| Secondary Text (`--text-secondary`) | `#59675E` | `#A8B8AD` |
| Primary Green (`--accent-green`) | `#1E6B45` | `#8BCB68` |
| AI Teal (`--accent-teal`) | `#087F83` | `#5BC8B4` |
| Amber (`--semantic-amber`) | `#925A0B` | `#F4C36A` |
| Wicket / Error Red (`--semantic-red`) | `#B93832` | `#FF8177` |
| Border (`--border-subtle`) | `#DCE4DC` | `#293B30` |

## 2. Theme Engine
- **Zero-flash initialization**: Inline `<script>` in `apps/web/index.html` applies `.dark` and `data-theme` before first paint using `localStorage.getItem('krikbuzz_theme_v1')` (default `'system'`).
- **Non-destructive switching**: `useThemeStore` (`apps/web/src/stores/themeStore.ts`) updates DOM classes, `theme-color` meta, and CSS variables in place without reloading, disconnecting WebSockets, or resetting match/auth state.
- **System listener**: Subscribes to `prefers-color-scheme: dark` `change` events.

## 3. Typography & Accessibility (WCAG 2.2 AA)
- **Display**: `Manrope` (600/700/800) for scores and headings.
- **Body**: `Inter` (400/500/600/700) for commentary, chat, forms, and tables.
- **Tabular Numerals**: `.tabular-nums` on all scores, overs, run rates, sequence IDs, and tables.
- **No color-only status**: Ball outcomes (`W`, `6`, `4`, `wd`, `nb`, `b`, `lb`, runs) and status pills always pair color with explicit text labels and `aria-label`s.
- **Reduced motion**: `@media (prefers-reduced-motion: reduce)` disables transitions and animations.
