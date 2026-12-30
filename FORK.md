# FORK.md

This is Will's unofficial personal fork of [T3 Code](https://github.com/pingdotgg/t3code). It is not affiliated with T3 Tools, Inc. It exists so Will can add features to the T3 Code interface and still take every upstream update.

Agents: read this file before doing anything here. Where it disagrees with `AGENTS.md`, this file wins.

- `custom` is the main branch. It holds upstream's release plus Will's features.
- `origin` is Will's fork. `upstream` is `pingdotgg/t3code`, with pushing disabled.
- Currently based on upstream release: **v0.1.17**. Change this line with every update.

## Safety rules

- `~/.t3/userdata` is Will's live T3 Code data. Never start a dev server against it, edit it or clean it up.
- You may be running inside the T3 Code app. Don't quit it, and never kill processes by name.
- Never push to `pingdotgg/t3code`, or open PRs or issues there, unless Will explicitly asks. If you use `gh pr create`, pass `--repo williamghoward07/will-code`.
- This fork is public. Never commit secrets or personal data. Commit with Will's GitHub noreply address, not a personal email. Check with `git config user.email`.
- Leave GitHub Actions turned off on the fork.
- Never set `VITE_HTTP_URL` or `VITE_WS_URL`.

## Setting up another checkout

A new clone needs these once. The remotes, email and `gh` default live in the clone, not in Git history. On Windows, run them in Git Bash and add `-c core.longpaths=true` after `git clone`.

```sh
git clone --filter=blob:none --branch custom https://github.com/williamghoward07/will-code.git
cd will-code
git remote add upstream https://github.com/pingdotgg/t3code.git
git remote set-url --push upstream DISABLED
git config remote.upstream.promisor true
git config remote.upstream.partialclonefilter blob:none
gh repo set-default williamghoward07/will-code
git config user.email "$(gh api user --jq '"\(.id)+\(.login)@users.noreply.github.com"')"
```

