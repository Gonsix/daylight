<div align="center">

<h1><img src="docs/images/daylight.svg" width="40" height="40" align="texttop" alt="" /> Daylight</h1>

Daylight brings a daily timeline, Kanban tasks, projects, and work-session tracking into one Obsidian view.

Everything is saved as ordinary Markdown notes in your vault.

**English** · [日本語](README.ja.md)

[![Obsidian](https://img.shields.io/badge/Obsidian-1.8.7%2B-6c31e3)](https://obsidian.md/)
[![Platforms](https://img.shields.io/badge/platforms-desktop%20%26%20mobile-426887)](#install)
[![Languages](https://img.shields.io/badge/UI-9%20languages-357968)](#choose-your-language)
[![License: MIT](https://img.shields.io/badge/license-MIT-526275)](LICENSE)

[Features](#one-place-for-your-day) · [Install](#install) · [Get started](#your-first-day-with-daylight) · [Languages](#choose-your-language)

</div>

![Daylight in English: a daily timeline beside a Kanban board and project cards.](docs/images/overview.en.png)

*The Daylight UI rendered with fictional sample data in a browser preview. Obsidian themes and screen sizes may change its appearance.*

## One place for your day

| See your time | Organize your tasks | Stay connected to projects |
| :--- | :--- | :--- |
| View events and actual work on a daily timeline. | Move cards through your workflow, choose their order, and break work into subtasks. | Filter your day by project and open the notes behind your work. |

The three demos below use the English UI and fictional data in an isolated browser preview. Task time jumps are simulated; no vault data is used.

### Plan on the timeline

![Create an event through the timeline UI: enter a title, set its time and project, then see it on the timeline.](docs/videos/events.en.gif)

<sub><em>The demos are operated using Computer Use; the interface responds more quickly during normal use.</em></sub>

See meetings and work sessions together, with a current-time line to find your place in the day. Overlapping events share the timeline, and work that crosses midnight appears on the days it belongs to.

Drag an empty area to select a time range, adjust its handles, and add an event. Selection uses 30-minute steps; the event form lets you set times to the minute. Click an existing event to edit it.

Turn on **All-day** below Start and End to choose dates without times. Use the same date for a single day or select a range that includes the end date. All-day events share the row above the timeline equally.

### Keep tasks moving

![Create a task, start it with play, drag another card into progress, pause and resume, then finish with two sessions totaling 45 minutes.](docs/videos/tasks.en.gif)

<sub><em>The demos are operated using Computer Use; the interface responds more quickly during normal use.</em></sub>

The Kanban board shows **Todo**, **On going**, and **Done**, with **On hold** and **Cancelled** available when you need them.

- Drag cards between columns to change their status.
- Drop near the top or bottom of a card to reorder tasks in the same column.
- Drop in the center of a card to make it a parent task, or choose a parent from the menu.
- Switch between **Today**, **On going**, **Unscheduled**, and **All**, or search by task or project.
- Keep unfinished work in view: the selected day also includes carryovers and tasks completed that day.

### Record the work you actually do

Use the controls on a task card to **start, pause, resume, and finish** work. Daylight keeps separate work sessions, so breaks do not count toward your work duration. You can run more than one task at a time.

Actual work appears alongside calendar events. Review your sessions and total completed work time in the task details.

### Bring projects and notes together

![Nine tasks from three projects; selecting each project filters the board, and clearing the filter restores all nine.](docs/videos/projects.en.gif)

<sub><em>The demos are operated using Computer Use; the interface responds more quickly during normal use.</em></sub>

Create projects, set goals, and connect tasks and events to them. Select one or more projects to focus the dashboard on their work. Parent tasks show their direct subtasks and completion counts.

Open task details to edit dates, deadlines, links, and custom properties. Add a note while you work, or open the underlying Markdown note in Obsidian.

### Your notes stay in your vault

Tasks, events, and projects are Markdown files you can open and edit normally. Daylight runs locally without a separate account or server. Light and dark themes, desktop layouts, and a stacked task board on phones are supported.

## Privacy and compatibility

- **Offline by default.** No account, network access or telemetry is needed for local use. Connecting to Google is optional.
- **Google Calendar & Tasks (Obsidian 1.11.4+).** Choose **Settings → Daylight → Google Calendar & Tasks → Connect to Google**. Desktop sign-in uses your system browser, PKCE and a temporary local listener. A build without a bundled OAuth client ID lets you configure your own Desktop client. Mobile sign-in requires the optional [sign-in service](docs/google-sync.md). Connect one device per vault. Daylight sends titles, dates and selected properties directly to Google. People who can view an event may see its description. Note bodies and work sessions stay local.
- **Vault storage:** notes, templates, and plugin settings stay inside your vault. The plugin does not access files outside the vault. Obsidian Sync or another sync service you enable operates separately.
- **Platforms:** desktop and mobile, with Obsidian **1.8.7 or later**. Both light and dark themes are supported.

## Install

Daylight is available in Obsidian's [community plugin directory](https://community.obsidian.md/plugins/daylight) and requires **Obsidian 1.8.7 or later**.

1. In Obsidian, open **Settings → Community plugins**. If restricted mode is on, turn it off.
2. Select **Browse**, search for **Daylight**, then select **Install**.
3. Select **Enable**.

Obsidian notifies you of updates in **Settings → Community plugins**. See the [changelog](CHANGELOG.md) for changes.

### Install from GitHub (for developers)

1. Download `main.js`, `manifest.json`, and `styles.css` from the [latest GitHub release](https://github.com/Gonsix/daylight/releases/latest).
2. Create `.obsidian/plugins/daylight/` inside your vault and place the three files there. If you customized Obsidian's configuration folder, use that folder instead of `.obsidian`.
3. Restart Obsidian, then enable **Daylight** in **Settings → Community plugins**.

For an update, replace those same three files and reload Daylight; keep your existing `data.json`.

For the current source version or local development, see [Build from source](#build-from-source).

## Your first day with Daylight

1. **Open your dashboard.** Use the sunrise ribbon icon or run **Daylight: Open dashboard in new tab** from the command palette.
2. **Add something to do.** Use **＋** in the task section. Choose a date, project, and optional deadline.
3. **Make room for it.** Select a range on the timeline to add an event.
4. **Work and review.** Start a task, pause for a break, and finish it when done. Check the work sessions and your completed cards.

On first use, Daylight prepares its folders and note templates. The default location is `Daylight/`. You can change it from **Settings → Daylight → Daylight folder location**; saving moves the existing Daylight folders together.

To use Daylight as your starting view, turn on **Open Daylight on startup**. Existing notes remain open. Another startup plugin or Obsidian's own startup-note setting can still open a note before Daylight appears.

## Choose your language

Open **Settings → Daylight → Language**. English is the default, and changing the interface language keeps your note content and filenames intact.

| Language | Shown in settings |
| :--- | :--- |
| English | English |
| Japanese | 日本語 |
| Simplified Chinese | 简体中文 |
| Traditional Chinese | 繁體中文 |
| Spanish | Español |
| German | Deutsch |
| French | Français |
| Korean | 한국어 |
| Brazilian Portuguese | Português (Brasil) |

This README is available in [Japanese](README.ja.md), too. README language links and the plugin's language setting are separate.

## Put Daylight inside a note

Add this code block to a note to show today's dashboard in Reading view or Live Preview:

````markdown
```daylight
date: today
```
````

For a specific day, use a quoted date such as `date: "2026-11-13"`.

If you omit `date`, notes in `daily_notes/01_daily/YYYY-MM-DD.md` use the date in their filename; other notes show today. The older `vault-dashboard` code block is also supported.

## Manage tasks and events from the command line

With Obsidian **1.12.2 or later** and the [Obsidian CLI](https://obsidian.md/cli) turned on, scripts and AI agents can list, add and change items while Obsidian is running. They are ordinary Daylight notes, and sync to Google like items created in the app.

```sh
obsidian daylight:add-task title="Write the report" date=tomorrow project="Website"
obsidian daylight:add-event title="Team meeting" date=2027-01-05 start=14:00 end=15:00
obsidian daylight:add-event title="Trip" all-day start=2027-01-05 end=2027-01-07
```

Only `title` is required. A task gets no date unless you give one; the other defaults match the forms in the app.

| Parameter | Command | Value | Default |
| :--- | :--- | :--- | :--- |
| `title` | both | Title | Required |
| `status` | task | `todo`, `on_going`, `done`, `on_hold`, `cancelled` | `todo` |
| `date` | both | `YYYY-MM-DD`, `today`, `tomorrow`; for tasks also `none` | Tasks: none. Events: `today` |
| `due` | task | `YYYY-MM-DD` or `"YYYY-MM-DD HH:MM"`, `today`, `tomorrow` | None |
| `parent` | task | Title or note path of an active task | None |
| `start` | event | `HH:MM` or `"YYYY-MM-DD HH:MM"`; a date with `all-day` | `09:00` |
| `end` | event | Same as `start`; the last day, inclusive, with `all-day` | One hour after the start, or the same day with `all-day` |
| `all-day` | event | No value | Off |
| `reminders` | event | Minutes before the start, such as `10,60`, or `none` | The reminder in settings |
| `project` | both | Title or note path of an active project | None |
| `memo` | both | Text; `\n` starts a new line | None |
| `google` | both | `true`, `false` | `true` while connected |
| `format` | both | `text`, `json` | `text` |

To find, change and complete items:

```sh
obsidian daylight:list-tasks until=today
obsidian daylight:list-events from=2027-01-04 to=2027-01-10
obsidian daylight:complete-task task="Write the report"
obsidian daylight:update-task task="Write the report" date=2027-01-06 due=none
obsidian daylight:update-event event="Team meeting" start=16:00
```

- `daylight:list-tasks` lists unfinished tasks. Narrow it with `status`, `date`, `until` (that day or earlier, including overdue), `project` or `search`.
- `daylight:list-events` lists today unless you give `date`, or `from` and `to`.
- Updates change only what you give. `none` clears a date, deadline, project or parent. Moving the start of an event keeps its length. `memo` adds to the notes.
- Name an item by its title or note path. If several match, nothing changes and the paths are listed.
- Delete items in the app. Removing a note file does not delete its Google item.

General rules:

- Put `vault="My Vault"` right after `obsidian` to choose a vault.
- Quote values that contain spaces. A misspelled parameter or an unknown project changes nothing and returns a message starting with `Error:`. Check for that text, because the CLI exits with code 0 either way.
- `google: queued` means the item will be sent shortly. Reopening a completed task is not synced. Sync problems appear in **Settings → Daylight**.

### Use it from an AI agent

Add the [Daylight skill](skills/daylight/SKILL.md) (written in Japanese) to an agent such as Claude Code, then ask in your own words: “Add a meeting tomorrow at 2”, “What's left for today?” or “I finished the report”.

```sh
npx skills add Gonsix/daylight --skill daylight -g
```

If your agent does not support skills, add a line like this to its instructions (for example `AGENTS.md`):

```text
Manage tasks and events with the `obsidian daylight:` commands: list-tasks, list-events, add-task, add-event, update-task, complete-task and update-event. Run `obsidian help daylight:add-event` for the parameters of a command. Do not create or edit the notes directly.
```

## Useful to know

- **Dates use your device's local time zone.** A scheduled date and a deadline are separate fields.
- **Notes save when you submit.** Unsaved note drafts stay while switching items in the same view, but are lost when that view closes.
- **Deleting removes the source note.** Daylight uses Obsidian's trash behavior. Deleting a project does not delete its tasks or events.
- **Keep a backup before getting started.** Daylight edits the notes stored in your vault.
- **Templates:** only the built-in date and frontmatter template tokens are expanded; arbitrary Templater JavaScript is not executed.
- **Touch devices:** use the status and parent selectors when drag and drop is unavailable.
- **Rescheduling.** Open the event form to change its time. Dragging an existing event is not supported.

## Build from source

With Git, Node.js 22 LTS (22.13+) or Node.js 24+, npm, and Bash installed:

```sh
git clone https://github.com/Gonsix/daylight.git
cd daylight
./install.sh "/path/to/My Vault"
```

The script installs dependencies if needed, builds the plugin, and copies its three distribution files into the vault. Existing plugin settings are preserved. Reload Daylight in Obsidian after updating.

<details>
<summary>Development commands and technical documentation</summary>

```sh
npm ci
npm run validate
npm run release:prepare
```

Validation runs official Obsidian lint checks, TypeScript, tests, and the production build. Release preparation also checks version consistency, runtime dependencies, and bundled licenses. See the [release guide](docs/releasing.md).

See the [feature specifications](docs/specs/README.md) for storage, startup, task execution, and localization details. The specifications are currently written in Japanese.

</details>

## Feedback

Found a problem or have an idea? [Open an issue](https://github.com/Gonsix/daylight/issues). For bugs, include your Daylight and Obsidian versions, device, interface language, and steps to reproduce the problem.

## License

Copyright © 2026 Gonsix. Daylight is released under the [MIT License](LICENSE).

Preact is bundled under the MIT license; see [third-party notices](THIRD_PARTY_NOTICES.md). Obsidian branding retains its own terms. Daylight is an independent community project and is not affiliated with or endorsed by Obsidian.
