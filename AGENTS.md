# Standing Instructions for All Agents

Every agent (**Claude, Codex, Grok, Cursor, Antigravity, or any other assistant**) working on **FAJT Hours Tracking** must follow this 5-step design and engineering pipeline for any UI, copy, layout, styling, or frontend behavior change.

## Site Design System

- Check `DESIGN_SYSTEM.md` at the repository root before designing or modifying UI.
- If `DESIGN_SYSTEM.md` does not exist yet (or is incomplete for the area you are changing), **interview ("grill") the user** to lock down the site design system before making broad visual changes, then record the agreed decisions in `DESIGN_SYSTEM.md`.
- Preserve existing design tokens and visual direction once documented.

---

## Mandatory 5-Step Frontend Pipeline

Run these steps in order on every frontend task:

### 1. Structure & Plain Wording — Anthropic `frontend-design`
- Reference: [`anthropics/skills` — `frontend-design/SKILL.md`](https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/frontend-design/SKILL.md)
- Plan structure, hierarchy, and copy deliberately before editing code; avoid generic AI defaults (tracked-out `ALL CAPS` eyebrows over every heading, middle-dot metadata strings, identical rounded SaaS-card kits, generic filler copy).
- Write from the user's perspective in active voice, plain verbs, sentence case, and consistent action vocabulary (button label matches toast/outcome). Errors explain what went wrong and how to fix it.
- Keep CSS selector specificity clean so rules do not silently cancel each other out.

### 2. Visual Craft & Layout Discipline — Google `gemini-frontend-design`
- Reference: [`google-gemini/demolab` — `skills/gemini-frontend-design/SKILL.md`](https://github.com/google-gemini/demolab/blob/main/skills/gemini-frontend-design/SKILL.md)
- Open utility tools directly into live workspace content (no marketing banner).
- Maintain strict typographic discipline: at most 2 font families (`font-variant-numeric: tabular-nums` for numbers/durations instead of a 3rd monospace font), at most 3 body font-size steps below the primary heading (`>= 13px` above the fold), sentence-case labels.
- Eliminate decorative UI clutter: no eyebrow kickers perched over headings, no non-interactive decorative badges/pills, no nested card-in-card cages where whitespace or `1px` dividers work better.
- Sustain craft consistently across all sections, themes (light and dark), and viewports.

### 3. UX, Interaction & Motion Craft — `apple-design` & `emil-design-eng`
- References:
  - [`emilkowalski/skills` — `skills/apple-design/SKILL.md`](https://github.com/emilkowalski/skills/blob/main/skills/apple-design/SKILL.md)
  - [`emilkowalski/skills` — `skills/emil-design-eng/SKILL.md`](https://github.com/emilkowalski/skills/blob/main/skills/emil-design-eng/SKILL.md)
- Apply Emil's 4-question animation framework (should it animate based on frequency? what is its purpose? custom `ease-out` / `ease-in-out` — never `ease-in`? fast duration under 300ms for UI, 200–500ms for modals/sheets/toasts). Never animate keyboard-initiated actions.
- Immediate tactile response on `:active` / pointer-down (`scale(0.97)`), interruptible CSS transitions (not keyframes) for rapidly triggered UI like toasts, hover effects gated behind `@media (hover: hover) and (pointer: fine)`.
- Honor `@media (prefers-reduced-motion: reduce)` (cross-fade/static equivalents, never vestibular motion), `@media (prefers-reduced-transparency: reduce)`, and `@media (prefers-contrast: more)`.
- Review motion/interaction issues in a **Before / After / Why** table.

### 4. Modern Browser Code — Chrome `Modern Web Guidance`
- Reference: [`GoogleChrome/modern-web-guidance`](https://github.com/GoogleChrome/modern-web-guidance)
- Before writing ad-hoc UI/platform code, query the guidance CLI:
  ```sh
  npx -y modern-web-guidance@latest search "<2-5 word capability query>"
  npx -y modern-web-guidance@latest retrieve "<guide-id>"
  ```
- For audits or codebase modernization, also run:
  ```sh
  npx -y modern-web-guidance@latest legacy-scan . --json
  ```
  Verify every finding against its `keepWhen` / `dropWhen` rubric before reporting or editing.
- Default browser support policy: Baseline **Widely available** features require no fallback; follow retrieved guide fallback recommendations for **Newly / Limited availability** features unless `DESIGN_SYSTEM.md` defines an explicit policy.

### 5. Final QA Audit — Vercel `web-design-guidelines` + Desktop & Phone Screenshots
- References:
  - Skill: [`vercel-labs/agent-skills` — `skills/web-design-guidelines`](https://github.com/vercel-labs/agent-skills/tree/5a37a6329fbad3666c3207392a6a7c0110e92efb/skills/web-design-guidelines)
  - Rules: [`vercel-labs/web-interface-guidelines` — `command.md`](https://github.com/vercel-labs/web-interface-guidelines/blob/434b7f91364665f2f733b310ec54809bf8f37937/command.md)
- Audit modified and related UI files against every rule (accessibility, `:focus-visible`, forms, animation, typography, content handling, performance, touch & safe areas, dark mode `color-scheme`, locale `Intl.*`, copy, anti-patterns) and list findings in terse `file:line` format.
- Start the local server (`npm start` → `http://localhost:4173`) and capture & visually inspect **both desktop (`1440×900`, top and scrolled) and phone (`390×844`, top, scrolled, and open modal/sheet) screenshots** across light and dark themes.

---

## Required PR Reporting

Every pull request that touches the site **must** include:
1. **Tools & Skills Used** — exact skills consulted and CLI/browser tools executed (e.g., `modern-web-guidance legacy-scan`, `modern-web-guidance search/retrieve`, `npm test`, browser screenshot audit).
2. **What the Checkers Caught** — verified findings from `Modern Web Guidance` and `Vercel web-design-guidelines` (`file:line`), plus what was fixed vs. intentionally deferred.
3. **Desktop & Phone Screenshots** — rendered views at desktop (`1440×900`) and phone (`390×844`) viewports demonstrating the changes (including dark mode when theming or surfaces are affected).

---

## Repository Hygiene

- Run `npm test` (`node --test`) and ensure all tests pass before finishing.
- When editing `app.js`, `calculations.js`, `operations.js`, `store.js`, `sync.js`, `config.js`, or `styles.css`, bump the `?v=` query parameter in `index.html`, the matching URLs in `sw.js`, and the `CACHE` name in `sw.js` so installed PWAs receive the update.
