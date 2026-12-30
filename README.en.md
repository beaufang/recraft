# Recraft

[简体中文](README.md) · [Release notes](https://github.com/beaufang/recraft/releases)

Turn your Obsidian notes into questions you can answer from memory. Each card is a Markdown note you can edit, link, rename and keep. FSRS-6 schedules the next review based on your ratings.

![Recraft review with a hint, self-check list, explanation and four rating options](docs/images/review.png)

## Get started

Use Obsidian 1.8.0 or later. Once listed, search for **Recraft** under **Settings → Community plugins → Browse**, then install and enable it. Check for updates from the same settings page. If Recraft is not listed yet, manual releases are available on [GitHub](https://github.com/beaufang/recraft/releases).

1. Run `Recraft: Open review workspace`.
2. Choose **新建卡片** to write a question and answer in the native editor. A blank template starts as a draft. In **草稿**, choose **加入复习** to add the finished card to your queue.
3. Choose **复习 → 开始复习**. Try to recall the answer before revealing it. Press H for a hint, Space to reveal the next part or A to expand everything. Rate with 1–4. Press Z to undo the last rating.

To turn a passage into an answer, select it and run `Recraft: Create flashcard from selection`. To enroll a complete Q&A note, use `Recraft: Add current note as card`.

## Work with your notes

- **Star important cards** from a flashcard note, the browser or a review. Due learning steps still come first. Within those steps and again among the remaining eligible cards, starred cards get the first slots in your session. Use the star filter to browse just those cards.
- **Browse** the gallery, list or individual cards without changing their schedules. Search questions, filenames and tags. Press O in single-card mode to open the original note. Wide windows open it alongside the browser.
- **Review** for a set time or number of cards. Filter by topic, save a scope or spread overdue reviews across several days. On touchscreens, swipe to reveal or navigate without submitting a rating.
- **Revise** a question as you learn more. Press R to leave a note for later, or E to edit the card directly.
- **Explore** recall, study time and upcoming reviews in **洞察**. Retention appears after 20 long-term reviews. Optional desktop training requires at least 500 cross-day training samples and 100 later validation samples. A better validation result lets you opt in to new FSRS-6 parameters or revert them later.

## Your data

Recraft makes no network requests. Use **Copy AI flashcard prompt** for authoring guidance or **Copy Markdown flashcard format** for the template alone. Both commands write to the clipboard and use your configured headings and project field name. They omit the default flashcard project unless you opt in. Browsing a project does not change what gets copied. Each new note should have a unique `sr_id` and `sr_status: draft`.

Scheduling fields and compact review history (`sr_log`) live in each note’s frontmatter and sync natively with your notes across devices. `sr_log` is hidden from the Properties panel by default (toggleable in settings or visible in Source mode).

[Report an issue](https://github.com/beaufang/recraft/issues) · [MIT license](LICENSE)
