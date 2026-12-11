# Claude Code Instructions

Follow the standing instructions in `@AGENTS.md` for all work on this repository.

Summary of non-negotiable rules (full links and details in `AGENTS.md`):
1. **Structure & plain wording** — Anthropic `frontend-design`
2. **Visual craft & layout discipline** — Google `gemini-frontend-design`
3. **UX, interaction & motion craft** — `apple-design` and `emil-design-eng`
4. **Modern browser code** — Chrome `Modern Web Guidance` (`npx -y modern-web-guidance@latest ...`)
5. **Final QA audit** — Vercel `web-design-guidelines` (`file:line` audit) + desktop (`1440×900`) and phone (`390×844`) screenshots

Additional standing requirements:
- If `DESIGN_SYSTEM.md` does not exist yet, grill the user to establish the site design system before broad visual changes.
- In every PR, report the exact tools used, what the checkers caught, and include desktop & phone screenshots.
- Run `npm test` and bump `?v=` / `CACHE` in `index.html` and `sw.js` whenever JS/CSS files change.
