# Tabcoach

Tabcoach can run as a Chrome extension by itself, with an optional local server for logs, stats, and desktop app launching:

- a Chrome extension that reads open tabs and provides the tab switcher
- an optional local TypeScript server that receives tab snapshots, records tab switch activity, and launches desktop apps

## What It Does

- Reads all open Chrome tabs from the extension
- Detects duplicate tabs by normalized URL
- Auto-closes duplicate tabs conservatively when enabled
- Provides a keyboard-driven tab switcher with grouping, search, bookmarks, and tab actions
- Records tab switch stats and tab events locally when the optional server is enabled

## Project Layout

- `src/index.ts`: local HTTP server
- `extension/manifest.json`: Chrome extension manifest
- `extension/background.js`: extension background worker

## Prerequisites

- Node.js 20+
- Google Chrome

## Install

```bash
npm install
```

## Spaces in Dashboard

Run `npm install` to build the dashboard automatically. After editing `dashboard/`, run
`npm run build:dashboard` and refresh the dashboard page. Reload the unpacked extension
after changing the switcher.

Click the TabCoach toolbar icon to open or focus Dashboard in the current window. Command+E on macOS opens the space switcher. Type to filter spaces, use the arrow keys and press Enter to open the most recently visited tab in the selected space. Empty spaces open in Dashboard. Escape closes the picker, and the grid icon opens Dashboard directly.
On macOS, **Control+E** and **Control+Shift+E** cycle through spaces in sidebar order on Dashboard and in both pickers. For regular pages, assign them to **Next space** and **Previous space** in `chrome://extensions/shortcuts`. Cycling skips archived spaces and wraps at both ends. From All tabs, the shortcuts open the first or last space respectively.

**Control+1** through **Control+9** open spaces by sidebar position, skipping archives. Reordering spaces changes their numbers immediately. For regular pages, assign the **Switch to space … in sidebar order** commands in `chrome://extensions/shortcuts`. Dashboard and both pickers handle these keys directly.

The old tab picker is available as **Quick View — switch tabs**. Assign it a separate shortcut in `chrome://extensions/shortcuts` if desired.
Dashboard is pinned first in the window across spaces and All tabs. It runs without the local server.

