# FAJT Hours Tracking — Site Design System

This document is the source of truth for design tokens, themes, motion, accessibility, copy, and browser support for **FAJT Hours Tracking**. All agents must read this file alongside `AGENTS.md` before changing UI, copy, or styling.

---

## 1. Product Purpose & Tone

- **Audience:** Singapore MOE Flexi-Adjunct (FAJT) teachers tracking worked hours across two monthly pay cycles (1st–15th and 16th–end of month) on iPhone (installed PWA) and Mac/desktop.
- **Role:** Calm, daily-use personal utility tool. Open directly into live pay-cycle and today controls — never behind a marketing banner or hero splash.
- **Voice & Copy:** Plain English, active voice, sentence case, consistent verbs (button label matches toast/outcome), user perspective (never internal system jargon). Errors explain what went wrong and how to fix it.

---

## 2. Visual Direction & Layout — Option A: Refined Current (Locked)

- **Silhouette:** Preserve the calm, soft-rounded single-column card stack (`max-width: 780px`, `24px` outer cards, dark focal Pay Cycle panel above raised surface cards for Today, Calendar, and Hours this cycle).
- **Direct headings, zero decorative chrome:** Start sections directly with sentence-case `<h1>` / `<h2>` headings — no tracked-out `ALL CAPS` eyebrow kickers, no redundant non-interactive header pills, and no nested card-in-card cages (use a single inset hairline strip inside Today rather than 3 bordered sub-cards).
- **Typography discipline (system UI + 3 body sizes):**
  - Single font family: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif` (native optical sizing and tracking across iOS/macOS/Windows/Linux; never reference an unloaded web font).
  - Primary greeting `<h1>`: `clamp(1.625rem, 5vw, 2.125rem)` (`-0.03em` tracking, `text-wrap: balance`).
  - Three consistent body scale steps below `<h1>`:
    - `--text-h2: 1.1875rem` (`19px`, section headings, `-0.02em` tracking, `text-wrap: balance`)
    - `--text-body: 0.9375rem` (`15px`, body copy, buttons, inputs, list titles)
    - `--text-sm: 0.8125rem` (`13px`, secondary labels, metadata, timestamps — minimum size above the fold)
  - Metric figures (`1.3125rem`–`1.5rem`, bold) and all durations (`71h 30m`), times (`07:45–18:15`), calendar dates, and list totals must use `font-variant-numeric: tabular-nums`.
- **Balanced Pay Cycle layout:** Header shows cycle dates + quiet payable-days count (no redundant total pill). Below the progress bar: a balanced 3-column stat row (`Clocked` highlighted, `Hours left` / `Above target`, `Maximum`) above a full-width daily pace row (`Daily average needed` + available days on left, duration figure on right) — zero empty orphan slots.
- **Safe areas & touch targets:** Respect `env(safe-area-inset-top)` / `env(safe-area-inset-bottom)`, use `dvh` over `vh`, and keep all interactive controls `>= 44×44px` (`touch-action: manipulation`, `-webkit-tap-highlight-color: transparent`).

---

## 3. Color Themes & Light/Dark Mode (Locked)

### Six Japanese Palettes + System Auto Mode
Keep all **6 per-device palettes** stored in `localStorage` (`fajt-theme-v1`), plus add a **`System`** option that follows the device's `prefers-color-scheme` (defaulting to `Seiheki` in light mode and `Fukamidori` in dark mode):

| Theme ID | Name | Japanese | Mode | Background `--bg` | Panel `--panel` | Accent `--accent` | Worked `--mint-dark` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `system` *(default)* | System | 自動 | Follows OS | `seiheki` / `fukamidori` | `seiheki` / `fukamidori` | `seiheki` / `fukamidori` | `seiheki` / `fukamidori` |
| `seiheki` *(default light)* | Teal & Pine | 青碧 | Light | `#eef2ec` | `#163f3b` | `#2f915f` | `#237a5c` |
| `nando` | Forest & Teal | 納戸 | Light | `#eef2eb` | `#173a2b` | `#1f8f88` | `#256b56` |
| `koke` | Moss & Forest | 苔 | Light | `#f1f0e5` | `#233820` | `#5f7d34` | `#3f7d52` |
| `seiji` | Celadon | 青磁 | Light | `#eef4ef` | `#2f5651` | `#3f8f79` | `#3d8b76` |
| `fukamidori` *(dark)* | Deep Forest | 深緑 | Dark | `#101a15` | `#1b2c22` | `#57c08c` | `#3f9e73` |
| `original` | Teal & Coral | 現行 | Light | `#f4f5ef` | `#102a27` | `#f06c45` | `#23765c` |

