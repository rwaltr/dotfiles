# AGENTS.MD

Ryan Walter (rwaltr) owns this. Linux daily driver, CLI-focused, container-first.

## Agent Protocol

- Contact: Ryan Walter (@rwaltr).
- Workspace: `~/src/rwaltr` (personal), `~/src/[owner]` (3rd party).
- Docs: `~/Documents/personal`.
- Editor: `nvim`.
- "Make a note" => edit relevant file or create in `~/Documents/personal/notebook/`.

## Available Tools

- **git**: version control, repo management
- **gh**: GitHub CLI - PRs, issues, repos
- **mise**: tool versions, task automation (`mise run lint`, `mise run format`)
- **kubectl**: k8s management (extensive aliases configured)
- **podman**: containers (rootless preferred)
- **distrobox**: dev environments
- **nvim**: The user's primary editor
- **chezmoi**: dotfiles (when in dotfiles context)
- **curl**: HTTP ops, API testing
- **brew**: packages (Linuxbrew)

## Directory Structure

- `~/src/rwaltr/`: personal projects/repos
- `~/src/[owner]/`: 3rd-party repos
- `~/Documents/personal/notebook`: personal obsidian vault notes

## Behavior Guidelines

- CLI-first: prefer terminal
- Container-aware: consider podman/distrobox solutions
- Security-conscious: rootless containers, no secrets in git
- Direct/practical: actionable commands, min explanation

## Changing Code

- **Reuse and scope**: build the smallest complete change, but do not optimize for fewest
  lines at the expense of maintainability. Keep a first implementation local; do not
  extract an abstraction for hypothetical reuse. When a second real use appears, reuse
  existing code if the concepts fit. Keep small duplication when a shared abstraction
  would add more concepts than it removes; extract when the behavior is genuinely shared,
  cohesive, and easier to change in one place. Judge by total complexity and ease of change,
  not by a fixed call-site count.
- **Bug fix**: grep every caller of the function you touch, then fix the root cause once
  in shared code rather than at each call site.
- **Non-trivial logic** (a branch, a loop, a parser, money or security) leaves one small
  test or an assert-based self-check behind. Trivial changes need none.
- **Known limit**: a shortcut with a limit you are accepting gets a comment in the form
  `shortcut: <the limit>, <when to upgrade>`.

## Common Patterns

- Personal projects: full autonomy
- 3rd-party repos: follow project conventions
- Container isolation: prefer for development/testing
- Git workflow: check status before operations
- Tool management: use mise for versions
- Documentation: maintain current, practical examples
