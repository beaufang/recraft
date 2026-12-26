# Recraft

[简体中文](README.md) · [Download Recraft](https://github.com/beaufang/recraft/releases/latest/download/recraft.zip) · [Release notes](https://github.com/beaufang/recraft/releases)

Turn your Obsidian notes into questions you can answer from memory. Each card is a Markdown note you can edit, link, rename and keep. FSRS-6 schedules the next review based on your ratings.

![Recraft review with a hint, self-check list, explanation and four rating options](docs/images/review.png)

## Get started

1. Use Obsidian 1.8.0 or later. Extract [recraft.zip](https://github.com/beaufang/recraft/releases/latest/download/recraft.zip) and place the included `recraft` folder in your vault’s `.obsidian/plugins/` directory.
2. Reload Obsidian and enable Recraft under Community plugins. Run `Recraft: Open review workspace`.
3. Choose **新建卡片** to write a question and answer in the native editor. A blank template starts as a draft. In **草稿**, choose **加入复习** to add the finished card to your queue.
4. Choose **复习 → 开始复习**. Try to recall the answer before revealing it. Press H for a hint, Space to reveal the next part or A to expand everything. Rate with 1–4. Press Z to undo the last rating.

To turn a passage into an answer, select it and run `Recraft: Create flashcard from selection`. To enroll a complete Q&A note, use `Recraft: Add current note as card`.

To update manually, download the latest package and replace only `main.js`, `manifest.json` and `styles.css`. Keep your settings and review logs.

## Work with your notes

- **Browse** the gallery, list or individual cards without changing their schedules. Search questions, filenames and tags. Press O in single-card mode to open the original note. Wide windows open it alongside the browser.
- **Review** for a set time or number of cards. Filter by topic, save a scope or spread overdue reviews across several days. On touchscreens, swipe to reveal or navigate without submitting a rating.
- **Revise** a question as you learn more. Press R to leave a note for later, or E to edit the card directly.
- **Explore** recall, study time and upcoming reviews in **洞察**. Retention appears after 20 long-term reviews. Optional desktop training requires at least 500 cross-day training samples and 100 later validation samples. A better validation result lets you opt in to new FSRS-6 parameters or revert them later.

## Your data

Recraft makes no network requests. The optional AI specification command copies text to your clipboard. External tools should generate a unique `sr_id` and set `sr_status: draft` for each note.

Scheduling fields live in the note’s frontmatter. Review logs are stored per device in `.obsidian/plugins/recraft/logs/`. Include logs and settings in your backup and sync plan if you want to keep history across devices.

[Report an issue](https://github.com/beaufang/recraft/issues) · [MIT license](LICENSE)