### Required Theme & Semantic Token Rules
- **Synchronize `color-scheme`:** Maintain `<meta name="color-scheme" content="light dark">` in `<head>`, update its `content` (`"light"`, `"dark"`, or `"light dark"`) in the pre-paint inline script and `applyTheme()`, and mirror it on `:root` in CSS so native scrollbars, checkboxes, and date pickers match dark mode.
- **Sync `<meta name="theme-color">`:** Always match the active theme's header/panel background.
- **No hardcoded light-only status hexes:** Semantic states — **danger** (`--danger`, `--danger-bg`, `--danger-border`), **warning** (`--warn`, `--warn-bg`), **disabled** (`--disabled-bg`, `--disabled-text`), and **sync pill tones** (`ok`, `busy`, `warn`, `error`, `idle`) — must be CSS custom properties with WCAG AA (`>= 4.5:1`) contrast in both light themes and `fukamidori` dark mode.
- **Strict semantic color separation:** Never apply danger/red styling to non-destructive controls (such as Sync or Sample Testing rows).

---

## 4. Interaction, Motion & Accessibility (Locked)

- **Native modal dialogs:** Use `<dialog>` with `showModal()` (native focus trap, inert background, top layer, `Esc` and mobile back-gesture dismissal, automatic focus return, and `overscroll-behavior: contain` on `dialog:modal` and `dialog::backdrop`). Do not lock body scroll with `document.body.style.overflow = "hidden"`.
- **Semantic interactive elements:** Every clickable item (entry rows, editable clock-in chip, calendar days, theme swatches) must be a native `<button type="button">` or `<a>` — never a `<div onclick>`.
- **Visible keyboard focus:** Provide high-contrast `:focus-visible` outlines on every interactive control; never use `outline: none` without a `:focus-visible` replacement.
- **IME-safe form submission:** Wrap modal inputs in `<form>` with `<button type="submit">`. Any custom `Enter` keydown handler must ignore `event.isComposing || event.keyCode === 229`.
- **Motion discipline:**
  - Custom easing tokens: `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`, `--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)`, `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)`. Never use `ease-in` or `transition: all`.
  - Tactile press on `:active`: `transform: scale(0.97)` (`120ms`). Gate hover transitions inside `@media (hover: hover) and (pointer: fine)`.
  - Animate compositor-only properties (`transform`, `opacity`). Progress bar scales via `transform: scaleX()` rather than `width`.
  - Toast timers must cancel any prior pending timer and transition smoothly.
  - Honor `@media (prefers-reduced-motion: reduce)` (short opacity cross-fades, zero sliding/scaling), `@media (prefers-reduced-transparency: reduce)` (solid backdrop without blur), and `@media (prefers-contrast: more)`.

---

## 5. Browser Support & Architecture Policy (Locked — Modern Web Guidance)

- **Architecture:** Zero-dependency, zero-build vanilla HTML, CSS, and ES scripts served statically (GitHub Pages + Service Worker offline PWA). Do not introduce bundlers, frameworks, or runtime npm packages.
- **Target browsers:** **iOS Safari 17+** (primary installed PWA target) and current evergreen browsers (Chrome, Edge, Firefox, macOS Safari).
- **Feature & fallback policy:**
  - **Baseline Widely Available** features: use natively with no fallback.
  - **Baseline Newly Available / Limited** features (e.g., native `<dialog closedby>`, `@starting-style`, `overscroll-behavior` on `::backdrop`): adopt where they meaningfully simplify code or improve UX, paired with **graceful degradation or a tiny (`<= 20` lines) custom JS/CSS fallback** and **no external polyfills**.
