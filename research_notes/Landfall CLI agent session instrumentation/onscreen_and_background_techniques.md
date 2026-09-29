# On-screen and background techniques for `landfall --agent <x>`: pre-launch picker, PTY wrapping vs not, ambient presentation channels, background finding inference, and the human-factors evidence (state as of 29 September 2026)

*Method note: primary sources were used where the egress proxy allowed. Several vendor doc sites were blocked for direct fetch (iterm2.com, sw.kovidgoyal.net, ghostty.org, zellij.dev, learn.microsoft.com, docs.github.com, cursor.com, blog.langchain.com/www.langchain.com, arxiv.org, dl.acm.org, man.openbsd.org). Where that happened I used the same project's source on GitHub (kitty, zellij, WezTerm, tmux, iTerm2, Windows Terminal docs repo, Ghostty PRs) or, failing that, a search-engine summary. Each such case is labelled "(search summary)". The `external/landfall-cli` submodule is uninitialized in this worktree (`git submodule status` prints a leading `-`, pinned at `8f112bc5`), so the CLI's dependencies were read from GitHub `main`.*

## 1. Picker: which Go TUI stack for a pre-launch incident picker, and how to hand the terminal to the agent (exec vs supervised child), including Windows

### Takeaway
Use Bubble Tea v2 with the Bubbles v2 `list` component and Lip Gloss v2. It has a fuzzy filter built in, multi-line item delegates, and modern terminal-mode handling, and Charm has run it in production under its own coding agent. On every platform, hand the terminal over by exiting the picker completely and then running the agent as a supervised child with no PTY (it inherits stdin, stdout and stderr). `syscall.Exec` does not exist on Windows. On Unix, replacing the process with `exec` also removes any in-process place for the background companion to live.

