English | [中文](https://github.com/AK47are/dsh-quick-switcher/blob/main/README.md)

Quick switcher turns one input box into the search surface for the whole DSH session: jump between sessions and workspaces, open or create a workspace from a directory path, run any application command, refill the prompt box from your history, open a main panel or a tab or plugin detail page inside Plugins, preview workspace files, recover archived sessions, ask a side question that stays out of the main conversation and keeps running, with follow-ups, in the host, and review side-question records from every workspace. It is keyboard first, and every mode can be switched off in Settings.

![The command mode over a session page](https://raw.githubusercontent.com/AK47are/dsh-quick-switcher/main/.agents/docs/assets/overview.png)

## Modes

Each mode is a list behind the same input box, and a trigger character at the start switches the list:

| Trigger | Mode | What it lists |
|---|---|---|
| none | Sessions | unarchived top-level sessions by title, workspace, path or session ID |
| `+` | Workspaces | workspaces by title or path, with the visible session count |
| `=` | Workspace path | subdirectories of a directory; Enter opens an existing workspace, or registers the directory and opens a new session |
| `>`, `》` | Commands | every editable DSH application command, most recent first |
| `!`, `！` | History | prompts you sent and answers you gave to question cards |
| `#` | Pages | main panels, Plugins contributed tabs, official configuration items and plugin detail pages in that hierarchy, at most 50 rows; typing filters by whole query fuzzy match and shows the top 50 |
| `@` | Files | files under the current session working directory |
| `?`, `？`, `﹖`, `︖` | Side question | side-question records; the text after the mark is the question |
| `??` or any two compatibility marks | Side question records | side questions from every openable workspace; running records lead, all other states (completed, stopped and failed) share one group after them, and both groups sort by current-round start time descending with ties by record id ascending |
| `~`, `～` | Archive | archived top-level sessions; Enter unarchives and opens, Shift+Enter only unarchives |

Two adjacent marks from the side-question compatibility set at the start of the input belong to the side-question records mode; halfwidth and fullwidth marks can be mixed, for example `??`, `？？` or `?？`. Exactly two marks are consumed and the rest is a filter, so `??deploy` is a global filter rather than a question whose text starts with a question mark. To ask a question whose text starts with a question mark, leave one space after a single trigger, for example `? ?question`. One leading mark or a trailing mark still asks a side question: `what changed?` asks, `@file?` still filters files, and the question in `问题??` is `问题?`. The other triggers only count at the very start; the command trigger also accepts the Chinese-punctuation `》`, the history trigger the fullwidth `！`, and the archive trigger the fullwidth `～`.

The "Quick switcher: Workspaces" command skips the workspace list and opens with "+Current workspace title " in the input. The current workspace is the one that owns the conversation the main view holds: a blank session counts, and a main panel covering it does not remove it. Without a current workspace, or with "Command opens the current workspace" turned off in Settings, the command falls back to the workspace list.

Shift+Enter on a workspace row enters the `=` mode with that workspace's parent directory; the path stays editable, Tab enters a subdirectory, and Enter registers it and opens a new session.

## Install

DSH 0.2.2 or newer is required, and only the Web surface is supported.

From the plugin manager's Discover tab:

1. Open Settings, then the Plugins page and its Discover tab
2. Add the index `https://raw.githubusercontent.com/AK47are/dsh-quick-switcher/main/market/index.json`
3. Install `dsh-quick-switcher`. 1.7.0 and later install from npm; 1.6.0 and earlier entries still use a git source, where pnpm stops at `prepare`, so allow the pending build scripts and retry

From source (development):

```
git clone https://github.com/AK47are/dsh-quick-switcher.git
cd dsh-quick-switcher
npm install
```

`npm install` builds `client.js` and `host.js`. Install this directory as a local bundle in the current profile and refresh the page; run `npm run build` again after pulling changes.

Upgrading from 1.6.0 needs the `=` mode's shortcut rebound; the old side-question browser document is no longer imported. A Discover install of 1.7.0 updates from npm without re-adding the index.

## Use

Press Ctrl+Shift+K to open the panel, or ⇧⌘K on macOS; Linux Web has no default key, so bind one of the combinations DSH allows in Edit shortcuts. Type to filter, move with the arrow keys, Enter opens the selection and Esc closes. The shortcut can be changed in Edit shortcuts under "Open quick switcher".

- The input wraps as it grows, up to about five lines; Enter still runs the highlighted row, and a multi-line paste becomes one line
- The first row is always the previous session, so Enter right after opening jumps back
- Tab on a workspace row fills its full title into the input without opening the scope; press Enter or type the space to open it
- Shift+Enter on a workspace row enters the workspace-path mode with its parent directory; a missing directory is created first
- Type `~` to list archived sessions; Enter unarchives and opens, Shift+Enter only unarchives
- The capsule on the right of the first nine rows shows the platform's jump hint: Alt + 1 to Alt + 9 on Windows, ⌥ 1 to ⌥ 9 on macOS, and Alt 1 to Alt 9 on Linux; press the matching combination to run that row
- The first visible row always carries Alt + 1 (⌥ 1 on macOS, Alt 1 on Linux), and rows past the ninth have no jump hint
- Footer keycaps follow the platform: ⌃, ⌥, ⇧ and ⌘ on macOS, Ctrl, Alt, Shift and Meta on Windows and Linux, with + between keys only on Windows; prose still writes Shift+Enter
- Every mode with an entry command registers "Quick switcher: <mode>", unbound by default
- "Quick switcher: Workspaces" opens the current workspace's scope directly; the switch in Workspaces settings sends it back to the workspace list
- In the file mode, Enter previews the file in the right Sidebar and gives it focus, Shift+Enter previews and returns focus to the input, and Alt+I toggles git-ignored files
- Settings can switch each mode on or off, and choose the mode a plain open lands on
- Typing `#` lists the pages in the page catalog together, at most 50 rows: main panels such as Plugins, Automation tasks and other full-page panels, Plugins contributed tabs such as Connectors and Discover, official configuration items such as Subagent, web search and fetch, Agent loop, Shell and computer use, and plugin card detail pages. Tabs and official configuration items change with the capabilities the running host provides and the packages installed, so these names are only examples. An empty query takes the first 50 rows in the hierarchy main panels, contributed tabs, official configuration items and plugin detail pages; further typing runs whole query fuzzy matching over the same page catalog, takes the top 50 by score and keeps this hierarchy on ties. Plugin detail rows arrive asynchronously from the remote list after the three local groups. The cap of 50 is only a display limit, not the size of the catalog; child rows match only their own title, tab id, item id or package name, so `#插件` never unfolds every child page
- A child row shows `插件 › its own id or package` below the title; "Current" marks at most one row: a listed contributed tab, plugin detail page, component row page or official configuration item marks its matching row, while the Plugins main list or the experimental More list marks the Plugins row. An unlisted tab-internal page or unlisted plugin page marks nothing, and without a readable Plugins navigation store or snapshot no sub-page is marked; the Plugins main panel row still follows the active main panel. Enter on the current row only closes the switcher
- Plugin detail pages cover installed non-official bundles (disabled ones included) and every official experimental or on-demand card the Plugins page shows; the plugin list is read once on the first entry into `#` after each switcher panel opens, and switching to another mode and back during the same panel does not read it again. Only `plugin-manager/changed` or a connection generation change invalidates the reading cached for this panel mount so the next need reads it again; a failed read only drops the plugin detail group with a note at the bottom
- Typing `??` lists side questions whose owning session still exists and is not archived, across every workspace. Running records lead, and completed, stopped and failed records share one group after them; both groups sort by current-round start time descending, with equal start times ordered by record id ascending. Rows show the workspace, owning session title, relative time and any status label; an untitled session falls back to its short code and a missing workspace is marked "Unknown workspace"
- Further typing in Side question records filters the first question, workspace title and path, owning session title and session ID with the whole-query fuzzy matcher. Answers and follow-up questions are not searched, and running work stays first. Choosing a row opens the owning session and hands it to the existing side-question detail; Esc there returns to that session's local `?` list
- Side question records is an independent module that is on by default, with its own "Quick switcher: Side question records" command and default-mode entry. Turning only this module off makes `??text` ask the current session `?text` again; turning off Side questions leaves this module claiming `??` with an explanation, and it recovers when Side questions is turned back on

![The module switches in Settings](https://raw.githubusercontent.com/AK47are/dsh-quick-switcher/main/.agents/docs/assets/settings-modules.png)

## Side question

Type `?` or `？` and the question, then press Enter. The answer streams into the list and uses the same Markdown renderer as the session panel, so tables, task lists, math and code highlighting match the main conversation. When the model returns reasoning, a collapsed thinking block appears above the answer, previewing the latest completed paragraph's first line and opening to the full reasoning.

![Side-question detail: the answer streams into the list](https://raw.githubusercontent.com/AK47are/dsh-quick-switcher/main/.agents/docs/assets/side-question.png)

- While the main session runs, the question carries the current step and its generating text; when idle it carries the persisted history
- A record can take follow-ups: the list always shows the first question, and the detail shows the earlier exchanges and their collapsed thinking in order; `A` unlocks the input, and Enter appends the question to the same record. A follow-up replays the main-session snapshot frozen at the first question plus the exchanges so far, so later changes in the main session do not leak in; after Enter sends or Esc cancels, focus returns to the answer area and the read-only input keeps no caret
- The thinking block appears only when the model actually returns reasoning; the default lowest effort may be `off`, in which case there is nothing to show
- Thinking never travels with copy or fork: `C` copies the current answer only, and `F` writes the whole thread's exchanges into the new session
- The model defaults to the current session model at the lowest reasoning effort; both can be fixed in Settings, and asking, following up and regenerating read them again
- Closing the panel or the browser window leaves generation running in the host; when you come back the record is in the `?` list with the full answer, and a still-running one reattaches and keeps streaming
- Refreshing only drops the page connection; the host task continues and the list fills in from the host
- `X` re-asks the latest question and keeps the earlier turns; `R` re-asks from the first question and clears the earlier turns. On a single-turn record both re-ask the only question, except `R` reads the main session again. Both read the model, level and attachment switch from the current settings and the pending card currently on screen
- When a model request fails, it retries under the provider's retry policy, the same rules official sessions use: normal mode has a bounded number of attempts, while always mode keeps retrying until success or until you stop. The failed attempt's answer, thinking and usage are discarded, and the detail keeps one expandable retry row matching DSH 0.3.0-rc.2 official chat: a leading icon, the attempt and cap in the title, a decorated dot followed by a separate whole-second value, and millisecond delay plus officially mapped failure reason when expanded. Only the scheduled backoff wait counts down second by second; once the next attempt starts, the in-flight, completed, finally failed and cancelled states all keep the fixed whole-second value of the original delay rounded up and stop counting down. The row reads "Retrying model request" and shimmers while waiting or in flight, then shows "Retried model request" once settled or "Model request retry cancelled" when cancelled; it has no official Inspect button, and every retry is another billed provider request
- At most 3 side questions run per session and 10 globally; the ask row cannot run at the cap and shows the cap hint, a follow-up names the cap, and both caps are editable in Settings
- Record storage in Settings defaults to 1 MB and lives under `dsh-quick-switcher/ask-records` in the local DSH data directory, with the browser keeping only a cache; the readout and clearing act on the host files, and clearing takes two clicks
- In the detail view, `Esc` returns to the list with the input reduced to the bare trigger and the record you were reading still highlighted (in a follow-up, `Esc` first cancels back to the detail; in the list, it closes the panel), `A` follows up, `C` copies, `X` re-asks the latest question, `R` re-asks from the first question, `F` forks and `S` stops. The footer keeps the fixed A, C, X, R, F order; without an answer A and C are greyed out and F is absent, so X stays third; the follow-up footer names Enter to confirm and Esc to cancel, and after sending or cancelling focus returns to the answer area with no caret left in the read-only input, while clicking the locked box still places a caret on purpose

## Privacy

Apart from the model request a side question makes, the plugin sends nothing.

- Settings, mode switches, the default mode and session access times live in browser local storage
- Side-question records live under `dsh-quick-switcher/ask-records` in the local DSH data directory, unencrypted; Settings can cap or clear them. A side question never enters the DSH session log, and only an explicit fork writes the question and answer into a new session
- Asking, following up or regenerating a side question sends the conversation the model can see, its tool calls and the running step to the selected provider; images and files ride along by default and can be turned off in Settings. A follow-up replays the snapshot frozen at the first question, but the attachment switch is read again, so turning it off replaces frozen images and files with placeholders; a retry sends the same request again and is billed as another provider request
- The side-question host endpoints are internal to the local DSH host and are not a public API
- Workspace-path directory reads and directory creation go through local host endpoints; they touch only this machine and send nothing
- The plugin has no telemetry or analytics

## Limits

- DSH Web only; there is no TUI surface
- Linux Web has no default shortcut; DSH 0.2.2-rc.1 only allows `Ctrl+/`, `Ctrl+Shift+,` and `Ctrl+Shift+.`, so pick one of them in Edit shortcuts
- Upgrading from 1.6.0 needs the `=` mode's shortcut rebound, and the old side-question browser document is no longer imported
- Side question needs a configured model provider
- Several features read DSH internals, so a DSH release that renames them can break a mode until it is updated
- `#` Plugins sub-pages require the `pluginNavigation` face of DSH 0.3.0-rc.2 or newer; older DSH lists main panels only. They also rely on `plugins.tab`, `plugins.item`, the navigation store held by the `main` slot entry keyed `plugins`, and hidden and desktop-only bundle lists that mirror the Plugins page; revisit these on DSH upgrades
- Settings dialog sections (General, Models, Remote access) are not part of the `#` Pages mode; a plugin's own configuration is reached from its plugin detail page
- Archived sessions never appear in the default and workspace lists, only in the `~` archive mode; blank drafts and subagent sessions never appear in any list; and browser-local state does not follow you to another browser
- There is no completion notice while the page is closed; a background answer waits in the `?` list
- Restarting the host interrupts running side questions; the record is marked stopped and keeps what arrived
- Side-question retries follow the provider configuration: normal mode has an attempt cap, while always mode keeps retrying until success, a stop, or plugin unload; closing the panel or the page does not stop it, and every retry is billed again
- Side question records only lists records whose owning session exists and is not archived. Records from deleted sessions or currently archived sessions stay hidden; unarchiving the session brings them back, and there is no separate read-only view
- Turning off the Side questions module leaves `??` claimed by Side question records with an explanation only. Both modules share the side-question model, concurrency, storage-cap preferences, local records and one live channel; no second data copy is stored

## Documentation

Every project document is AI-generated and lives under `.agents/docs/`: the full behavior reference is the [usage guide](https://github.com/AK47are/dsh-quick-switcher/blob/main/.agents/docs/使用指南.en.md), the module API for other plugins is the [extension guide](https://github.com/AK47are/dsh-quick-switcher/blob/main/.agents/docs/扩展指南.en.md), and each hard decision is recorded in the [ADR index](https://github.com/AK47are/dsh-quick-switcher/blob/main/.agents/docs/adr/索引.md).

## License

MIT. This is an unofficial plugin and is not affiliated with DeepSeek.