- **Resize the sidebar** by dragging its right edge or focusing the divider and using the left and right arrow keys. Double-click to reset. Long names wrap and the preferred width is saved locally.
- **Reorder spaces** by dragging a sidebar item above or below another, or focus it and press Alt/Option + Up or Down. Dashboard remembers the order locally and appends new spaces after manual sorting.
- **Select a space** to keep just Dashboard and the matching Chrome group in the current window. Other groups, loose tabs and pinned tabs move to a minimized companion window. New regular tabs join the active space. Automatic duplicate closing pauses in both windows.
- **All tabs** returns the live tabs and restores their order. The companion window uses the active tab title “💤 TabCoach — Inactive Spaces · Do not close”. Use **Minimize window** if you open it accidentally. Closing it closes its tabs. TabCoach saves the active space and window pairing locally so an extension reload can reconnect the live tabs. When Chrome restores both windows with new IDs, TabCoach reconnects them if the marker and active group identify a unique pair.
- **Find matching groups** appears in a space with no open tabs. If a previous extension reload left a group in a different window, select **Move “…” group here** to bring that specific group back.
- **Find tabs in other windows** lists other regular Chrome windows. Select one to bring it forward without moving any tabs. If a group was closed in Chrome, check Recently Closed or restore a saved session from History.
- **Tabs** shows this window. Search by title, URL or group and sort by last visit. In **Window order**, drag a tab above or below another tab in the same space to reorder it in Chrome. Drag an unpinned tab onto another space in the sidebar or use the folder menu. The current space stays selected. Saved bookmarks stay in their original folders.
- The **+** next to **Spaces** creates a persistent project. Importing a named Chrome group also saves its first session if it contains web pages. Keep group names unique. Renaming a group in Chrome disconnects it from its old space and bookmark folder.
- **Resources** reads Chrome bookmarks under `Tabcoach/<group name>`. Use the trash icon in Resources to remove a single Chrome bookmark after confirmation. Open tabs and copies in other folders stay in place.
- **Notes** stores separate notes in each space. Use **Add note** or **Note section** to create a note. New notes show their creation date and local time. Use **Set date** for older notes without a timestamp. The pencil opens the editor. Only **Save note** changes stored text. Deletion asks for confirmation. **Undo** reverts the last edit or deletion while the Notes view stays open. Existing plain text appears as **Space notes**. Links and email addresses remain clickable, and search covers section names, titles and bodies. All saved notes follow the space through renaming and archiving and are included in its agent context.
- **Tasks** stores a local checklist per space. Click **Add task** to open the editor. Each task defaults to **Me**. Choose another **Assignee** if needed. Saving does not run the agent. Press Enter in the title field to save, or add a description and click **Save**. Click a title to edit its description and links. Drag open tasks to reorder them. Clear the search to reorder. Check a task to move it to **Completed** and uncheck to restore. **Undo** reverses the latest change while Tasks is open.
  - **Apply workflow** adds tasks to the list for an open Jira ticket or a custom task. The plan and implementation share an agent. Uncheck **Include planning** to go straight to implementation. Start each agent step with **Run** and review the result yourself. **Undo** removes the newly added tasks before further changes.
  - Choose **Me**, **New codex**, **New codex2**, **New claude** or an existing agent from this space. Assignments stay with each task when reordering. Choosing a new agent creates a session on the first **Run**. New sessions use the most recently created agent’s directory in this space or the default space folder.
  - **Run** saves the title, description and current space context to a separate local file under `.tabcoach/` and asks the selected agent in Herdr to execute it. Each run has its own file and delivery record. A busy agent will not receive a queued prompt. Click the status to open Herdr. **Needs review** means Herdr observed a start and a later completion in that terminal, not that the result has been verified. Herdr does not identify individual turns. Avoid sending other prompts in the same session during a run. If delivery or completion is unclear, check Herdr before using **Run again**. Only checking the task moves it to Completed.