### Cited Findings
- **The CLI today.** The public CLI module `github.com/landfalls-ai/landfall-cli` is Go 1.24.1. Its direct dependencies are cobra v1.10.2, viper v1.21.0, `github.com/pkg/browser`, a socket.io/engine.io client (zishang520) and `golang.org/x/term` v0.33.0. It has no Charm, tview/tcell, promptui or creack/pty dependency. — [landfall-cli go.mod (main)](https://raw.githubusercontent.com/landfalls-ai/landfall-cli/main/go.mod)
- **Charm v2 release.** Bubble Tea v2, Lip Gloss v2 and Bubbles v2 left beta together, announced 24 February 2026. They bring "highly optimized rendering, advanced compositing, higher-fidelity input handling, and a more declarative API". Imports moved to vanity paths such as `charm.land/bubbletea/v2`. The v2 branches ran Charm's AI coding agent **Crush** in production before release, and "Lip Gloss is now pure" (Bubble Tea owns the I/O). — [Charm v2 announcement](https://charm.land/blog/v2/) (search summary); [Lobsters thread](https://lobste.rs/s/1to8sq/charm_v2_major_releases_for_bubble_tea_lip)
  - The GitHub v2.0.0 release page fetch reported the date as "February 24, 2024". That conflicts with the announcement and with pkg.go.dev's version history, so the year looks like an extraction error. — [Bubble Tea v2.0.0 release](https://github.com/charmbracelet/bubbletea/releases/tag/v2.0.0)
- **Bubble Tea v2 headline features** — [v2.0.0 release notes](https://github.com/charmbracelet/bubbletea/releases/tag/v2.0.0):
  - a new "Cursed Renderer" "based on the ncurses rendering algorithm";
  - a declarative `View` struct, where "you just *declare* what you want your view to look like" (alt screen and similar are fields);
  - "Progressive keyboard enhancements";
  - `tea.PasteMsg`/`PasteStartMsg`/`PasteEndMsg` for bracketed paste;
  - synchronized output ("Bubble Tea will try and use mode 2026");
  - native OSC 52 clipboard;
  - a native progress bar.
- **Current v2 version and API.** v2.0.10 was published on 24 September 2026. The API includes `Exec`/`ExecProcess`, which runs "the given *exec.Cmd in a blocking fashion, effectively pausing the Program". It also has `ReleaseTerminal()`/`RestoreTerminal()` and the options `WithInput`, `WithOutput`, `WithEnvironment`, `WithWindowSize` and `WithoutSignalHandler`. The keyboard docs refer to "the Windows Console API". — [pkg.go.dev charm.land/bubbletea/v2](https://pkg.go.dev/charm.land/bubbletea/v2)
- **Recent v2 patches.** These restore the "kitty keyboard stack on exit", fix "mouse releases when Kitty Keyboard was active", optimize "Capability queries" for programs without input, and fix "Screen clearing issues when switching terminal tabs". — [Bubble Tea releases](https://github.com/charmbracelet/bubbletea/releases)
- **Bubbles v2 `list`** (v2.2.1, 24 August 2026) — [pkg.go.dev charm.land/bubbles/v2/list](https://pkg.go.dev/charm.land/bubbles/v2/list):
  - "DefaultFilter uses the sahilm/fuzzy to filter through the list. This is set by default."
  - Items implement `FilterValue()`, and there are three filter states (unfiltered, filtering, applied).
  - It also provides a status bar, pagination, help, custom delegates for multi-line title-plus-description rows, and match highlighting (`MatchesForItem()`).
- **Huh v2** (`charm.land/huh/v2`) — [charmbracelet/huh README](https://github.com/charmbracelet/huh):
  - "Each field has a Run method" for one-off prompts.
  - `TitleFunc`/`OptionsFunc` give dynamic options.
  - An accessible mode, `form.WithAccessible(true)`, is "designed specifically for screen readers".
  - "A huh.Form is just a tea.Model".
  - The README does not document type-to-filter for `Select`.
- **go-fuzzyfinder** is a library for "fuzzy-finding with an fzf-like terminal user interface". It offers `Find`/`FindMulti`, a preview window and preselection, uses tcell as its backend, and is MIT-licensed. — [ktr0731/go-fuzzyfinder](https://github.com/ktr0731/go-fuzzyfinder)
- **tview** is a widget library (forms, lists, tables, trees, modals, flex/grid layouts) built on tcell v2. Its application takes over the full terminal through the alternate screen, and the README stresses backwards compatibility. K9s and podman-tui are among its users. — [rivo/tview](https://github.com/rivo/tview)
- **promptui** `Select` "supports pagination, search, detailed view and custom templates". Fuzzy filtering is not advertised, and the fetched page showed no maintenance statement. — [manifoldco/promptui](https://github.com/manifoldco/promptui)
- **No process replacement on Windows.** Go's `syscall.Exec` there is literally `func Exec(argv0 string, argv []string, envv []string) (err error) { return EWINDOWS }`. — [Go source, syscall/exec_windows.go](https://raw.githubusercontent.com/golang/go/master/src/syscall/exec_windows.go)
- **Screen-reader precedent in the agent.** Claude Code's screen reader mode "always renders as plain scrolling text", a precedent for an accessible, non-TUI fallback. — [Claude Code: Configure your terminal](https://code.claude.com/docs/en/terminal-config)

**Picker library comparison (September 2026):**

| Option | Fuzzy filter built in | Rich rows (severity chip, status, room size) | Live list updates | Screen mode | Windows | Maturity |
|---|---|---|---|---|---|---|
| Bubble Tea v2 + Bubbles v2 `list` + Lip Gloss v2 | Yes, `sahilm/fuzzy` by default ([list docs](https://pkg.go.dev/charm.land/bubbles/v2/list)) | Yes, custom delegates | Yes: any goroutine can send a `tea.Msg` (the socket.io client already in the CLI can feed it) | Inline or alt-screen, declared on `View` ([v2 notes](https://github.com/charmbracelet/bubbletea/releases/tag/v2.0.0)) | Yes (Windows Console API referenced, [pkg.go.dev](https://pkg.go.dev/charm.land/bubbletea/v2)) | Stable v2 since Feb 2026; used by Crush |
| Huh v2 `Select` | Not documented ([README](https://github.com/charmbracelet/huh)) | Limited | `OptionsFunc` | Inline form | Not stated | Stable v2 |
| go-fuzzyfinder | Yes, fzf-like ([README](https://github.com/ktr0731/go-fuzzyfinder)) | Preview pane | Not verified | Full screen (tcell) | Not verified | 519 stars |
| tview `List`/`Table` | No built-in fuzzy (would need custom code) | Yes | Not verified here | Full screen, alt screen ([README](https://github.com/rivo/tview)) | Via tcell (not verified) | Mature (K9s) |
| promptui `Select` | "search", not fuzzy ([README](https://github.com/manifoldco/promptui)) | Templates | No | Inline | Not verified | Low activity (not confirmed) |

### Inferences
- **Stack.**
  - Build the picker with Bubble Tea v2, a Bubbles `list` with a custom two-line delegate, and Lip Gloss v2. An example row: `SEV1 ● INC-2231 checkout 5xx · mitigating · 7 in room · 14m`, with a second line holding the commander and the last timeline event.
  - The built-in fuzzy filter covers "type to find", and the CLI's existing socket.io client can push live room-size and status updates into the model as messages.
  - Use Huh only for secondary yes/no prompts.
  - This adds one terminal abstraction (Charm's) next to the existing `x/term`. tview and go-fuzzyfinder would each pull in tcell as a second one.
- **Skippability.** The picker must never block automation:
  - skip it when `--incident`/`LANDFALL_INCIDENT` is given, or when stdin or stdout is not a TTY;
  - offer an accessible numbered-list fallback, as Huh's accessible mode and Claude Code's screen reader mode do.
- **Clean hand-back.**
  - The picker must fully exit (`Program.Run` returns) before the agent starts. Bubble Tea then restores what it enabled: alternate screen, mouse, bracketed paste, and the kitty keyboard flags, which the v2 patch notes say are now restored on exit.
  - Print exactly one plain line afterwards, e.g. "Joined INC-2231 (SEV1) — room: <OSC 8 link> — launching claude…". It is the only trace left in scrollback and gives context without a persistent chrome.
- **Drain pending query replies.** Stray terminal-query responses are a specific hazard. If the picker sends capability queries (Bubble Tea v2 does some), replies that arrive after the picker stops reading land on the agent's stdin as junk keystrokes. Either suppress queries in the picker or drain stdin briefly before launching (inferred from the v2 "capability queries" notes; not tested).
- **Exec vs supervised child:**

| Approach | Unix | Windows | Rendering interference | Where the companion lives | Lifecycle visibility |
|---|---|---|---|---|---|
| `syscall.Exec` (replace process) | Yes; the agent keeps the PID | **Unavailable** (`EWINDOWS`) | None | Only in the per-machine daemon | Daemon must watch the PID it was told before `exec` |
| Supervised child, no PTY (inherits stdio) | Yes | Yes | None: the child owns the TTY directly | In-process goroutines, and/or the daemon | Parent sees start, exit and exit code |
| Supervised child in a PTY (wrapper) | Yes (creack/pty) | Needs ConPTY | High (see §2) | In-process | Full, including the output byte stream |

- **Recommendation: supervised child without a PTY on all platforms.** One code path, and the only one that works on Windows.
  - While the child runs, the parent neither reads stdin nor writes to stdout.
  - It ignores SIGINT/SIGQUIT (the terminal delivers Ctrl+C to the foreground process group, which includes the child), forwards SIGTERM/SIGHUP, and exits with the child's status.
  - Offer `--exec` as an opt-in on Unix for users who want nothing between them and the agent. In that mode every companion feature must come from the daemon.

### Gaps
- The minimum Go version for Bubble Tea v2 was not checked against the CLI's Go 1.24.1.
- Whether Huh v2's `Select` supports filtering, whether go-fuzzyfinder and tview support live reload, and promptui's maintenance status were not verified.
- Windows console Ctrl+C semantics for a supervising parent with an inherited-console child were not verified against primary Microsoft docs (learn.microsoft.com was blocked).

## 2. Wrapping the agent in a PTY vs not: Go mechanics, emulation libraries, concrete risks with full-screen and inline agent TUIs, and how tmux-style wrappers cope

### Takeaway
Wrapping is easy to start and open-ended to maintain. Once Landfall sits in the byte path, every terminal protocol the agent uses becomes Landfall's compatibility problem. The list covers synchronized output, kitty keyboard stacks, bracketed paste, mouse, OSC 52, OSC 8/9/99/777, progress, images, scrollback and capability detection. tmux's configuration surface and Claude Code's open issue trail show each one failing in practice. Default to not wrapping. Keep a pass-through PTY only as a fallback for agents with no structured event surface.

### Cited Findings
- **creack/pty.** The latest release is v1.1.24 (31 October 2024). Its API — [pkg.go.dev creack/pty](https://pkg.go.dev/github.com/creack/pty):
  - `Start` / `StartWithSize` assign "a pseudo-terminal tty os.File to c.Stdin, c.Stdout, and c.Stderr";
  - `InheritSize` "should be run in a signal handler for syscall.SIGWINCH";
  - `Setsize` / `GetsizeFull` / `Open` complete the set.
  - The README's shell example puts stdin in raw mode with `term.MakeRaw(int(os.Stdin.Fd()))` and handles `signal.Notify(ch, syscall.SIGWINCH)` with `pty.InheritSize`. It also sends an initial `SIGWINCH` to size the PTY. — [creack/pty README](https://github.com/creack/pty)
- **Windows ConPTY in creack/pty** has stayed at proposal stage across issue #95 (2020), PR #109 (2020), PR #155 and issue #169 (2023). pkg.go.dev renders the package for windows/amd64, but no ConPTY API is documented. — [#95](https://github.com/creack/pty/issues/95), [#109](https://github.com/creack/pty/pull/109/files), [#155](https://github.com/creack/pty/pull/155/files), [#169](https://github.com/creack/pty/issues/169), [pkg.go.dev](https://pkg.go.dev/github.com/creack/pty)
- **Cross-platform Go PTY options** (search summaries):
  - `charmbracelet/x/xpty`: "The returned PTY will be a Unix PTY on Unix systems and a ConPTY on Windows". — [xpty](https://pkg.go.dev/github.com/charmbracelet/x/xpty)
  - `charmbracelet/x/conpty`. — [conpty](https://pkg.go.dev/github.com/charmbracelet/x/conpty)
  - `aymanbagabas/go-pty`: Unix PTYs plus ConPTY. "Windows requires updating the process running in the PTY with a special attribute to enable ConPty support, which is not possible with os/exec", so go-pty has its own `Cmd` type. — [go-pty](https://pkg.go.dev/github.com/aymanbagabas/go-pty)
- **charmbracelet/x/vt** is "a virtual terminal emulator that can be used to emulate a modern terminal application". It provides:
  - `Emulator` and `SafeEmulator`;
  - alt-screen tracking (`IsAltScreen()`) and a scrollback buffer (default 10,000 lines);
  - callbacks for bell, title, cursor and colors;
  - CSI/DCS/OSC/APC handlers and rendering to styled strings.
  It is published only as an untagged pseudo-version, `v0.0.0-20260927004216-9c77d672503d` (27 September 2026), so it is experimental. — [pkg.go.dev x/vt](https://pkg.go.dev/github.com/charmbracelet/x/vt)
- **Kitty keyboard protocol** — [kitty keyboard-protocol.rst](https://raw.githubusercontent.com/kovidgoyal/kitty/master/docs/keyboard-protocol.rst):
  - push is `CSI > flags u`, pop is `CSI < n u`, query is `CSI ? u`;
  - "The main and alternate screens in the terminal emulator must maintain their own, independent, keyboard mode stacks";
  - terminals implementing it: foot, ghostty, iTerm2, Microsoft Terminal, rio, WezTerm, xterm.js, alacritty;
  - libraries: bubbletea, tcell and others.
- **Windows Terminal 1.25 Preview** added kitty keyboard protocol support. It also allows OSC 52 clipboard writes only while the app is focused, to prevent clipboard hijacking. — [Windows Terminal Preview 1.25 release](https://devblogs.microsoft.com/commandline/windows-terminal-preview-1-25-release/) (search summary)
- **Synchronized output** is DEC mode 2026: enable with `CSI ? 2026 h`, disable with `l`, query with `CSI ? 2026 $ p`. — [contour vt-extensions: synchronized-output](https://github.com/contour-terminal/vt-extensions/blob/master/synchronized-output.md)
  - Supported by Alacritty, foot, Ghostty, iTerm2, kitty, Warp, WezTerm, Windows Terminal, xterm.js, Zellij and bubbletea, among others.
  - Konsole, urxvt and VTE/GNOME Terminal are listed as unknown or unsupported, and tmux is not listed.
- **Claude Code inside tmux** — [Claude Code: Configure your terminal](https://code.claude.com/docs/en/terminal-config):
  - "by default Shift+Enter submits instead of inserting a newline, and desktop notifications and the progress bar never reach the outer terminal";
  - the documented fix is `set -g allow-passthrough on`, `set -s extended-keys on`, `set -as terminal-features 'xterm*:extkeys'`.
- **Claude Code flicker and scrollback** — [same page](https://code.claude.com/docs/en/terminal-config):
  - "If the display flickers or the scroll position jumps", users are pointed to fullscreen rendering. In that mode "you scroll with the mouse or PageUp inside Claude Code rather than with your terminal's native scrollback".
  - `CLAUDE_CODE_FORCE_SYNC_OUTPUT=1` exists for terminals that support synchronized output but aren't "auto-detected, such as Emacs `eat`".
  - So the agent's rendering depends on detecting the *outer* terminal.
- **Claude Code Shift+Enter support by terminal** — [same page](https://code.claude.com/docs/en/terminal-config):
  - works without setup in Ghostty, Kitty, iTerm2, WezTerm, Warp, Apple Terminal and Windows Terminal;
  - works in foot and Alacritty ≥0.16 through the kitty keyboard protocol;
  - needs `/terminal-setup` in VS Code, Cursor and Zed;
  - is unavailable in gnome-terminal and JetBrains.
  - `/terminal-setup` must run "in the host terminal rather than inside tmux or screen".
  - In iTerm2, `/terminal-setup` enables "Applications in terminal may access clipboard" for `/copy` (OSC 52 permission).
- **Claude Code issues caused by an intermediary layer:**
  - [#37283](https://github.com/anthropics/claude-code/issues/37283): "TUI flickers/cursor jumps in tmux during streaming output (missing DECSET 2026 synchronized output)".
  - [#9935](https://github.com/anthropics/claude-code/issues/9935): "Excessive scroll events causing UI jitter in terminal multiplexers (4,000-6,700 scrolls/second)".
  - [#78412](https://github.com/anthropics/claude-code/issues/78412): the docs used "an outdated tmux 3.4 synchronized-output threshold". A search summary of the changelog says tmux "through the 3.6 series lacks synchronized output".
  - [#80411](https://github.com/anthropics/claude-code/issues/80411): asks for a way to force-*disable* synchronized output.
- **tmux's mitigation toolkit** — [tmux.1 (roff source)](https://raw.githubusercontent.com/tmux/tmux/master/tmux.1) (fetch summary):
  - `terminal-features` items: hyperlinks, sync, extkeys, clipboard, osc7, ccolour, strikethrough, sixel, usstyle, RGB;
  - `allow-passthrough` (on/all/off), under which DCS-wrapped sequences pass to the outer terminal unchanged;
  - `extended-keys` / `extended-keys-format`;
  - control mode (`-C`; `-CC` disables echo).
  - OSC 8 through tmux needs v3.4 plus configuration. — [OSC8-Adoption](https://github.com/Alhadis/OSC8-Adoption)
- **Zellij 0.45.0** (20 August 2026) added "Kitty Graphics Protocol: Image rendering with proper pane tracking" and OSC 133 shell integration. A multiplexer has to engineer each protocol explicitly. — [zellij releases](https://github.com/zellij-org/zellij/releases)
- **Protocol collisions a wrapper would inherit.** Ghostty notes that OSC 9;4 (progress) collides with iTerm2-style OSC 9 notifications, and that "OSC 9;4 always parses as a progress report". — [Ghostty 1.2.0 release notes](https://ghostty.org/docs/install/release-notes/1-2-0) (search summary)
- **OSC 99 replies arrive as terminal input.** A kitty OSC 99 notification with `a=report` answers `OSC 99 ; i=identifier ; <button> ST`, and close events (`c=1`) answer similarly. Those replies come back through the terminal's input stream to whichever process reads the TTY. — [kitty desktop-notifications.rst](https://raw.githubusercontent.com/kovidgoyal/kitty/master/docs/desktop-notifications.rst)

**Risk matrix for sitting between the user and an agent TUI:**

| Feature | What a wrapper must do | Evidence of real breakage or complexity |
|---|---|---|
| Synchronized output (2026) | Pass through, or buffer and flush atomically; answer DECRQM | Flicker in tmux ([#37283](https://github.com/anthropics/claude-code/issues/37283)); tmux absent from the [support list](https://github.com/contour-terminal/vt-extensions/blob/master/synchronized-output.md) |
| Kitty keyboard protocol | Track push/pop per screen (main and alt stacks), or pass through verbatim | [Spec](https://raw.githubusercontent.com/kovidgoyal/kitty/master/docs/keyboard-protocol.rst); Shift+Enter breaks under tmux without `extended-keys` ([CC docs](https://code.claude.com/docs/en/terminal-config)) |
| Bracketed paste | Keep paste markers intact both ways | Modern TUIs model paste explicitly ([Bubble Tea v2](https://github.com/charmbracelet/bubbletea/releases/tag/v2.0.0)) |
| Mouse reporting and selection | Must not claim the mouse for its own UI, or the agent's mouse modes and native selection break | CC fullscreen mode scrolls with the mouse inside the app ([CC docs](https://code.claude.com/docs/en/terminal-config)) |
| Alternate screen and scrollback | Any overlay or reserved row fights full-screen repaints; native scrollback must stay intact | CC's default mode relies on native scrollback, while fullscreen mode draws on a separate screen ([CC docs](https://code.claude.com/docs/en/terminal-config)); x/vt exposes `IsAltScreen()` ([docs](https://pkg.go.dev/github.com/charmbracelet/x/vt)) |
| OSC 52 clipboard | Pass through; outer terminals may gate it by focus | WT 1.25 focus gating ([devblogs](https://devblogs.microsoft.com/commandline/windows-terminal-preview-1-25-release/)); iTerm2 needs a permission ([CC docs](https://code.claude.com/docs/en/terminal-config)) |
| Notifications and progress (OSC 9/99/777, 9;4) | Pass through, and route replies back to the right reader | tmux swallows them without passthrough ([CC docs](https://code.claude.com/docs/en/terminal-config)); OSC 9 vs 9;4 collision ([Ghostty](https://ghostty.org/docs/install/release-notes/1-2-0)) |
| Images (kitty graphics, sixel) | Implement or pass through with pane-accurate placement | Zellij only added this in 0.45 ([releases](https://github.com/zellij-org/zellij/releases)); tmux has a `sixel` terminal feature ([tmux.1](https://raw.githubusercontent.com/tmux/tmux/master/tmux.1)) |
| Capability detection | The agent detects the terminal from env and queries; a wrapper changes the answers | `CLAUDE_CODE_FORCE_SYNC_OUTPUT` exists for undetected terminals ([CC docs](https://code.claude.com/docs/en/terminal-config)) |
| Output volume and latency | Relay very high write rates without adding jank | 4,000–6,700 scrolls/s in multiplexers ([#9935](https://github.com/anthropics/claude-code/issues/9935)); no latency measurement found |

### Inferences
- **Do not wrap by default.** A byte-transparent PTY relay keeps most features working, because the outer terminal still interprets everything. It still cannot draw anything of its own without corrupting the agent's screen model.
- **If Landfall ever needs a visible strip**, it would have to shrink the child's reported size (rows−1) and paint the last row itself. Every alt-screen switch, full clear, scroll-region change and resize would then need handling. This is fragile with an agent that switches between inline and fullscreen renderers.
- **Observing output bytes is a poor finding source.** Parsing the agent's rendered TUI with x/vt to infer "findings" is strictly worse than the structured surfaces (hooks, transcripts, ACP events), which are researched separately. A wrapper's one real advantage, the output stream, is the least useful input.
- **On Windows**, a wrapper means ConPTY through xpty or go-pty, plus that library's own `Cmd` type. That is more surface to test, for an extra layer with no product value.
- **tmux shows the true cost**: its mitigation is a long list of opt-in features (`allow-passthrough`, `extended-keys`, `terminal-features`, `set-clipboard`) that users must configure. Landfall would inherit the same support burden, with less expertise and fewer users filing bugs.

### Gaps
- No published measurement of the latency Go PTY relays add was found.
- `hinshun/vt10x` and tcell-based terminal widgets (e.g. `tcell-term`) were not evaluated.
- ConPTY's own re-encoding or passthrough behavior was not verified.
- tmux's current synchronized-output status (3.6 and later) rests on a secondary summary.
- The tmux `display-popup` and `allow-passthrough` wording could not be transcribed verbatim; the man page fetch was truncated and man.openbsd.org was blocked.

## 3. Non-wrapping presentation channels: title, notifications, hyperlinks, programmatic side panes, scripting APIs, tray/menu-bar and browser surfaces, with a terminal support matrix

### Takeaway
No single in-terminal channel works everywhere. Portable, focus-safe ambient information comes from four places:
- OS-level surfaces owned by the daemon or the Landfall Edge app (native notifications with action buttons; a menu-bar or tray count);
- opt-in, no-focus side panes where the multiplexer or terminal supports them (tmux `split-window -d`, zellij `--no-focus`/`--floating --pinned`, kitty `--keep-focus`);
- best-effort title, badge and status-line hints;
- a local web view for anything rich.

Escape-sequence notifications are useful mainly for SSH/remote sessions. Emit them only while the agent is idle and never ask for replies, because replies come back through the agent's input.

### Cited Findings
**Titles**
- VS Code's terminal tab title defaults to `"${process}"`. Showing the title an application sets needs `"terminal.integrated.tabs.title": "${sequence}"`. — [VS Code: Terminal Appearance](https://code.visualstudio.com/docs/terminal/appearance) (search summary); [vscode #291275](https://github.com/microsoft/vscode/issues/291275)
- tmux `set-titles` / `set-titles-string` drive the outer terminal's title from tmux formats. — [tmux.1](https://raw.githubusercontent.com/tmux/tmux/master/tmux.1) (fetch summary)
- In kitty, "By default, title is controlled by the child process" (launch `--title`). — [kitty launch.py](https://raw.githubusercontent.com/kovidgoyal/kitty/master/kitty/launch.py)

**OSC 8 hyperlinks** — [Alhadis/OSC8-Adoption](https://github.com/Alhadis/OSC8-Adoption)
- Supported: iTerm2 3.1; Ghostty (PR #1928, 2024); kitty 0.19; WezTerm (2018); Alacritty 0.11; Windows Terminal 1.4; VS Code 1.72 (xterm.js 5); tmux 3.4 (needs config); Zellij 0.21; foot; Konsole (off by default); GNOME Terminal/VTE.
- Not supported: Terminal.app, JetBrains IDEs, GNU screen.
- Terminal.app "silently swallows OSC 8 escapes", and macOS Tahoe's Terminal added 24-bit color and Powerline fonts but no OSC 8. — (search summary citing [dfadler/zombie-mermaid #535](https://github.com/dfadler/zombie-mermaid/pull/535))

**Desktop notifications via escape sequences**
- **kitty OSC 99** — [kitty desktop-notifications.rst](https://raw.githubusercontent.com/kovidgoyal/kitty/master/docs/desktop-notifications.rst):
  - syntax is `ESC ] 99 ; metadata ; payload ESC \`;
  - buttons come from `p=buttons` (on macOS they appear "as a drop down menu");
  - `a=report|focus` controls activation;
  - close events (`c=1`, 0.36.0), urgency (`u=0/1/2`, 0.35.0), icons, and a support query (`p=?`, 0.36.0) are available;
  - `kitten notify` is a statically compiled CLI for the same features.
- **Notification support by terminal** — [alessaba/termnotify](https://github.com/alessaba/termnotify) (third-party):
  - OSC 9: iTerm2, Apple Terminal, Ghostty, kitty (legacy).
  - OSC 777: Ghostty, WezTerm, kitty (since 0.24), Warp, VTE-based terminals (varies by app).
  - OSC 99: Ghostty ("implements OSC 99 in parser; newer than docs"), kitty, foot.
  - Windows Terminal: OSC 9 is the ConEmu subcommand family; OSC 777 is behind `compatibility.allowOSC777` (default off) and "suppresses toast while focused".
  - No native support: VS Code, Alacritty, Konsole.
  - tmux needs DCS passthrough with `allow-passthrough on`. For Zellij, "Detection disabled; requires explicit protocol".
  - Caveat: "OSC 9 is overloaded: a body starting with `N;` is a ConEmu subcommand … so don't start messages with digits and a semicolon."
- **WezTerm (primary doc)** produces notifications from both `OSC 777;notify;title;body` and `OSC 9;body` (since build 20240127). `notification_handling` accepts `AlwaysShow`, `NeverShow`, `SuppressFromFocusedPane`, `SuppressFromFocusedTab` or `SuppressFromFocusedWindow`. — [notification_handling.md](https://raw.githubusercontent.com/wezterm/wezterm/main/docs/config/lua/config/notification_handling.md). *This contradicts termnotify, which lists WezTerm as OSC 777 only; prefer the primary doc.*
- **Windows Terminal OSC 777** (`OSC 777 ; notify ; title ; body ST`) was merged on 4 June 2026 behind `compatibility.allowOSC777`, default false. It is suppressed while the window is focused, and clicking the toast "summons the terminal window that sent it". The fetched page did not say which release ships it. — [microsoft/terminal PR #20012](https://github.com/microsoft/terminal/pull/20012); history in [issue #7718](https://github.com/microsoft/terminal/issues/7718) and [PR #14425](https://github.com/microsoft/terminal/pull/14425)
- **Claude Code's own notifications** — [Claude Code terminal config](https://code.claude.com/docs/en/terminal-config):
  - By default Claude Code sends a desktop notification "only in Ghostty, Kitty, and iTerm2". iTerm2 needs "Notification Center Alerts" → "Send escape sequence-generated alerts" enabled.
  - "The desktop notification reaches your local machine over SSH".
  - Terminals like Warp and the VS Code integrated terminal don't receive it; hooks or the terminal bell are used instead.
- **VS Code** has no native OSC-notification support. Third-party extensions such as `vscode-terminal-osc-notifier` turn terminal messages into native notifications. — [wbopan/vscode-terminal-osc-notifier](https://github.com/wbopan/vscode-terminal-osc-notifier)

**Progress (OSC 9;4)**
- Windows Terminal documents progress-bar sequences. — [Microsoft Learn: Set the progress bar in the Windows Terminal](https://learn.microsoft.com/en-us/windows/terminal/tutorials/progress-bar-sequences) (search result)
- Ghostty 1.2 renders a native progress bar and calls itself the first macOS terminal to do so. — [Ghostty 1.2.0 notes](https://ghostty.org/docs/install/release-notes/1-2-0) (search summary)
- Claude Code's progress bar only reaches the outer terminal through tmux with passthrough. — [CC docs](https://code.claude.com/docs/en/terminal-config)

**Programmatic panes, overlays and scripting**
- **tmux** — [tmux.1](https://raw.githubusercontent.com/tmux/tmux/master/tmux.1):
  - `split-window -d`: "the session does not make the new pane the current pane". Also `-l size`, `-h/-v`, `-b` (left/above) and `-f` (full width/height).
  - `display-popup` draws a popup over panes, with title and border flags.
  - Multi-line status bars (`status` 2–5 with `status-format`), `pane-border-status`/`pane-border-format`, `display-message`, and control mode (`-C`/`-CC`).
  - The man page says "Panes are not updated while a popup is present", but a user reported this looks outdated. — [tmux #3158](https://github.com/tmux/tmux/issues/3158)
- **zellij `run` and `action new-pane`** (current source) — [zellij cli.rs](https://raw.githubusercontent.com/zellij-org/zellij/main/zellij-utils/src/cli.rs):
  - `--floating`, `--pinned` ("always on top"), `--x/--y/--width/--height` (cells or %), `--in-place`, `--stacked`, `--borderless`, `--tab-id`, `--near-current-pane`, `--blocking`/`--block-until-exit*`;
  - `--no-focus`: "open the pane without changing the focus of any client, placing it relative to the pane the command was issued from".
  - `zellij pipe` sends named payloads to a plugin (`--plugin`, `--name`, `--args`, `--floating-plugin` defaults to floating).
  - Versions: 0.44.0 (23 March 2026) added native Windows support, "CLI Automation: Blocking commands, send-keys, pane listing, subscribe to updates" and borderless panes. 0.45.0/0.45.1 (20 and 28 August 2026) added nested sessions and kitty graphics. — [zellij releases](https://github.com/zellij-org/zellij/releases)
- **kitty `launch`** (via `kitten @ launch`) — [kitty launch.py](https://raw.githubusercontent.com/kovidgoyal/kitty/master/kitty/launch.py):
  - `--location` values: `first, after, before, neighbor, last, vsplit, hsplit, split, default`;
  - `--keep-focus`: "Keep the focus on the currently active window instead of switching to the newly opened window";
  - `--type` values include `overlay`, `os-window`, `background` and `os-panel` ("creates the new OS Window as a desktop panel"); `--bias` sets size.
  - Remote control needs `allow_remote_control` or `remote_control_password`. "`kitten @` messaging works only when run inside a kitty window … within a kitty window it even works over SSH". An unknown password makes kitty "interactively prompt the user to allow or disallow". — [kitty remote-control.rst](https://raw.githubusercontent.com/kovidgoyal/kitty/master/docs/remote-control.rst)
- **WezTerm `cli split-pane`** — [WezTerm split-pane doc](https://raw.githubusercontent.com/wezterm/wezterm/main/docs/cli/cli/split-pane.md); [activate-pane](https://wezterm.org/cli/cli/activate-pane.html):
  - options: `--left/--right/--top/--bottom`, `--cells`/`--percent`, `--pane-id`, `--top-level`, `--cwd`, `--move-pane-id`;
  - prints the new pane id; `WEZTERM_PANE` identifies the current pane;
  - an open request to "add `split-pane` option to silent and retain focus" implies focus moves to the new pane ([wezterm #2707](https://github.com/wezterm/wezterm/issues/2707)); `wezterm cli activate-pane --pane-id` moves it back.
- **iTerm2 Python API** — [iTerm2 session.py](https://raw.githubusercontent.com/gnachman/iTerm2/master/api/library/python/iterm2/iterm2/session.py):
  - `async_split_pane(vertical, before, profile, profile_customizations)` returns a new `Session`; its docstring does not say whether focus moves;
  - `async_activate(select_tab, order_window_front)`;
  - `async_set_variable("user.*")`;
  - `async_inject` "as though it were program output";
  - `async_send_text` "as though the user had typed it".
- **iTerm2 badges and variables.**
  - `OSC 1337 ; SetBadgeFormat=<base64> ST` sets the badge, and `OSC 1337 ; SetUserVar=name=<base64> ST` sets a user variable.
  - Variables can appear in the badge, title components and the status bar's interpolated component.
  - Sources — [iTerm2 Badges](https://iterm2.com/documentation-badges.html), [Scripting Fundamentals](https://iterm2.com/documentation-scripting-fundamentals.html) (search summaries).
- **Ghostty 1.3.0** (9 March 2026) shipped a *preview* AppleScript dictionary on macOS. — [ghostty PR #11208](https://github.com/ghostty-org/ghostty/pull/11208); [Ghostty 1.3.0 notes](https://ghostty.org/docs/install/release-notes/1-3-0) (search summary)
  - Objects: application, window, tab, terminal (with working directory).
  - Commands: split (right/left/down/up, with an optional "surface configuration"), new window/tab, input text/keys, focus.
  - Breaking changes are expected in 1.4.
- **Windows Terminal `wt -w 0 split-pane`**:
  - options: `-H/-V`, `--size`, `--duplicate`, `--profile`, `--startingDirectory`, `--title`; `-w 0` means "the most recently used window", and `move-focus` exists;
  - there is **no option to split without moving focus**. — [MicrosoftDocs terminal: command-line-arguments.md](https://raw.githubusercontent.com/MicrosoftDocs/terminal/main/TerminalDocs/command-line-arguments.md)
- **Alacritty** deliberately has no tabs or splits. `alacritty msg create-window` opens a window in the running instance over an IPC socket. — [alacritty-msg(1)](https://alacritty.org/cmd-alacritty-msg.html) (search summary)
- **Precedent from Claude Code.** Open feature requests ask Claude Code to support WezTerm ([#23574](https://github.com/anthropics/claude-code/issues/23574)) and Ghostty via AppleScript ([#35351](https://github.com/anthropics/claude-code/issues/35351)) as "split-pane backends" for agent teams. So an agent vendor already drives terminal splits programmatically in some terminals (which backends exist today was not verified).

**Outside the terminal**
- **terminal-notifier** — [julienXX/terminal-notifier](https://github.com/julienXX/terminal-notifier):
  - the README describes version 3 as rebuilt on Apple's `UserNotifications` framework "because the `NSUserNotification` API it used before was deprecated in macOS 11";
  - it requires macOS 10.14+, and `-action`/`-reply` bring back action buttons and inline replies;
  - whether v3 has been released was not confirmed.
- **notify-send** `--action=[NAME=]Text` "implies `--wait`", and the chosen action's NAME is written to stdout. — [notify-send(1), Arch](https://man.archlinux.org/man/notify-send.1.en) (search summary)
- **beeep** (Go) sends cross-platform desktop notifications. It uses godbus on Linux, and the `nodbus` build tag switches to `notify-send` only. — [gen2brain/beeep](https://github.com/gen2brain/beeep)
- **fyne.io/systray** (Go) covers the macOS menu bar, the Windows notification area, and Linux/BSD via the DBus StatusNotifier/AppIndicator spec ("older tray implementations may not load the icon"). It requires cgo, and it is a fork of getlantern/systray without the GTK dependency. — [fyne-io/systray](https://github.com/fyne-io/systray)
- **Chrome side panel.** The `sidePanel` API has been stable since Chrome 114. `sidePanel.open()` needs Chrome 116+ and works "only inside a user gesture", so a CLI cannot pop open a browser side panel by itself. — [chrome.sidePanel API](https://developer.chrome.com/docs/extensions/reference/api/sidePanel) (search summary)
- **Opening a browser.** The CLI already depends on `github.com/pkg/browser` for opening URLs. — [landfall-cli go.mod](https://raw.githubusercontent.com/landfalls-ai/landfall-cli/main/go.mod)

**Support matrix, in-terminal channels** (✅ supported · ⚠️ partial, opt-in or caveat · ❌ not supported · ? not verified in this pass):

| Channel | iTerm2 | Terminal.app | Ghostty | kitty | WezTerm | Alacritty | Windows Terminal | VS Code | JetBrains | tmux | zellij |
|---|---|---|---|---|---|---|---|---|---|---|---|
| OSC 0/2 title shown | ?¹ | ?¹ | ?¹ | ✅ (child controls title) [L] | ?¹ | ?¹ | ?¹ | ⚠️ needs `${sequence}` [V] | ? | ✅ `set-titles` [T] | ? |
| OSC 8 hyperlinks [O] | ✅ 3.1 | ❌ | ✅ | ✅ 0.19 | ✅ | ✅ 0.11 | ✅ 1.4 | ✅ 1.72 | ❌ | ✅ 3.4 + config | ✅ 0.21 |
| OSC 9 notification | ✅ must enable alerts [N][C] | ⚠️ termnotify only [N] | ✅ [N] | ✅ legacy [N] | ✅ [W] (termnotify says ❌) | ❌ [N] | ❌ OSC 9 = ConEmu [N] | ❌ [N][C] | ? | ⚠️ passthrough [C] | ? [N] |
| OSC 777 notification | ❌ [N] | ❌ [N] | ✅ [N] | ✅ ≥0.24 [N] | ✅ [W] | ❌ [N] | ⚠️ opt-in `allowOSC777`, off by default, not while focused, merged Jun 2026 [P] | ❌ [N] | ? | ⚠️ passthrough | ? |
| OSC 99 (buttons, callbacks) | ❌ [N] | ❌ [N] | ⚠️ parser [N] | ✅ native [K] | ❌ [N] | ❌ [N] | ❌ [N] | ❌ [N] | ? | ⚠️ passthrough; reply routing ? | ? |
| OSC 9;4 progress | ? | ? | ✅ 1.2 [G] | ? | ? | ? | ✅ [M] | ? | ? | ⚠️ passthrough [C] | ? |
| Sync output 2026 [S] | ✅ | ? | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ (xterm.js) | ? | ❌ not listed | ✅ |
| Kitty keyboard protocol [KP] | ✅ | ? | ✅ | ✅ | ✅ | ✅ (≥0.16 per [C]) | ✅ (1.25 Preview) | ⚠️ xterm.js implements it; Shift+Enter needs setup [C] | ❌ for Shift+Enter [C] | ⚠️ `extended-keys` [C] | ? |
| Split/side pane without stealing focus | ⚠️ Python API split; focus behavior ? [I] | ❌? | ⚠️ macOS AppleScript preview (1.3) [A] | ✅ `kitten @ launch --location=vsplit --keep-focus` (needs remote control) [L][R] | ⚠️ `cli split-pane` then `activate-pane` back [WZ] | ❌ no splits by design [AL] | ⚠️ `wt -w 0 sp`, focus moves; `move-focus` back [WT] | ❌? | ❌? | ✅ `split-window -d` [T] | ✅ `run --no-focus` [Z] |
| Floating / overlay | ? | ? | ? | ✅ `overlay`, `os-panel` [L] | ? | ❌ | ? | ? | ? | ✅ `display-popup` (update caveat) [T] | ✅ `--floating --pinned` [Z] |
| Scripting / remote control | ✅ Python API [I] | ? | ⚠️ AppleScript (macOS, preview) [A] | ✅ remote control [R] | ✅ `wezterm cli` [WZ] | ⚠️ `msg create-window` only [AL] | ⚠️ `wt` CLI [WT] | ❌? (extensions only) | ? | ✅ commands + control mode [T] | ✅ CLI actions, `pipe`, plugins [Z] |
| Badge / status surface | ✅ badge + status-bar user vars [B] | ? | ? | ? | ? | ❌? | ? | ? | ? | ✅ status lines 2–5, pane borders [T] | ⚠️ plugin via `zellij pipe` [Z] |

¹ Basic xterm title support is near-universal but was not individually verified for these terminals.

Source key:
- [A] [ghostty PR #11208](https://github.com/ghostty-org/ghostty/pull/11208)
- [AL] [alacritty-msg(1)](https://alacritty.org/cmd-alacritty-msg.html)
- [B] [iTerm2 Badges](https://iterm2.com/documentation-badges.html)
- [C] [Claude Code terminal config](https://code.claude.com/docs/en/terminal-config)
- [G] [Ghostty 1.2.0 notes](https://ghostty.org/docs/install/release-notes/1-2-0)
- [I] [iTerm2 session.py](https://raw.githubusercontent.com/gnachman/iTerm2/master/api/library/python/iterm2/iterm2/session.py)
- [K] [kitty desktop-notifications](https://raw.githubusercontent.com/kovidgoyal/kitty/master/docs/desktop-notifications.rst)
- [KP] [kitty keyboard-protocol](https://raw.githubusercontent.com/kovidgoyal/kitty/master/docs/keyboard-protocol.rst)
- [L] [kitty launch.py](https://raw.githubusercontent.com/kovidgoyal/kitty/master/kitty/launch.py)
- [M] [MS Learn progress bar](https://learn.microsoft.com/en-us/windows/terminal/tutorials/progress-bar-sequences)
- [N] [termnotify](https://github.com/alessaba/termnotify)
- [O] [OSC8-Adoption](https://github.com/Alhadis/OSC8-Adoption)
- [P] [WT PR #20012](https://github.com/microsoft/terminal/pull/20012)
- [R] [kitty remote-control](https://raw.githubusercontent.com/kovidgoyal/kitty/master/docs/remote-control.rst)
- [S] [synchronized-output spec](https://github.com/contour-terminal/vt-extensions/blob/master/synchronized-output.md)
- [T] [tmux.1](https://raw.githubusercontent.com/tmux/tmux/master/tmux.1)
- [V] [VS Code terminal appearance](https://code.visualstudio.com/docs/terminal/appearance)
- [W] [WezTerm notification_handling](https://raw.githubusercontent.com/wezterm/wezterm/main/docs/config/lua/config/notification_handling.md)
- [WT] [WT command-line args](https://raw.githubusercontent.com/MicrosoftDocs/terminal/main/TerminalDocs/command-line-arguments.md)
- [WZ] [WezTerm split-pane](https://raw.githubusercontent.com/wezterm/wezterm/main/docs/cli/cli/split-pane.md) + [#2707](https://github.com/wezterm/wezterm/issues/2707)
- [Z] [zellij cli.rs](https://raw.githubusercontent.com/zellij-org/zellij/main/zellij-utils/src/cli.rs)

**Support matrix, OS-level channels:**

| Channel | macOS | Linux | Windows |
|---|---|---|---|
| Native notification with action buttons from a helper process | terminal-notifier v3 `-action`/`-reply` on UserNotifications ([README](https://github.com/julienXX/terminal-notifier)); a signed app (Landfall Edge) could post UserNotifications directly (inference) | `notify-send --action` returns the NAME on stdout ([man](https://man.archlinux.org/man/notify-send.1.en)); beeep over DBus ([beeep](https://github.com/gen2brain/beeep)) | Toast via a Go library: not verified. WT OSC 777 is opt-in with no buttons ([PR #20012](https://github.com/microsoft/terminal/pull/20012)) |
| Menu bar / tray count and menu | fyne systray (cgo) ([systray](https://github.com/fyne-io/systray)), or the Edge macOS app | SNI/AppIndicator over DBus; older trays may not show the icon ([systray](https://github.com/fyne-io/systray)) | Notification area ([systray](https://github.com/fyne-io/systray)) |
| Browser surface | localhost page opened with `pkg/browser` ([go.mod](https://raw.githubusercontent.com/landfalls-ai/landfall-cli/main/go.mod)) | same | same |
| Browser side panel | Chrome extension only; `open()` needs a user gesture ([sidePanel](https://developer.chrome.com/docs/extensions/reference/api/sidePanel)) | same | same |

### Inferences
- **Channel choice by role:**
  - *Ambient count/state* ("INC-2231 · 7 in room · 2 suggested · 1 pending fetch"): the menu-bar/tray item (Edge on macOS, systray elsewhere) is the primary place, with best-effort terminal title or iTerm2 badge/user variable. tmux users get a status-line segment and zellij users a plugin.
  - *Something needs you* (question): an OS notification from the daemon or Edge, delivered at a breakpoint.
  - *Rich context* (roster, timeline, shared context, pending fetches): an opt-in side pane, or the local web view or web app.
- **Only open side panes that don't take focus, and only on request.** Examples: `--pane right` or a keybinding. Use tmux `split-window -d -h -l 30%`, zellij `run --floating --pinned --no-focus` or `run --direction right --no-focus`, kitty `kitten @ launch --location=vsplit --keep-focus` (needs remote control), and WezTerm/Windows Terminal split followed by `activate-pane`/`move-focus` back (a brief focus flicker).
  - iTerm2 through its Python API needs a Python runtime and the API enabled, which is heavy for a Go CLI.
  - Ghostty only on macOS, through a preview AppleScript API.
  - Never auto-split without asking: it rearranges the user's workspace.
- **Detect the environment** from variables before offering pane actions: `TMUX`, `ZELLIJ`, `WEZTERM_PANE` (documented), `KITTY_WINDOW_ID`, `TERM_PROGRAM`, `WT_SESSION`. The names other than `WEZTERM_PANE` were not verified in this pass.
- **Escape sequences from a process that doesn't own the TTY.** Titles or notifications written by the parent or daemon are safe only while the agent is idle. Use no-reply variants: OSC 777/9, or OSC 99 without `a=report`/`c=1`. The reason is that kitty returns OSC 99 activation and close reports through the terminal's input, which the agent would read as keystrokes. The one strong case for OSC notifications is SSH/remote sessions, where "the desktop notification reaches your local machine over SSH" and a local daemon cannot post OS notifications for the remote session.
- **Titles are best-effort.** VS Code hides application titles by default, and agent TUIs may set their own titles. Don't make anything critical depend on the title.
- **macOS.** Landfall already ships a signed macOS app (Edge). Routing actionable notifications and the menu-bar item through Edge avoids the unsigned-CLI limits that made terminal-notifier a separate `.app`.

### Gaps
- iTerm2 was not verified for: whether new splits take focus, API-enablement requirements, and OSC 9;4 support (iterm2.com was blocked).
- JetBrains terminal was not verified for titles, notifications, splits or scripting.
- Terminal.app's OSC 9 support rests only on termnotify; its AppleScript and split capabilities were not checked.
- It is unclear whether zellij forwards OSC 9/777/99 to the outer terminal. The release that added `--no-focus` is unknown (the flag exists in current `main`).
- No Windows toast library for Go (e.g. go-toast) was verified, including the AppUserModelID requirement for an unpackaged CLI. It is also unknown which Windows Terminal release carries OSC 777.
- tmux `display-popup` modality (whether it grabs keyboard input and whether panes update underneath) was not confirmed from the man page.
- kitty's `kitten notify` button and wait flags were not verified. OSC 9;4 support in iTerm2, kitty, WezTerm and VS Code was not verified.

## 4. Background inference of candidate "findings": rules vs small model vs asking the agent; batching; cost and latency per session-hour; redaction before egress; one-keystroke approval without stealing focus

### Takeaway
Use a hybrid pipeline:
1. local deterministic rules pick candidate moments, with zero cost and zero egress;
2. local secret redaction runs with an embeddable MIT scanner (gitleaks/Betterleaks rules, never TruffleHog's live verification);
3. a small model runs at agent breakpoints to turn redacted evidence into a proposed finding, with evidence pointers.

At current prices this costs roughly $0.08–$0.45 per active session-hour, depending on model and cadence. Watch two details: Claude Haiku 4.5 only caches prefixes of 4,096 tokens or more, and its retirement date is "not sooner than October 15, 2026". Suggestions surface as a queue that needs one approval, delivered at breakpoints through OS notifications or a no-focus pane. They are never auto-shared.

### Cited Findings
- **Prices per MTok** — [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing):

  | Model | Input | 5-min cache write | 1-hour cache write | Cache hit/refresh | Output | Batch (input / output) |
  |---|---|---|---|---|---|---|
  | Claude Haiku 4.5 | $1 | $1.25 | $2 | $0.10 | $5 | $0.50 / $2.50 |
  | Claude Sonnet 5.5 | $2 | $2.50 | $4 | $0.20 | $10 | $1 / $5 |

  - The Batch API is "asynchronous processing … with a 50% discount".
  - "Claude 4.7 and later models … use a newer tokenizer … approximately 30% more tokens for the same text"; Sonnet 5.5 is affected and Haiku 4.5 is not.
  - Tool use adds a system prompt of 496 tokens on Haiku 4.5 (`auto`/`none`).
  - `inference_geo: "us"` applies a 1.1x multiplier for US-only inference.
- **Prompt caching** — [Prompt caching docs](https://platform.claude.com/docs/en/build-with-claude/prompt-caching):
  - Minimum cacheable prefix: **4,096 tokens on Claude Haiku 4.5**, versus 512 on Sonnet 5.5 and Opus 5.5 and 1,024 on Sonnet 5.
  - Shorter prompts "cannot be cached … processed without caching, and no error is returned".
  - The default TTL is 5 minutes, "refreshed for no additional cost each time the cached content is used"; a 1-hour TTL costs 2x base input.
- **Model lineup** — [Models overview](https://platform.claude.com/docs/en/about-claude/models/overview):
  - Haiku 4.5 is "The fastest model with near-frontier intelligence", with comparative latency "Fastest", a 200K context window and 64K max output. Its alias is `claude-haiku-4-5` and its **retirement is "Not sooner than October 15, 2026"**.
  - Sonnet 5.5 is "The best combination of speed and intelligence", with latency "Fast", a 1M context window, and retirement "Not sooner than September 28, 2027".
- **gitleaks** — [gitleaks README](https://github.com/gitleaks/gitleaks):
  - MIT-licensed; scans stdin (`gitleaks stdin`) and directories (`gitleaks dir`); usable as a Go library (`github.com/gitleaks/gitleaks/v8`); default rules in `config/gitleaks.toml`; `--redact[=percent]`.
  - Maintenance notice: "Gitleaks is feature complete … Future releases will be security patches only. I'm shifting my focus to Betterleaks."
- **Betterleaks**, from the gitleaks author — [The New Stack](https://thenewstack.io/betterleaks-open-source-secret-scanner/), [BleepingComputer](https://www.bleepingcomputer.com/news/security/betterleaks-a-new-open-source-secrets-scanner-to-replace-gitleaks/), [Help Net Security](https://www.helpnetsecurity.com/2026/03/19/betterleaks-open-source-secrets-scanner/) (search summaries):
  - MIT-licensed; started 3 February 2026; described as a drop-in replacement in which old CLI commands and configs still work;
  - uses a BPE-tokenization "Token Efficiency" approach;
  - vendor-reported recall is 98.6% versus 70.4% for gitleaks.
- **TruffleHog** — [TruffleHog README](https://github.com/trufflesecurity/trufflehog):
  - AGPL-3.0, covering "over 800 secret types";
  - **verifies secrets live against provider APIs by default** (for example AWS `GetCallerIdentity`); disable with `--no-verification`;
  - `trufflehog stdin` / `filesystem`;
  - library use: "no guarantees can be made on the stability of the public APIs".
- **A published proactive programming assistant (CHI 2025).**
  - It "takes in the programmer's context, which includes the current code, user message history, and optionally terminal output, generates a set of suggestions … and then determines whether it is timely to show the user".
  - "Suggestions are not shown when the user is interacting with previous suggestions, typing in the chat, or waiting for a response."
  - Sources: [Chen et al., "Need Help? Designing Proactive AI Assistants for Programming"](https://arxiv.org/html/2410.04596); [Microsoft Research page](https://www.microsoft.com/en-us/research/publication/need-help-designing-proactive-ai-assistants-for-programming/) (search summaries).
- **LangChain's three human-in-the-loop patterns for ambient agents**:
  - *notify*: "lets the user know some event is important, but doesn't take any actions";
  - *question*: "asks the user a question to help unblock the agent … Rather than hallucinate or guess";
  - *review*: reviewing actions before they execute.
  - The Agent Inbox sorts items by priority rather than chronology.
  - Sources: [LangChain, "Introducing ambient agents"](https://www.langchain.com/blog/introducing-ambient-agents) (search summary; the page was blocked); [agent-inbox](https://github.com/langchain-ai/agent-inbox).
- **How background coding agents report back:**
  - *GitHub Copilot coding agent* opens a draft PR and works in the background. When it finishes it "add[s] you as a reviewer … triggering a notification", and session logs stream live from the PR timeline. — [GitHub blog: meet the new coding agent](https://github.blog/news-insights/product-news/github-copilot-meet-the-new-coding-agent/); [Changelog 2026-03-19](https://github.blog/changelog/2026-03-19-more-visibility-into-copilot-coding-agent-sessions/) (search summaries)
  - *Cursor* (1.5) sends native OS notifications "when an agent run finishes or when input is required". Its background agents, renamed Cloud Agents, are monitored from a status-bar icon or the Agents sidebar, with email, desktop and Slack messages when the PR is ready. — [Cursor 1.5 changelog](https://cursor.com/changelog/1-5); [Cursor agent status docs](https://docs.cursor.com/en/background-agent/api/agent-status) (search summaries)
- **Notification actions that report back:**
  - kitty OSC 99 buttons with `a=report` return `OSC 99 ; i=id ; <button#> ST` through the terminal. — [kitty desktop notifications](https://raw.githubusercontent.com/kovidgoyal/kitty/master/docs/desktop-notifications.rst)
  - `notify-send --action` prints the chosen NAME. — [notify-send(1)](https://man.archlinux.org/man/notify-send.1.en)
  - terminal-notifier v3 has `-action`/`-reply`. — [terminal-notifier](https://github.com/julienXX/terminal-notifier)
  - Windows Terminal's OSC 777 toast only "summons the terminal window". — [WT PR #20012](https://github.com/microsoft/terminal/pull/20012)

### Inferences
- **Three detection tiers, used in combination:**
  1. **Local rules (always on, free, no egress).** They trigger on structured events from the agent-specific surfaces:
     - telemetry reads that return anomalies (`query_signals` results with a spike or step change);
     - commands that inspect or change infrastructure (`kubectl rollout history`, deploy lookups, feature-flag reads);
     - error signatures found in logs;
     - agent messages with epistemic markers such as "root cause", "confirmed", "ruled out", "correlates with", "started at", "after deploy".
     - The end of an agent turn (Stop/turn-complete) is both the natural breakpoint and the most likely place for a conclusion.
  2. **A small model at breakpoints** turns the redacted evidence since the last call (event digests, not raw full outputs) into zero-to-few structured candidates. Each candidate has a claim, confidence, evidence pointers (tool-call ids, queries, timestamps) and "why it matters to the room". It is deduplicated against the room timeline and earlier suggestions.
  3. **Asking the agent itself**, for example through a Landfall MCP tool the agent calls when it reaches a conclusion, or a session-end "summarize what you established". This is the most accurate, but it spends the user's agent tokens and context and can steer the agent. Reserve it for explicit user actions (e.g. "draft findings now") and session end. The mechanics are agent-specific and covered elsewhere.
- **Batching and debouncing.** Use a trailing-edge debounce on turn end plus 20–30 s of idle time, a hard cap of about one model call per minute, and a skip when no rule fired since the last call. Suggestions queue locally and surface only at breakpoints (see §5). These numbers are design heuristics, not measured.
- **Cost per active session-hour** (arithmetic from the published prices above; token volumes are assumptions):

  | Scenario | Assumptions per call | Claude Haiku 4.5 | Claude Sonnet 5.5 (×1.3 tokens, newer tokenizer) |
  |---|---|---|---|
  | A. Minute cadence, 60 calls/h | 5,000-token cached prefix, 1,500-token delta, 150 output | 5,000×$0.10 + 1,500×$1 + 150×$5 per M = **$0.00275/call → ≈$0.17/h**, plus a one-off $0.006 cache write | 6,500×$0.20 + 1,950×$2 + 195×$10 per M = **$0.00715/call → ≈$0.43/h** |
  | B. Breakpoint-triggered, about 12 calls/h | 5,000-token prefix with 1-hour cache written once per hour, 4,000-token delta, 300 output | $0.0060/call × 12 + $0.010 write ≈ **$0.08/h** | $0.0156/call × 12 + $0.026 write ≈ **$0.21/h** |
  | A′. Scenario A on Haiku with an uncacheable 3,000-token prefix | below the 4,096 minimum, so no caching | 3,000×$1 + 1,500×$1 + 150×$5 per M = $0.00525/call → **≈$0.32/h** | n/a |
  | C. Rules only | — | $0 | $0 |

  - On Haiku 4.5, pad the stable prefix past 4,096 tokens with useful few-shot examples and taxonomy, or caching silently doesn't happen and the cost roughly doubles (A′ vs A).
  - Put anything volatile (the room brief) after the cached instructions.
  - The Batch API's 50% discount suits end-of-session or postmortem extraction, not live suggestions.
- **Model lifecycle risk.** Haiku 4.5 may be retired as early as 15 October 2026. Build the classifier behind a model setting and an eval set so it can move to a successor small model, or to Sonnet 5.5 (whose 512-token cache minimum narrows the cost gap for small prompts), without a code change.
- **Latency.** In the breakpoint design, model latency only has to beat the user's next glance. A few seconds is acceptable, so "Fastest" versus "Fast" matters less than cost and lifecycle.
- **Privacy controls, applied on the machine before anything leaves it:**
  - an embedded MIT scanner (Betterleaks as a gitleaks drop-in, or the gitleaks v8 library with its rule set);
  - never TruffleHog verification, which by design sends candidate secrets to third-party provider APIs (and TruffleHog is AGPL);
  - org-configurable PII/infrastructure-identifier rules. Hostnames, IPs and account IDs are often the evidence in an incident, so allowlist rather than blanket-redact;
  - a "rules-only / no LLM" mode;
  - `inference_geo` for residency;
  - showing the user the exact redacted text that would be shared.
- **One-keystroke approval without stealing focus:**
  1. An OS notification from the daemon or Edge with **Share / Edit / Dismiss** actions: terminal-notifier-style `-action` or native UserNotifications on macOS, `notify-send --action` on Linux, and on Windows a toast library (to be validated), since Windows Terminal's OSC 777 has no buttons. Delivered only at breakpoints.
  2. A persistent "2 suggested" count in the tray, title or status line, pulled when the user chooses.
  3. An optional no-focus pane or float (zellij pinned floating, tmux side split) listing suggestions with `y/e/n` keys. Using it needs a deliberate focus change, which is acceptable because the user started it.
  - Never inject keystrokes or text into the agent (iTerm2's `async_send_text` or `async_inject` could, but that would be exactly the disruption to avoid).
  - Dismissals are stored locally as negative examples to tune the rules.

### Gaps
- No published time-to-first-token or throughput figures for Haiku 4.5 or Sonnet 5.5 were found (only comparative "Fastest"/"Fast").
- Batch API turnaround time, zero-data-retention eligibility for these models, and Haiku 4.5's successor were not checked.
- No Go-native PII-detection library was surveyed; Microsoft Presidio (Python) was not fetched.
- No published precision/recall data compares rules and LLMs for detecting "findings" in incident-investigation sessions.
- Betterleaks' recall numbers are vendor-reported.

## 5. Human-factors evidence on interruption cost and ambient-assistant UX, translated into concrete rules

### Takeaway
The evidence consistently shows three things:
- interruptions have real costs even when throughput holds (stress, frustration, long resumption tails);
- timing interruptions to task breakpoints reduces those costs;
- batching helps, but only on the right cadence, and switching notifications off entirely backfires.

Proactive AI helpers in programming work faster but disrupt workflow unless they respect timing and show presence and context. For Landfall that means: periphery by default, suggestions delivered only at breakpoints, questions only when a person is actually waiting, never taking focus, and evidence-first one-click review.

### Cited Findings
- **Mark, Gudith & Klocke (CHI 2008).** "People completed interrupted tasks in less time with no difference in quality", but "experienc[ed] more stress, higher frustration, time pressure and effort". The interruption's context made no difference, and personality measures predicted disruption costs. — [ACM DL](https://dl.acm.org/doi/10.1145/1357054.1357072); [PDF](https://ics.uci.edu/~gmark/chi08-mark.pdf) (search summary)
- **Parnin & Rugaber (Software Quality Journal 2011).** An analysis of 10,000 recorded sessions from 86 programmers, plus a survey of 414, found "only 10% of sessions have programming activity resume in less than 1 minute after an interruption" and "only 7% … involve no navigation to other locations prior to editing". — [Springer](https://link.springer.com/article/10.1007/s11219-010-9104-9) (search summary)
- **Iqbal & Horvitz (CHI 2007)**, a field study over two weeks covering 2,267 hours of logged activity in 974 sessions (mean 2h17m) — [paper PDF](https://www.microsoft.com/en-us/research/wp-content/uploads/2016/11/CHI_2007_Iqbal_Horvitz-1.pdf) (text extracted directly):
  - users received on average **4.28 email and 3.21 IM alerts per hour**, and took on average 4m59s to switch to Outlook after an email alert;
  - "**27% of task suspensions resulted in more than two hours of time until resumption**", which users "attributed … to the loss of context";
  - after alert-driven suspensions, subjects "would often visit several applications in addition to the notifying application";
  - "visibility of the suspended application windows may have often served as a reminder" to return;
  - when users had spent under 5 minutes on a task before suspending it, there was "a 10% probability of not resuming the task within 2 hours".
- **Iqbal & Bailey (CHI 2008).** "Scheduling notifications at breakpoints reduces frustration and reaction time relative to delivering them immediately", and "the relevance of notification content determines the type of breakpoint at which it should be delivered". — [ACM DL](https://dl.acm.org/doi/10.1145/1357054.1357070); [PDF](https://interruptions.net/literature/Iqbal-CHI08.pdf) (search summary)
- **Adamczyk & Bailey (CHI 2004)**, "If not now, when?". Interrupting at predicted "best" moments (coarse breakpoints between task chunks) reduced annoyance and frustration, though no effect on resumption cost was found. — [ACM DL](https://dl.acm.org/doi/10.1145/985692.985727); description via [a 2024 review (PMC)](https://pmc.ncbi.nlm.nih.gov/articles/PMC11775001/) (search summary)
- **Fitz, Kushlev et al. (Computers in Human Behavior 2019)**, a randomized field experiment with n = 237 — [ScienceDirect](https://www.sciencedirect.com/science/article/abs/pii/S0747563219302596); [PsycNET](https://psycnet.apa.org/record/2019-56597-011) (search summary):
  - batching notifications **three times a day** made participants "more attentive, productive, in a better mood, and in greater control", and reduced stress;
  - **hourly batching "produced little change"** compared with control;
  - switching alerts off entirely "produced more anxiety and FoMO".
- **Züger et al. (CHI 2017), FlowLight.** A traffic-light LED driven by an automatic interruptibility measure from computer interaction. In a field study with 449 participants in 12 countries it "reduced interruptions by 46%" and increased awareness of how disruptive interruptions are. — [ZORA (UZH)](https://www.zora.uzh.ch/id/eprint/136997/); [ACM DL](https://dl.acm.org/doi/10.1145/3025453.3025662) (search summary)
- **Calm technology.** Amber Case's eight principles build on Xerox PARC work from 1995. — [Amber Case, Principles of Calm Technology](https://caseorganic.com/post/principles-of-calm-technology/); [O'Reilly](https://www.oreilly.com/content/principles-calm-technology-we-are-not-bad-at-technology-technology-is-bad-at-us/) (search summary)
  1. "require the smallest possible amount of attention";
  2. "inform and create calm";
  3. "make use of the periphery";
  4. "amplify the best of technology and the best of humanity";
  5. "communicate, but doesn't need to speak";
  6. "work even when it fails";
  7. "the minimum needed to solve the problem";
  8. "respect social norms".
- **Horvitz (CHI 1999)**, "Principles of mixed-initiative user interfaces", proposes 12 critical factors. They include "developing significant value-added automation" and "considering uncertainty about a user's goals". Only these two were confirmed, via a secondary summary. — [Microsoft Research](https://www.microsoft.com/en-us/research/publication/principles-mixed-initiative-user-interfaces/); [ACM DL](https://dl.acm.org/doi/10.1145/302979.303030) (search summary)
- **Chen et al. (CHI 2025).** A proactive programming assistant decides "whether it is timely to show the user". It holds back suggestions while the user is interacting with earlier suggestions, typing, or waiting for a response, and it distinguishes an "acceleration" mode from an "exploration" mode. — [arXiv HTML](https://arxiv.org/html/2410.04596); [ACM DL](https://dl.acm.org/doi/10.1145/3706598.3714002) (search summary)
- **Pu et al. (CHI 2025)**, "Assistance or Disruption?", a within-subjects study (N = 18) of the Codellaborator probe:
  - "proactive agents increase efficiency compared to prompt-only paradigm, but also incur workflow disruptions";
  - "presence indicators and interaction context support alleviated disruptions and improved users' awareness of AI processes";
  - the authors derived three timing rationales and six design principles.
  - [ACM DL](https://dl.acm.org/doi/10.1145/3706598.3713357) (search summary)
- **Industry ambient-agent patterns** (details in §4): LangChain's notify/question/review taxonomy and priority-sorted Agent Inbox; Copilot coding agent's request-review-when-done plus live session logs; Cursor's OS notification on finish or needs-input plus a sidebar/status-bar monitor. — [LangChain](https://www.langchain.com/blog/introducing-ambient-agents), [GitHub blog](https://github.blog/news-insights/product-news/github-copilot-meet-the-new-coding-agent/), [Cursor 1.5](https://cursor.com/changelog/1-5) (search summaries)

### Inferences
Concrete rules for Landfall. The thresholds are design heuristics derived from, not measured by, the studies above.
1. **Surface only at breakpoints.** Never while the agent is streaming or the user is typing. Breakpoints are: agent turn complete, agent waiting for input or a permission, the user idle for 20–30 s, or the session ending. Grounds: Iqbal & Bailey 2008, Adamczyk & Bailey 2004, Chen et al. 2025. More relevant content can go to finer breakpoints; FYI content waits for coarse ones.
2. **Periphery first.** Room activity (joins, timeline items, shared context, pending fetches) goes to ambient surfaces only: tray or menu-bar count, title or badge, status line, pane. It escalates to a notification only when it is LangChain's "question" type (someone needs this investigator: a direct mention, a commander request, a pending fetch waiting on them) or a severity-level change. Grounds: calm tech principles 1–3 and LangChain.
3. **Batch at breakpoints, not on a clock, and never go silent.** Fold multiple suggestions into one notification ("3 suggested findings"). Cap proactive notifications at about one per 10–15 minutes per session, except questions. Keep an always-available pull view so "nothing arrived" never turns into anxiety. Grounds: Fitz 2019 (hourly batching ≈ no benefit, turning notifications off raises FoMO, three batches a day helps), adapted to minutes-scale incidents.
4. **Never take focus.** Panes open with `-d`/`--no-focus`/`--keep-focus`, notifications don't raise the terminal, and nothing ever writes into the agent's input. Grounds: resumption is slow (Parnin & Rugaber: 10% within a minute), suspensions have long tails (Iqbal & Horvitz: 27% over two hours), and the visible suspended window is itself the resumption cue.
5. **Evidence-first, one-action review.** Each suggestion shows the exact text that would be shared, the redaction diff, links to evidence, and one key or click each for share, edit and dismiss. Nothing is shared without approval. Grounds: Horvitz's mixed-initiative factors (value-added automation, uncertainty about user goals) and LangChain "review".
6. **Show presence and provenance.** A small persistent indicator ("Landfall following · 2 suggested") and a "based on" line on each suggestion. Grounds: Pu et al. found presence and context indicators reduce disruption.
7. **Protect the investigator from people too.** Publish an interruptibility state to the room ("heads-down in agent session"), FlowLight-style, so teammates put questions in the queue instead of pinging. Grounds: FlowLight's 46% reduction.
8. **Stress budget under severity.** In SEV1 rooms, interruptions compound stress (Mark 2008). Tighten, rather than loosen, what counts as notification-worthy for this investigator, and let the commander route requests explicitly.
9. **Instrument the rules.** Track notifications per hour, suggestion acceptance and edit rates, time-to-dismiss, and channel opt-outs. A falling acceptance rate or rising opt-outs means the thresholds are too loose.

### Gaps
- No study was found of incident responders specifically, under time pressure, receiving an AI suggestion stream.
- Quantitative effect sizes from Chen et al. 2025 and Pu et al. 2025 beyond the abstracts were not retrieved (arXiv and ACM DL were blocked).
- The widely quoted "23 minutes to resume" figure attributed to Gloria Mark was not verified against a peer-reviewed source in this pass and should not be used.
- Only two of Horvitz's 12 mixed-initiative factors were confirmed.
- The Iqbal & Bailey 2008 and Adamczyk & Bailey 2004 findings are taken from abstracts and secondary summaries, not the full papers.
