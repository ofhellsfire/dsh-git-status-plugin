# dsh-git-status-plugin

A DeepSeek Harness (DSH) plugin that shows the git branch of the current
session's project folder under the composer:

```
● feature/add-feature-foo
```

- 🟢 green dot: the working tree is clean
- 🟡 yellow dot: uncommitted changes (staged, unstaged **or untracked** files; ignored files never count)
- detached HEAD: the short commit SHA is shown instead of a branch name
- folder is not a git repository (or git is missing): **nothing is rendered**

Where it appears:

| Screen | Slot | Position |
|---|---|---|
| Running session | `conversation.composer.dock` | stats row under the input box, after the context meter (`3%`) |
| New Session | `conversation.hero.options` | right end of the `<workspace> · <mode>` row above the input box |

The status refreshes every 3 s while the tab is visible, when the window regains
focus, and whenever a turn starts or ends.

## How it works

- `lib/index.js` (host): registers `GET /api/dsh-git-status/status?path=<abs dir>`
  on DSH's web server (default authentication, so only the logged-in web UI can call it).
  It runs `git --no-optional-locks status --porcelain=v2 --branch -z` with a 3 s timeout.
- `lib/client.js` (browser): resolves the session folder exactly like DSH's
  Environment panel (current working directory → directory the session was created in →
  workspace path), polls the route and renders the badge.

Both halves are plain JavaScript, so there is no build step.

## Install

Requires DSH `>= 0.3.0-rc.4`, plus `git` and `pnpm` on the machine running DSH.

1. Stop the running `dsh web` (Ctrl+C in its terminal).
2. Install the plugin from GitHub into your `web` profile:

   ```sh
   npx @deepseek-ai/dsh plugin --profile web add github:ofhellsfire/dsh-git-status-plugin
   ```

   This adds the dependency to `~/.dsh/profiles/web/package.json` and appends
   `dsh-git-status-plugin` to its `dsh.profile.bundles` list. The plugin has no
   build or install scripts, so pnpm needs no `allowBuilds` entry for it.

   To pin a release or commit, append it: `github:ofhellsfire/dsh-git-status-plugin#<tag-or-sha>`.

3. Optionally verify without booting. The output should contain a `# == dsh-git-status-plugin` layer:

   ```sh
   npx @deepseek-ai/dsh --profile web --dump-config | grep -A3 'dsh-git-status-plugin'
   ```

4. Start DSH again the way you normally do (`npm exec @deepseek-ai/dsh web`) and reload the browser tab.

### Update

An unpinned install stays on the commit it was installed from until you update it:

```sh
npx @deepseek-ai/dsh plugin --profile web update dsh-git-status-plugin
```

Then restart DSH. If you pinned a tag or commit, run the `add` command again with the new one.

### Uninstall / disable

```sh
npx @deepseek-ai/dsh plugin --profile web remove dsh-git-status-plugin
```

Or keep it installed but disable it in your profile's `~/.dsh/profiles/web/cordis.patch.yml`:

```yaml
- id: git-status
  disabled: true
```

## Development

```sh
npm install   # dev-only: react, react-dom, jsdom for the client tests
npm test
```

To try local changes, link your checkout into the profile instead of the GitHub version
(run from the checkout, then restart DSH after each edit):

```sh
npx @deepseek-ai/dsh plugin --profile web add "link:$PWD"
```

## License

[MIT](LICENSE)
