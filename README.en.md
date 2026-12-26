# Recraft

[简体中文](README.md)

Review and evolve living Q&A knowledge notes with FSRS-6 spaced repetition across desktop and mobile.

## Highlights

- **One Markdown file per living card**: Discovered purely via a single `sr_status` frontmatter property with flat `sr_*` scheduling fields fully compatible with Obsidian Properties and Bases.
- **5-state living lifecycle**: `draft` (triage AI/batch cards) → `active` ↔ `paused` / `rewrite` (2-second mobile flag with `sr_note`, desktop split-pane native editing) → `graduated` (archived out of scheduling while kept as permanent knowledge).
- **Modern FSRS-6 everywhere**: Pure TypeScript `ts-fsrs` (FSRS-6) running identically on desktop, iOS, and Android (`isDesktopOnly: false`), with short-term steps, customizable study day rollover, per-scope desired retention, and leech detection.
- **Anti-guilt adult rhythm**: Organize via wikilinks, `#tags`, and Saved Scopes; prioritize by focus weight and retrievability; use time/count session budgets, topic pause, and smooth overdue rescheduling.
- **Progressive reveal**: Standard Markdown headings (`## Hint`, `## Key Points` as an interactive non-destructive checklist, and analysis sections) inside a Quiet Zen Focus workspace.
- **AI-friendly by contract, zero built-in AI**: External AI tools only need to output `sr_status: draft` and clean Markdown—no fake scheduling fields required.

## Development

```bash
git config core.hooksPath .githooks
npm ci
npm run check
npm run build
```

## Privacy

Recraft makes zero network requests and runs 100% locally inside your Obsidian vault. The optional "Copy AI card specification" command writes the prompt template to your local clipboard only when explicitly invoked.
