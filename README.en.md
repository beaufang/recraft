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

## Create and browse

Create a card to open a timestamped Markdown file in the native editor. The cursor starts in the question. Creating from a selection puts the selected text in the answer. Set the folder, template, initial status, metadata inheritance and source links once in Recraft settings.

During review, press H for a hint, Space for progressive reveal or A to expand all.

### Browse cards

Use **Browse cards without scheduling** to open the full library, or click a due, short-term or new card count on the dashboard to see that queue. Browsing does not change the schedule or append ratings.

- Search questions, filenames or tags. Combine topic, status and folder filters. Sort by name, creation date, modification date or due date, and click the arrow to reverse the order.
- In the gallery or list, reveal answers individually or press A to expand or collapse all. Click a question to open a single card. Press Esc to return to the same position with your previous answers still open.
- In single-card mode, press Space to flip. Use the arrow keys or swipe to switch cards. Each card opens with the answer hidden.
- Click the file icon or press O in single-card mode to open the Markdown note. It opens side by side on desktop when at least 960 px are available, or in a separate tab on mobile and in narrow windows.

## Learning insights

Open **洞察** or run **Open learning insights**. Explore trends, compare topics, inspect the next seven days and open the rating history for a day. Select **全部** in history to include older records. The dashboard counts recall only for reviews in the review state. It requires 20 such ratings to show retention. Time estimates require 20 timed ratings and exclude idle periods longer than ten minutes.

Desktop training uses an offline FSRS-6 worker. It requires at least 500 cross-day training samples and 100 later validation samples from complete histories. Only a lower validation log loss enables confirmation. Applying weights affects future ratings. Restore the default or the previous custom weights from the same panel. Mobile clients use weights synced with plugin settings.

Configure horizontal swipes in **触屏手势**. By default, swipe left to reveal progressively and right for a hint or to hide the answer. Browsing can reverse or disable swipes. Gestures never submit ratings.

## Development

```bash
git config core.hooksPath .githooks
npm ci
npm run check
npm run build
```

## Privacy

Recraft makes zero network requests and runs 100% locally inside your Obsidian vault. The optional "Copy AI card specification" command writes the prompt template to your local clipboard only when explicitly invoked.