The project needs [Vite+](https://viteplus.dev/guide/) (`vp`). Install it as described in [docs/operations/00_development.md](docs/operations/00_development.md#first-checkout), which covers Windows too. If `vp` isn't found on the Mac, load it with `. ~/.config/vite-plus/env`.

On Will's Mac, `vp` uses the Node version from nvm by default, so that Will's other projects aren't affected. That isn't the version this project pins. Run every `vp` command in this repo, including `vp run dev:web` and `vp run check`, through `vp env exec` with the pinned version. To build the interface, from the repo root:

```sh
NODE=$(node -p "require('./package.json').engines.node")
vp env exec --node "$NODE" vp i
cd apps/web
vp env exec --node "$NODE" vp build
```

The result is `apps/web/dist`. In the T3 Code app, Will opens **View → Use Custom Frontend…**, pastes the full path to that folder and chooses **Trust and Use**. **View → Restore Bundled Frontend** goes back to the normal interface. The official guide is [docs/user/custom-frontends.md](docs/user/custom-frontends.md).

## Adding features

- Build each feature on its own branch from `custom`. Check that it works, then merge it into `custom`, push, and rebuild `apps/web` in the main checkout. Don't wait for Will to preview it.
- Preview first only if Will asks, or if the change is big or risky. Then merge once Will says yes.
- Will's app loads the main checkout's `apps/web/dist` live and reloads when it changes. Build each branch in a separate worktree next to the main checkout, not by switching branches there. Tell Will before you rebuild the main checkout's `dist`, so they can save unsent text.
- To give Will a preview, run `vp run dev:web` in that branch's checkout and give them the **Local** URL to paste into **Use Custom Frontend…**. It starts only the interface, with no server. Don't use the other dev commands for this.
- After merging a previewed branch, tell Will to point the app back at the main checkout's `dist` folder. Without a preview, the app reloads by itself after the rebuild.
- Put new code in new files, under `apps/web/src/custom/` where possible.
- Keep edits to upstream's files as small as possible, and mark each one with a `FORK:` comment.
- Features only need to work in the desktop app's interface. Ignore the `AGENTS.md` rules about covering mobile, every provider and translations, unless Will asks.
- The custom frontend only replaces the interface. If a feature needs changes to the server or the desktop shell, tell Will before building it, because it would need a separately built app.
- Add every feature to the list below.
- Before Will shares a build with anyone, replace the T3 Code name, logos and icons with Will's own. See [TRADEMARK.md](TRADEMARK.md).

## Taking updates

Follow this when Will says "update my fork".

The installed app updates itself, so the fork can fall behind it. If the interface breaks after an app update, Will should choose **View → Restore Bundled Frontend**, then ask for this update.

1. Read the installed app's version. The fork should match that release, not upstream's latest `main`.

   ```sh
   defaults read "/Applications/T3 Code (Beta).app/Contents/Info" CFBundleShortVersionString
   ```

   The matching tag is `v<version>`. If it doesn't exist upstream, stop and tell Will.

2. Make sure everything is committed. Run `git fetch upstream --tags`, then create a branch `update/<version>` from `custom`.
3. Merge the release tag into it with `git merge v<version>`. Use merge, not the rebase that upstream's guide suggests, so nobody has to force-push and Will's other computer stays in sync.
4. If there are conflicts, stop before resolving them. For each one, tell Will in plain English:
   - which of their features is affected
   - what upstream changed
   - what Will had changed
   - the options: keep Will's, take upstream's, or combine them
   - which one you recommend

   Then wait for Will's answer.

5. Even with no conflicts, check whether upstream changed code that Will's features rely on, or now offers the same feature itself. Tell Will if so.
6. Run `vp i` and `vp run check` (needs about 12 GB of memory). Rebuild `apps/web`, then check every feature in the list below.
7. Update the release named at the top of this file, and tell Will what changed. Merge into `custom` and push only after Will says it works.

## Upstream files we edit

| File                                                                  | Our edit                                                                 |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `AGENTS.md`                                                           | One line at the end that points to this file                             |
| `README.md`                                                           | A note at the top saying this is a fork                                  |
| `apps/web/src/components/sidebar/SidebarChrome.tsx`                   | Imports and shows the sidebar label and the board button                 |
| `apps/web/src/components/Sidebar.tsx`                                 | Imports and shows the burn summary and the spaces row at the top         |
| `apps/web/src/components/sidebar/SidebarThreadRow.tsx`                | Imports the burn panel and shows it under both row layouts               |
| `apps/web/src/components/AppSidebarLayout.tsx`                        | Imports and mounts the board and its shortcut                            |
| `apps/web/src/components/ChatView.tsx`                                | Adds the shared folder warning to the notices above the message box      |
| `apps/web/src/components/chat/ComposerControlsBar.tsx`                | Shows the effort slider beside the model name                            |
| `apps/web/src/components/chat/ComposerModelEffort.tsx`                | Leaves the effort level off the model button when the slider shows it    |
| `apps/web/src/components/chat/restingComposerControlsMeasurement.ts`  | Counts the slider in the width of the message box controls               |
| `packages/client-runtime/src/state/projectGrouping.ts`                | Leaves the owner off the names of projects that are on several computers |
| `packages/client-runtime/src/state/projectGrouping.test.ts`           | Expects those names without the owner                                    |
| `apps/web/src/components/settings/ProjectSettingsPanel.logic.test.ts` | Expects those names without the owner                                    |

## Features

For each feature, record:

- **What it does**
- **Our files**
- **Upstream files it edits** (add them to the table above too)
- **How to check it works**

### Sidebar label

- **What it does:** shows a small "will-code" label beside the T3 Code name at the top of the sidebar, so Will can tell this interface from the bundled one.
- **Our files:** `apps/web/src/custom/ForkLabel.tsx`
- **Upstream files it edits:** `apps/web/src/components/sidebar/SidebarChrome.tsx`
- **How to check it works:** open the app with the sidebar showing. The label is beside the name, and isn't cut off when the sidebar is at its narrowest.

### Short project names

- **What it does:** a project that is on both computers shows as "muesli", not "williamghoward07/muesli", which was cut off before the part that matters. Two repositories with the same name and different owners look alike; rename one in its project settings.
- **Our files:** none
- **Upstream files it edits:** `packages/client-runtime/src/state/projectGrouping.ts`
- **How to check it works:** connect both computers. No project in the sidebar starts with an owner's name.

### Token speed, step progress and usage receipts

- **What it does:** under each running chat, one line with a progress bar and percentage from the agent's step list and how fast the chat uses tokens, then the step it is on. The top of the sidebar shows the speed of everything running, on every connected computer, as one bar split by chat. Under it are the 5-hour and weekly limits, each with a mark for even use, and how long the limit lasts at this speed. Clicking a speed opens a chart with a scale and a list, inside the sidebar; clicking it again closes them. Keep these in the sidebar, not in pop-up windows: Will prefers it. "Used by finished chats" keeps each finished chat's total.
- **Our files:** `apps/web/src/custom/burn/`
- **Upstream files it edits:** `apps/web/src/components/Sidebar.tsx`, `apps/web/src/components/sidebar/SidebarThreadRow.tsx`
- **What it relies on:** T3's server drops the token counts of Claude's own sub-agents, so `subagentLog.ts` reads them from Claude Code's log files. If an update moves those files, sub-agents show "~" estimates. The progress bar needs Claude to keep a step list, which each computer turns on in `~/.claude/settings.json` (`CLAUDE_CODE_ENABLE_TODO_TOOLS` and a `UserPromptSubmit` reminder) and `~/.claude/CLAUDE.md` ("Progress steps").
- **How to check it works:** start two chats at once, one on each computer if both are on. Have one use two sub-agents and numbered steps. Both show a speed, the speeds add up to the one at the top, and the bar fills as steps finish. Click the speed of the one with sub-agents: each has its own tokens without a "~". When a chat finishes, its line goes and it appears under "Used by finished chats".

### Needs you, and the board

- **What it does:** "2 need you" at the top right of the sidebar counts chats waiting on Will: questions and approvals first, then plans to read and failures, longest wait first. Clicking it, or Ctrl+Shift+U (Shift+Cmd+U on the Mac), opens the next one. The double arrow right of the button that closes the sidebar opens a full-screen board of every chat: Needs you, Running and Finished (last 24 hours). The board is only for looking and opening; nothing is dragged. Both cover every project, whatever space is open.
- **Our files:** `apps/web/src/custom/attention/`, `apps/web/src/custom/ForkOverlays.tsx`, `apps/web/src/custom/SidebarTopRow.tsx`
- **Upstream files it edits:** `apps/web/src/components/AppSidebarLayout.tsx`, `apps/web/src/components/Sidebar.tsx`, `apps/web/src/components/sidebar/SidebarChrome.tsx`
- **How to check it works:** have one chat ask a question while another runs. The count says 1, and the shortcut opens the one asking. The board shows each in its column, and closes with Escape, the X, or by opening a chat.

### Shared folder warning

- **What it does:** warns above the message box when another chat is working in the same folder on the same computer, because the two can overwrite each other's changes. A new chat gets "Use a separate copy", which starts it in its own worktree. A started chat gets "Open it" for the other chat. It can be dismissed.
- **Our files:** `apps/web/src/custom/sharedFolder/`
- **Upstream files it edits:** `apps/web/src/components/ChatView.tsx`
- **How to check it works:** with a chat running, start a new one in the same project. The warning shows, and goes after "Use a separate copy".

### Spaces

- **What it does:** named sets of projects, such as "Uni", switched at the top left of the sidebar. A space sets T3's own project filter and moves nothing. Each computer keeps its own spaces. Opening a chat outside the open space makes T3 show all projects again.
- **Our files:** `apps/web/src/custom/spaces/`, `apps/web/src/custom/SidebarTopRow.tsx`
- **Upstream files it edits:** `apps/web/src/components/Sidebar.tsx`
- **How to check it works:** make a space with one project. Only its chats show. Switch to "All projects" and back, then edit and delete it.

### Effort slider

- **What it does:** a slider for the effort level sits in the message box, to the left of the model name, with a dot for each level and the current one written beside it. Its color runs from light blue at the lowest level to dark purple at the highest, and arriving at the highest plays a short animation. On models that offer Ultracode, a button to the left of the slider turns it on and off. It is always there, never behind a click or a pop-up: Will prefers it. The level keeps the width of the longest one, so nothing moves while sliding. The model menu keeps its full list. The level always shows as a word, whatever the Appearance setting says. It is hidden for models with fewer than two levels and when several models are picked.
- **Our files:** `apps/web/src/custom/effortSlider/`
- **Upstream files it edits:** `apps/web/src/components/chat/ComposerControlsBar.tsx`, `apps/web/src/components/chat/ComposerModelEffort.tsx`, `apps/web/src/components/chat/restingComposerControlsMeasurement.ts`
- **How to check it works:** drag the slider beside the model name. The word changes, and the model menu's list ticks the same level.