- **Agents** opens Codex and Claude Code sessions in a running [Herdr](https://herdr.dev/tui/docs/cli-reference/) session. Start Herdr in your terminal, enable the local TabCoach server and make sure `herdr` and the chosen CLI (`codex` or `claude`) are on its PATH. For a named Herdr session, set `TABCOACH_HERDR_SESSION` on the server. The default uses the local Herdr CLI configuration.
  - Click **New agent**. Enter a folder (absolute path or `~/...`) or leave it blank for a dedicated folder under `~/TabCoach`. Missing folders are created automatically. Choose **codex** (`~/.codex`), **codex2** (`~/.codex-second`) or **claude**, optionally name the agent and click **Create agent**. For Codex the server sets `CODEX_HOME` directly and remembers the profile for each session. Older sessions keep using the server’s environment. Each space gets its own Herdr workspace and each task gets a tab. **Open** focuses the running agent or resumes the saved conversation. On macOS, TabCoach can bring an existing Ghostty instance forward. It never launches a terminal window. Check Herdr for login, trust or approval prompts. Status refreshes every five seconds while Agents is visible.
  - TabCoach launches Codex with `codex resume --approve-for-me` for automatic approval review with workspace write access. Use a Codex CLI version that supports this flag. Running agents retain their original permissions until you exit Codex and reopen the session from TabCoach. Login, trust and task clarification prompts may still need your input.
  - Claude Code runs with its normal permission settings. TabCoach starts it with `--session-id` and uses `--resume` when it finds the session transcript under `$CLAUDE_CONFIG_DIR/projects` (default `~/.claude/projects`).
  - Click the eye next to the open icon to view the latest reply formatted as Markdown and the links TabCoach recognized. **Copy Markdown** copies the original reply with its formatting syntax. Use **Refresh reply** to read again. Preview reads recent local history without launching the agent, switching windows or opening any links.
  - Ask an agent to “Find the official documentation and open the relevant pages in this space.” New agents and tasks launched with **Run** are instructed to end their final answer with one plain line per requested page, for example `TabCoach: open https://example.org/docs`. Ordinary citations are ignored. The server reads the last 1 MiB of the registered session’s local CLI history in read-only mode and during automatic polling forwards only the marked URLs (up to eight HTTPS links per answer). The agent decides whether the user requested opening pages. TabCoach checks the marker, not the intent. CLI history must be enabled and accessible to the local server. The extension checks about every 30 seconds after **Open** or **Run**. After restarting Chrome or reloading the extension, open the agent again. Tabs open in the original space in the background, including while parked. Existing URLs are skipped. No bookmarks are saved.
  - The Dashboard sidebar refreshes agent activity every five seconds while visible. Needs input takes priority over Working, Starting, Done and Idle. Hover over the status for counts.
  - Drag tasks to set their order within a space. The pencil renames a task in TabCoach. The trash button removes it from the list after confirmation and preserves the conversation history, Herdr tab and project files. If launching fails after creation, **Retry Open** uses the saved task.
  - **Create agent** and **Open** write a fresh snapshot to `.tabcoach/<session-id>.md` in the project folder. New sessions get a reference to their own file. Opening a running session refreshes the file without sending a new prompt. The snapshot includes the current space’s Notes, web tab titles and links, Resources and Jira tickets open in tabs. Tab and resource URLs omit credentials, query strings and fragments. Notes and ticket text may contain private information. A newly created context directory includes its own Git ignore file.
  - On **Create agent** and **Open**, the server uses the local `twg jira workitem get` command to read the summary, status and description of Jira Cloud tickets open in this space. Keys are batched per site. The snapshot includes up to 12,000 characters per description. Make sure the account running the server has access to the Jira site in `twg`. Under **Settings → Jira page access**, you can allow or revoke access to visible ticket fields for each site. Open a Jira tab to list its site in Settings. Without either source, the ticket key, tab title and link are still included. No comments or backlog are requested.
  - The extension stores a random identifier per space. The local server saves session IDs, titles, directories, timestamps and terminal bindings under `~/.tabcoach/agents/<space-id>/`. Each CLI manages its conversations. Renaming and archiving preserve the link. Deleting the space removes its link from Chrome and leaves the local files and agent sessions intact. Sessions created elsewhere are left alone.
- **Autosave** keeps the last 10 versions of each space locally, including web URLs, blank new tabs and tab order. After restarting Chrome or closing the companion window, select a space from Dashboard or the keyboard picker to reopen its pages. The ↻ count shows the latest backup when no live tabs are visible. TabCoach skips archived spaces and avoids reopening groups already present in Chrome. Closing the last tab yourself while its window remains open leaves the space empty. Use **History → Restore** to reopen missing web pages from an older version. Ungrouped tabs, private windows and unsaved page edits are excluded.
- **Save session** records all HTTP(S) tab titles and URLs in the space, including tabs hidden by search. **History** keeps the latest 20 manual snapshots per space in extension-local storage. Restore opens missing URLs in the matching group without closing other tabs. It does not restore form contents or page state.
- Right-click a space to rename it, change its color, archive it or delete it. Rename updates the matching Chrome group and Tabcoach bookmark folder.
- **Archive** saves the current tab URLs separately from session history, then closes those tabs after confirmation. Save any edits first. Only HTTP(S) and blank new tabs can be archived. Expand **Archived** in the sidebar and click a space to restore it. Archived spaces are hidden from the keyboard switcher.
- **Delete** removes the space and its saved sessions and archive, while preserving open Chrome tabs, groups and bookmarks.

### Workflow templates

Open **Tasks → Apply workflow** to select a template. **Edit prompts → Save prompts** updates the Markdown file for future tasks across all spaces. Existing tasks keep their original descriptions. Applying a template never launches an agent.

The local server initializes `~/.tabcoach/workflows/` with Feature, Bug fix, Code review and Research when it first creates the folder. To add a workflow, copy a template to a new `.md` file there, change its heading and reopen **Apply workflow**. Each file supports up to 256 KB. Without the server, the bundled Feature template remains available for use.

```markdown
# Feature

## [plan] Plan the change
Propose a short plan and stop. Leave the code unchanged.

## [agent] Implement the change
Implement and verify the change. Summarize the result.

## [me] Review the result
```

The heading names the workflow. Each step starts with a second-level heading and a role. The text beneath it becomes the prompt, prefixed with the task name or ticket key and link. Steps marked `[plan]` or `[agent]` share one agent by default. Uncheck **Include planning** to omit `[plan]` steps. Steps marked `[me]` are manual.

## Run The Local Server

The extension works without this process. Run the server only when you want JSONL logs, the stats page, or desktop app launcher buttons.

Development:

```bash
npm run dev
```

Build and run:

```bash
npm run build
npm start
```

Server defaults:

- `HOST`: `127.0.0.1`
- `PORT`: `3847`
- `TAB_SWITCH_LOG_PATH`: `tab-switch-log.jsonl`
- `TAB_EVENT_LOG_PATH`: `tabcoach-events.jsonl`
- `DESKTOP_APPS_JSON`: optional desktop app allowlist, defaults to Obsidian, iTerm, IntelliJ IDEA, WebStorm, and PyCharm when unset; set to `[]` to disable desktop app buttons
- `OPENAI_API_KEY`: required for AI tab grouping, unset by default
- `OPENAI_MODEL`: `gpt-5.6-luna`
- `OPENAI_BASE_URL`: `https://api.openai.com/v1`
- `OPENAI_TIMEOUT_MS`: `60000`
- `SMART_GROUP_MIN_CONFIDENCE`: `0.6`, the minimum model confidence before a new tab is offered a group

The server reads these from a `.env` file in the repository root at startup; copy [.env.example](/Users/smalex/jsprojects/tabcoach/.env.example) to `.env` and fill in the key. `.env` is gitignored and the key is never sent to the extension.

Health check:

```bash
curl http://127.0.0.1:3847/health
```

## Load The Chrome Extension

1. Open `chrome://extensions`
2. Enable `Developer mode`
3. Click `Load unpacked`
4. Select the [extension](/Users/smalex/jsprojects/tabcoach/extension) folder

The extension will:

- sync on startup
- sync when tabs are created, updated, removed, or activated
- sync every minute
- auto-close duplicate tabs conservatively
- show server health when the local server is enabled, or local duplicate-group count when it is disabled
- show, create, drag-reorder, group, bookmark, copy URLs, close, and switch between tabs in the current window in Quick View, including inline duplicate indicators, tab group labels, search, recently visited sorting, and sorting tabs by name from the tab or group context menu; a grouped tab sorts its group, while an ungrouped tab sorts all ungrouped tabs in the window, preserving group positions and keeping pinned tabs first
- close every tab with the same hostname in the current window from the tab context menu using `Close domain tabs`, including pinned and grouped tabs and URLs with different paths or query parameters
- use toolbar actions in the Quick View popup to create a group, move to a group, ungroup, or duplicate the currently selected tab
- collapse, expand, and rename tab groups directly from the Quick View popup
- show saved bookmarks for a tab group directly in the list when they are not currently open, then open a selected bookmark back into that group
- **Ctrl+0** toggles between the pinned Dashboard and the most recently active tab in this window. **Ctrl+1** through **Ctrl+9** select spaces in sidebar order. Empty positions do nothing. On macOS, Command+digits remain available for native Chrome tab navigation, including Dashboard.
- Dashboard, the space picker and Quick View handle all ten digits directly. For regular pages, Chrome keeps existing jump shortcuts. Check **Toggle Dashboard and last active tab** and **Switch to space 1–9 in sidebar order** in `chrome://extensions/shortcuts`. New installs suggest Ctrl+0 and Ctrl+1 alongside the space picker and previous-tab commands. Assign the remaining digits manually. Old saved numeric bookmarks are ignored.
- store bookmarks under `Tabcoach/<tab group name>` to keep saved tabs organized
- show optional app bookmark buttons that open a configured URL in the currently selected tab group
- show desktop app launcher buttons at the bottom of the Quick View popup when the local server is enabled; by default, the `iTerm`, `IntelliJ IDEA`, `Obsidian`, and `WebStorm` buttons ask the local server to run `open -a` for those apps
- show optional space launch buttons that open configured URLs as a new Chrome tab group
- keep a per-window activation history and expose previous/next history commands for jumping backward and forward between recently active tabs in the same window
- show a tab movement statistics page from extension options, backed by the local tab switch log

Extension settings are available from `chrome://extensions` -> `Tabcoach` -> `Details` -> `Extension options`.
Turn off `Use local server integration` to run the extension without `npm run dev`; server-backed stats, JSONL logging, and desktop app launcher buttons are disabled in that mode.
Settings include an option to open the space and tab switchers as a left-side window next to the current Chrome window. In left-side mode, selecting a tab keeps the switcher open while focus moves to the selected tab.
Settings also include an option to show or hide the right indent for recently active tabs inside tab groups.
Use the `Stats` button in extension options to open tab movement statistics.

The Quick View popup includes a `+` button that opens a new tab before the currently active tab in the source window. If the active tab is in a Chrome tab group, the new tab is added to the same group.
The `Previous tab` shortcut defaults to `Ctrl+Q` (`Control+Q` on macOS) and can be changed from `chrome://extensions/shortcuts`. The `Next tab in history` command is available there too; Chrome may not allow `Ctrl+W` because it normally closes the current tab.

App bookmarks are stored in the Chrome bookmarks folder `Tabcoach/App Bookmarks`. Use a tab row context menu item, `Add to app bookmarks`, to save the current tab as an app bookmark.

Select a tab group or a tab inside a group in the Quick View popup, then click an app bookmark to open it inside that group. If no group is selected, the app bookmark opens ungrouped near the active tab. If the URL is already open in the current window, Tabcoach focuses that tab instead of opening a duplicate.

Auto-close rules:

- keep one tab per normalized URL
- prefer the active tab
- then prefer pinned tabs
- only close duplicates that are neither active nor pinned
- give newly created tabs a 3 minute grace period before duplicate auto-close applies

## Tab Switch Log

When local server integration is enabled, switching tabs through the Quick View popup posts to `POST /api/tab-switch`. The server appends JSON Lines to local `tab-switch-log.jsonl` by default, including timestamp, source, previous tab, and target tab.
The stats page reads aggregates from `GET /api/tab-switch-stats`, including totals, today, last 7 days, average switches per day, daily counts for the last 7 days, today-specific routes and domain breakdowns, estimated focus time by domain, top target domains, top routes, sources, and recent switches with estimated time spent. Focus intervals longer than 15 minutes are treated as idle and excluded from time totals.
Copying a tab URL through the popup posts to `POST /api/tab-event`. The server appends JSON Lines to local `tabcoach-events.jsonl` by default. When local server integration is disabled, these server-backed logs and stats are skipped.

## AI Tab Grouping

The ✨ button in the Quick View popup asks the local server to propose tab groups for the current window. The server posts the tab titles, URLs, and current group names to the OpenAI Chat Completions API using the key from `.env`, then returns a plan that the popup shows for review. Nothing is regrouped until you press `Apply`; group titles can be edited and individual groups can be unchecked first.

Every call to OpenAI is logged by the server: one line when the request goes out (label, model, schema, body size) and one when it returns (HTTP status, elapsed time, token usage), plus a warning line with the API error message when it fails. Nothing is logged when a request is skipped, so silence in the log means no call was made.

`Your rules` in the same options section takes plain-language hints ("A GitLab merge request belongs either to the group of the ticket I am working on, or to Code Review"). They travel with every request, are fenced off from the tab data in the prompt, and outrank the model's own judgement. Up to 2000 characters; they apply to the ✨ button as well.

Requires local server integration enabled in extension options and `OPENAI_API_KEY` set. The endpoint is `POST /api/suggest-groups`; suggested groups holding fewer than two tabs, unknown tab ids, and repeated tab ids are dropped server-side.

### Smart Grouping For New Tabs

`Smart grouping` in extension options decides what happens when a new tab finishes loading:

- `Off` (default): nothing happens and no request is made
- `Ask before moving`: a system notification with `Move` / `Not now` buttons
- `Move automatically`: the tab is moved right away and a notification offers `Undo`

A suggestion is stored before it is shown, so it survives a notification that Chrome or the OS refuses to display — answer it in the popup instead. Pending suggestions also show up inside the Quick View popup: the tab row gets a ✨ marker and an inline `Move to "X"? Yes / No` strip (`Keep / Undo` after an automatic move). Answering in either place resolves the same suggestion.

The notification is a Chrome notification rather than an in-page toast on purpose: injecting into a page needs host permissions or an `activeTab` grant from a user gesture, and an automatic background decision has neither. Pending decisions live in session storage, so answering still works after the service worker restarts. Chrome must be allowed to show notifications in the OS for this to be visible.

The server posts the new tab plus the existing groups of that window to `POST /api/suggest-group-for-tab` and returns a group id or `null`. Each group is described by its title, colour, tab count, its top hosts with counts, and up to 12 member tabs (title plus host) sampled evenly across the group rather than taken from its left edge. The tab itself carries the group it currently sits in and, when known, the tab it was opened from. The model also returns the runner-up groups it considered, and the server logs them next to its choice. A request happens at most once per tab, and only for `http(s)` tabs that are not pinned and opened in a window that already has at least one group. Choices below `SMART_GROUP_MIN_CONFIDENCE` are returned as `null`, so nothing moves.

A tab opened from a grouped tab inherits that group from Chrome. Such a tab is still checked, and it only moves when a different group wins; `Undo` puts it back into the group it came from.

The same decision is available on demand: right-click a tab in the Quick View popup and choose `Suggest group (AI)`. That path shows errors in the popup itself, which makes it the quickest way to check that the server and key are wired up.

## Desktop App Launcher

When local server integration is enabled, the Quick View popup loads desktop app buttons from `GET /api/desktop-apps` and launches them through `POST /api/desktop-apps/launch`.

Default allowlist:

```json
[{"id":"obsidian","label":"Obsidian","macAppName":"Obsidian"},{"id":"iterm","label":"iTerm","macAppName":"iTerm"},{"id":"intellij-idea","label":"IntelliJ IDEA","macAppName":"IntelliJ IDEA"},{"id":"webstorm","label":"WebStorm","macAppName":"WebStorm"},{"id":"pycharm","label":"PyCharm","macAppName":"PyCharm"}]
```

To add more macOS apps, start the server with `DESKTOP_APPS_JSON`:

```bash
DESKTOP_APPS_JSON='[{"id":"obsidian","label":"Obsidian","macAppName":"Obsidian"},{"id":"iterm","label":"iTerm","macAppName":"iTerm"},{"id":"intellij-idea","label":"IntelliJ IDEA","macAppName":"IntelliJ IDEA"},{"id":"webstorm","label":"WebStorm","macAppName":"WebStorm"},{"id":"pycharm","label":"PyCharm","macAppName":"PyCharm"},{"id":"notes","label":"Notes","macAppName":"Notes"}]' npm run dev
```

Space launch groups can be configured from extension options as JSON:

```json
[
  {
    "id": "job-search",
    "label": "Job Search",
    "urls": ["https://www.indeed.com/", "https://www.linkedin.com/jobs/"]
  }
]
```

Space `urls` are opened in the switcher's source Chrome window as a tab group. URLs that are already open in that window are focused instead of duplicated.
