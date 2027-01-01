# Changelog

## 0.6.6

- Add tasks and events from the command line with `obsidian daylight:add-task` and `obsidian daylight:add-event`, so scripts and AI agents can use them. Items sync to Google like those created in the app. Requires Obsidian 1.12.2 or later with the Obsidian CLI turned on.
- List, change and complete items from the command line with `daylight:list-tasks`, `daylight:list-events`, `daylight:update-task`, `daylight:complete-task` and `daylight:update-event`.
- A task deadline can now be a date without a time, in the app and from the command line.
- The repository now includes an [agent skill](https://github.com/Gonsix/daylight/tree/main/skills/daylight) (in Japanese) that tells AI agents how to use these commands.

## 0.6.5

- Select several projects to show the tasks of all of them on the board. Click a project again or use its chip to remove it, or press Esc to clear the selection.
- Tasks created in the default Google Tasks list now appear in Daylight, and tasks completed there become done. Daylight adds its ID to the notes of imported Google tasks. Tasks left untouched in Google since before this update are not imported.
- Deletions now sync both ways. Deleting a linked task or event in Daylight also deletes it in Google. A task deleted in Google leaves the Daylight views, and its note stays in your vault. Moving a Google task to another list counts as deleting it.
- New events and tasks sync to Google by default while you are connected. Turn this off for each item when you create it.
- Settings now let you resolve tasks edited on both sides, and items edited in Daylight but deleted in Google.
- Automatic sync keeps running after a failed request, and one rejected item no longer stops the others.
- Switching an event between all-day and timed, and tasks created while offline, now reach Google reliably. Editing the Daylight block in a Google description no longer stops title and time changes.
- The [privacy policy](https://gonsix.github.io/daylight/privacy/) now covers importing tasks created in Google, deleting synced items, and the Daylight ID added to Google items.

## 0.6.4

- Pressing Esc now cancels a pending time range for a new event wherever the focus is. Esc still goes to text fields, open menus, and dialogs first.

## 0.6.3

- The task sidebar now shows Parent task directly below Project, followed by Notes.
- The sidebar hides creation and update dates, tags, and aliases. These properties remain in your Markdown notes.

## 0.6.2

- Tasks now use the target date without start or end times. Linked tasks with a target date appear as all-day tasks in Google Calendar when the Tasks calendar is visible. Changes to the title and date sync both ways through Google Tasks.
- Daylight keeps work sessions and deadlines separate from the target date. It leaves previously created timed Calendar events in place and stops syncing those copies. Regular calendar events still support start and end times.
- Selecting a project filters tasks and highlights matching events. All events remain visible, including all-day events, and use the theme’s in-progress color.
- Task notes now appear directly below the project selector. The task editor hides the internal sort order and Daylight ID.
- Daylight stores work history in `task_sessions` and completion time in `completed at`. Saving task properties or work records converts legacy start and end times to sessions. Target dates and deadlines remain independent.
- Daylight updates unmodified task templates and preserves custom templates.

## 0.6.1

- Events no longer have a status or appear in the unfinished task list. Task and project statuses stay the same.
- Tasks linked to Google Tasks now also appear on your selected Google Calendar when they have a start and end time. Title and time changes sync both ways. Deleting the calendar event clears the scheduled time and keeps the task.
- Daylight assigns an ID to each new task and event. Sync adds the ID to Google Tasks notes and editable Calendar descriptions, including imported events. People who can read the description can see the ID. Invitations and recurring events remain read-only.
- Daylight uses these IDs to match notes after reconnecting. If both sides changed, choose which title and time to keep in settings.

## 0.6.0

- Add optional Google Calendar event sync and Google Tasks completion sync. Desktop sign-in supports PKCE and loopback redirects without a hosted service.
- Choose the properties shared in Google notes and descriptions. Existing notes are opt-in.
- Google sync requires Obsidian 1.11.4 for SecretStorage. Local features still support 1.8.7.

## 0.5.5

- Turn on **All-day** below Start and End to schedule an event for one day or a range of dates, including the end date.
- Keep all-day events visible in an equal-width row above the timeline as you scroll. The new controls and labels are available in all nine languages.
- Press `Command+Enter` anywhere in the Daylight view to save task properties and notes in the open details sidebar.

## 0.5.4

- Keep pressing `Escape` inside Daylight from navigating to another Obsidian tab or pane when no modal is open, while preserving modal, context menu, popover, and IME Escape handling.
- Select and filter by a project when clicking anywhere on a project card instead of opening the project details sidebar, keeping the corner details icon for project details.
- Clear the active project filter on `Escape` when no details sidebar is open (and close the details sidebar first when one is open).

## 0.5.3

- Add a **Theme** setting with a live color-swatch preview and an extensible CSS token system.
- Include 12 themes that automatically follow Obsidian’s light and dark modes: Default, GruvBox, GruvBox Material, Solarized, Catppuccin, Nord, Rosé Pine, Tokyo Night, Everforest, Kanagawa, GitHub, and Flexoki.

## 0.5.2

- Set event reminders with a date and time picker and see how far ahead of the event each reminder will fire.

## 0.5.1

- Choose from six reminder tones, including the original sound, and set the playback volume from 0 to 100%.
- Move each reminder’s trash button next to its time field.

## 0.5.0

- Simplify the event reminder editor with a single on/off switch and a visible default reminder time.
- Keep custom reminder times when reminders are off, so they return when reminders are enabled again.
- Use a red trash icon for removing individual reminders and focus the new time field when adding one.

## 0.4.9

- Add event reminders with a configurable default and multiple reminder times per event.
- Show reminders in every open Obsidian window for the vault, with an optional Daylight chime and a test button. On macOS, Daylight also sends one system notification per reminder.
- Show task notes on Kanban cards and add a card context menu.
- Allow detaching subtasks from their parent.

## 0.4.8

- Allow opening multiple Daylight dashboards across tabs and pop-out windows, with independent per-view state.
- Update the opening command to **Open dashboard in new tab** so it always opens a new tab instead of focusing an existing view in another window.
- Update the ribbon icon to reveal an existing dashboard in the current window (or open a new tab in that window if none exists), and open a new tab on Cmd/Ctrl+click.

## 0.4.7

- Allow editing a task's title directly from the details sidebar with validation, non-colliding file renaming, subfolder preservation, and rollback safety on rename failure.

## 0.4.6

- Make task work sessions editable afterwards from the details sidebar with structured date-time inputs, add/remove controls, live per-session and total durations, chronological ordering, legacy `task_start`/`task_end` support, and conflict protection.
- Move the project selector directly below the status selector in the task details sidebar.

## 0.4.5

- Simplify the bundled event, task, and project templates to frontmatter only, with empty bodies.
- Leave new note bodies empty when no memo or project goal is entered.
- Add Notes and Goal sections only when their input is provided; preserve custom template content.
- Skip version 0.4.4. Existing vault templates remain unchanged to preserve user customizations.

## 0.4.3

- Replace the React DOM renderer with Preact's documented compatibility layer, removing unused runtime script-resource loaders from the distributed bundle.
- Preserve native input, IME, modal, timeline, and Kanban behavior with the new renderer.
- Replace four `!important` declarations with plugin-scoped selectors, and use an offscreen live-region style instead of `clip-path`.
- Check built JavaScript and CSS against the reported review findings before packaging.
- Generate GitHub build-provenance attestations and publish only the three Obsidian-supported assets from a validated tag workflow.

## 0.4.2

- Adopt the orange sunrise icon in the view tab, ribbon, and README titles.
- Align the README title icon with the text in both languages.
- Rename the opening command to **Open dashboard** to avoid repeating the plugin name.
- Add searchable settings in Obsidian 1.13 and later, retaining the settings screen on older supported versions.
- Respect the vault's configured Obsidian settings directory when reading property types.
- Validate YAML, saved settings, and property type declarations before using them.
- Keep the Japanese IME composition guard and handle asynchronous form actions explicitly.
- Add official Obsidian lint checks, regression coverage, CI, release validation, and bundled third-party license notices.

## 0.3.3

Previous public release. See the [GitHub release history](https://github.com/Gonsix/daylight/releases) for earlier versions.
