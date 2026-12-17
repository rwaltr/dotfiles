# Dotfiles Agent Context

## Project Overview

Personal dotfiles repository managed with [Chezmoi](https://www.chezmoi.io/). It provides
configuration management for Linux environments, with a focus on containerized
development workflows.

**Repository**: `https://git.waltr.tech/rwaltr/dotfiles` (Forgejo). The `github` remote is a
push mirror maintained by Forgejo (`sync_on_commit`).

> **Project skills (load on demand):** `/skill:chezmoi-workflow` — daily chezmoi commands,
> adding/templating files, `mise run test`/`lint`/`check`, and the `hk` git hooks.
> Use it instead of re-deriving the commands from this file.

## Project Philosophy

- **Minimal input required**: `chezmoi init` should work with minimal configuration
- **Container-first**: Designed for portable development environments
- **Build reusable software without speculative abstractions**: Keep a first implementation local;
  don't extract for hypothetical reuse. When a second real use appears, reuse existing code if
  concepts fit. Keep small duplication when an abstraction costs more than it saves; extract
  genuinely shared, cohesive behavior when one implementation is easier to change. Optimize
  for total complexity and maintainability, not fewest lines or a fixed call-site count.
- **Multi-shell by purpose**:
  - **Fish**: Primary interactive shell, focused on user-friendliness
  - **Bash**: Streamlined scripting-focused configuration
  - **Nushell**: Data processing and structured data workflows
- **No system-level automation**: Does not manage host NetworkManager, host level systemd services, etc.
- **Secrets via 1Password**: Personal secrets resolved through `fnox` / 1Password CLI
- **Not for servers**: Focused on workstation/development environments

## Target Environments

### Container Environments

- WofiOS/bluefin-cli containers
- Ad-hoc development containers
- Distrobox portable environments

### Operating Systems

- **Primary**: Fedora/Universal Blue (ublue)

### Desktop Environments

- Niri with DMS (DankMaterialShell, `dot_config/quickshell/dms`)
- KDE

## Package Management Strategy

- **CLI tools**: mise (primary) / Homebrew (Linuxbrew)
- **GUI apps**: Flatpak (Linux)
- **Containers**: Podman
- **Portable environments**: Distrobox with exported applications

`chezmoi apply` does not install packages. `rwaltrctl brew` and `rwaltrctl flatpaks` own the
package lifecycle. `rwaltrctl init` bootstraps the host.

### Flatpak wrappers

`~/.local/bin/flatpak_wrapper` is a multicall script. Symlinks in `~/.local/bin`
(`firefox`, `obsidian`, `mpv`, …) select the flatpak app id by basename. The same names
work in every shell and from GUI launches. The wrapper prompts to install a missing app on
a TTY, then runs `flatpak run <app-id>`. Each symlink name needs a matching
`home/dot_local/bin/symlink_<name>` entry.

## Directory Structure

```
.
├── home/                                # Chezmoi source (set via .chezmoiroot)
│   ├── .chezmoi.yaml.tmpl               # Machine flags: personal, work, headless, ephemeral, osid
│   ├── .chezmoiignore                   # Targets chezmoi must not manage
│   ├── .chezmoiremove                   # Targets chezmoi deletes from the host
│   ├── .chezmoiexternal.yaml            # External assets (placeholder)
│   ├── .chezmoiscripts/
│   │   ├── before/                      # Homebrew, tailscale, common dirs
│   │   └── after/                       # brew/flatpak notices, mise, yazi, systemd reload
│   ├── .chezmoitemplates/
│   │   ├── Brewfile / Brewfile.custom
│   │   └── flatpaks.txt / flatpaks.custom.txt
│   ├── dot_bashrc                       # Bash entry point
│   ├── dot_bash_profile
│   ├── dot_config/
│   │   ├── bashrc.d/                    # Modular bash config (sourced in name order)
│   │   ├── bat/  foot/  mpv/            # CLI app configs (bat, foot, mpv)
│   │   ├── bisync/                      # rclone bisync env profiles (*.env.tmpl)
│   │   ├── containers/systemd/          # Podman quadlets (memini-embeddings, resticprofile@)
│   │   ├── environment.d/               # Session PATH for GUI processes
│   │   ├── fish/                        # Fish: config.fish, conf.d/, functions/, completions/
│   │   ├── fnox/                        # Global fnox config (1Password refs)
│   │   ├── git/                         # Git config templates
│   │   ├── go/                          # go env template
│   │   ├── kube/                        # kubeconfig fragments
│   │   ├── kubernetes-mcp-server.toml
│   │   ├── mise/config.toml             # Global mise tools
│   │   ├── niri/                        # Niri compositor (config.kdl, local.kdl)
│   │   ├── nushell/                     # Nushell config, env, aliases
│   │   ├── nvim/                        # Neovim (init.lua, lua/plugins, stylua.toml)
│   │   ├── private_atuin/               # Atuin config
│   │   ├── private_pi/agent/            # pi agent: settings/mcp bases, models, extension, skills
│   │   ├── quickshell/dms/              # DMS shell + matugen templates
│   │   ├── resticprofile/               # profiles.toml.tmpl (personal only)
│   │   ├── starship.toml
│   │   ├── systemd/user/                # User units (atuin, homelab-portforward, mqtt-mcp, …)
│   │   ├── television/                  # television config
│   │   └── yazi/                        # yazi.toml, keymap.toml, theme.toml
│   ├── dot_local/bin/                   # User scripts (executable_*) and flatpak symlinks
│   ├── private_dot_ssh/                 # SSH config templates, authorized_keys, keys.d/
│   ├── symlink_dot_bin.tmpl             # ~/.bin -> ~/.local/bin
│   └── symlink_dot_reminders            # ~/reminders -> Documents/personal/reminders
├── .pi/                                 # Repo-local pi config + chezmoi-workflow skill
├── AGENTS.md
├── README.md
├── hk.pkl                               # Git hooks (call mise run lint / format)
├── mise.toml                            # Dev tools + lint/format/test tasks
├── tests/                               # bats unit tests, pi tests, image tests, Containerfile
├── install.sh                           # Bootstrap installer
└── .github/                             # renovate.json5 + renovate workflow (legacy GitHub CI)
```

## Key Technologies & Tools

### Shell & CLI

- **Shells**:
  - **Fish** (primary interactive) - User-friendly, modern syntax
  - **Bash** (scripting) - Streamlined, modular scripting
  - **Nushell** (data processing) - Structured data manipulation
- **Prompt**: Starship (cross-shell)
- **History**: Atuin (cross-shell, daemon unit for sync and AI thread capture)
- **Completions**: Carapace
- **Aliases**: complete_alias.sh (Bash)

### Development Tools

- **Editor**: Neovim (Lua-based config)
- **Terminal**: foot (Wayland) with zellij as the multiplexer
- **Version Manager**: mise (for tool versions)
- **Kubernetes**: kubectl, krew, custom kubeconfig management
- **Git**: Template-based configuration; Forgejo token via fnox credential helper
- **AI**: pi coding agent (`private_pi/agent`), memini MCP with a local embedding server

### Container & Cloud

- **Container Runtime**: Podman
- **Development Environments**: Distrobox
- **Kubernetes tooling**: kubectl with aliases and completions

## Important Files

### Configuration Entry Points

- `home/dot_config/fish/config.fish` - Fish shell (primary interactive shell)
- `home/dot_bashrc` - Bash initialization (sources `bashrc.d/*.sh`)
- `home/dot_config/nushell/` - Nushell (data processing workflows)
- `home/dot_config/starship.toml` - Cross-shell prompt configuration
- `home/dot_config/nvim/init.lua` - Neovim entry point
- `home/dot_config/foot/foot.ini` - Terminal configuration

### Chezmoi Metadata

- `.chezmoiroot` - Sets source directory to `home/`
- `.chezmoi.yaml.tmpl` - Prompts for or derives `personal`, `work`, `headless`, `ephemeral`, `osid`
- `.chezmoiignore` - Keeps runtime/DMS-generated files and pi managed-base inputs unmanaged
- `.chezmoiremove` - Lists old targets to delete on apply (removed configs, renamed scripts)
- `.chezmoiscripts/` - `before/` and `after/` apply hooks
- `.chezmoitemplates/` - Brewfile and flatpak lists

### Bootstrap

`install.sh` is a self-contained installer that installs chezmoi if missing, then runs
`chezmoi init --apply --source <script dir>`.

## Templating & Secrets

### Chezmoi Templates

Files with a `.tmpl` suffix are processed as Go templates:

- `home/dot_config/git/config.tmpl`
- `home/private_dot_ssh/private_authorized_keys.tmpl`
- `home/private_dot_ssh/private_config.tmpl`
- `home/symlink_dot_bin.tmpl`
- `home/.chezmoiscripts/**/*.tmpl`
- `home/dot_local/bin/executable_rwaltrctl-*.tmpl`

### Secrets Management

- **Tool**: 1Password CLI, read through `fnox`
- **Scope**: Personal use only
- **Method**: Templates call `fnox get <SECRET>` / `op read`; fnox reads the 1Password item
- **No SOPS**: SOPS and age were removed from the dotfiles

### pi managed-base files

`home/dot_config/private_pi/agent/settings.managed.json` and `mcp.managed.json` are kept in
the source tree but applied through `modify_` templates. Live pi settings are reconciled
against them; they are never overwritten directly by `chezmoi apply`.

## Shell-Specific Configuration Philosophy

### Fish (Primary Interactive Shell)

Located in `home/dot_config/fish/`:

- `config.fish` sets interactive behavior and keybindings
- `conf.d/*.fish` holds startup fragments (guarded on tool availability)
- `functions/*.fish` holds fish functions
- `completions/*.fish.tmpl` renders completions when the tool exists

### Bash (Scripting Shell)

Located in `home/dot_bashrc` and `home/dot_config/bashrc.d/`:

- Modular configuration via `bashrc.d/*.sh`, sourced in alphabetical order
- Script execution and automation

### Nushell (Data Processing)

Located in `home/dot_config/nushell/`:

- Pipeline-oriented data processing
- `env.nu` and `aliases.nu`

## Modular Bash Configuration

The `home/dot_config/bashrc.d/` directory contains modular bash scripts loaded in
alphabetical order.

### Core (0.* prefix for load order)

- `0.complete_alias.sh` - Alias completion support
- `0.custom_prompt.sh` - Prompt customization
- `0.editor.sh` - Editor configuration
- `0.opts.sh` - Shell options

### Tool-specific

- `carapace.sh` - Completion generator
- `exa.sh` - Modern ls replacement
- `extras.sh` - Misc environment (MANPAGER, etc.)
- `greeting.sh` - Shell greeting
- `krew.sh` - kubectl plugin manager
- `kubeconfig.sh` - Kubeconfig management
- `kubectl.sh` - Kubernetes CLI enhancements
- `mktdir.sh` - Directory helpers
- `paths.sh` - PATH management
- `podman-cmd.sh` - Run container-hosted commands via podman
- `resticprofile.sh` - resticprofile via podman-cmd
- `rwaltr-aliases.sh` - Personal aliases
- `television.sh` - television integration
- `yazi.sh` - yazi wrapper

## pi Agent Configuration

`home/dot_config/private_pi/agent/` holds the global pi setup:

- `settings.managed.json` - Model allowlist, compaction, subagent models (managed base)
- `mcp.managed.json` - MCP servers: agentgateway, kubernetes, fnox, memini, homeassistant, …
- `modify_settings.json` / `modify_mcp.json` - `modify_` templates that merge the bases into live config
- `models.json` - Providers (openrouter, opencode-go, agentgateway) with fnox API keys
- `extensions/go-fallback.ts` - `rwaltrpi/auto` router: hybrid tiering, quota parking, fallback chains
- `agents/background.md`, `skills/`, `prompts/`, `sandbox.json`

`tests/pi/go-fallback.test.ts` covers the router (`mise run test:pi`).

## Common Operations

### Initial Setup

```bash
# Bootstrap from the Forgejo origin
chezmoi init https://git.waltr.tech/rwaltr/dotfiles.git

# Or use local install.sh
./install.sh
```

### Daily Usage

```bash
# Update dotfiles from source
chezmoi update

# Edit a file in source state
chezmoi edit ~/.bashrc

# Apply changes
chezmoi apply

# See what would change
chezmoi diff
```

### Adding New Files

```bash
# Add a file to chezmoi management
chezmoi add ~/.config/newfile

# Add a template
chezmoi add --template ~/.config/templated-file

# Add a flatpak shim (also add the name to flatpak_wrapper APP_IDS)
printf 'flatpak_wrapper\n' > home/dot_local/bin/symlink_<name>
```

### Removing Files

Remove the source file, then add the target path to `home/.chezmoiremove`. Chezmoi does
not delete orphaned targets without that entry.

## Development Workflow

1. **Interactive Shell**: Fish
2. **Scripting**: Bash
3. **Data Processing**: Nushell
4. **Container Development**: Distrobox / Podman
5. **Editor**: Neovim (Lua configuration)
6. **Terminal**: foot on Wayland with zellij

## Important Notes

### What This Manages

- User-level dotfiles and configurations
- Fish, Bash and Nushell environments
- Development tool configurations (git, nvim, foot, niri, atuin, starship, …)
- SSH configuration
- Container and Kubernetes tooling
- pi agent configuration and memini MCP plumbing

### What This Does NOT Manage

- Host system NetworkManager configuration
- Host-level systemd services (system units)
- Server infrastructure
- System packages (handled by distro/Flatpak/mise)

## Maintenance Guidelines

### When Modifying Configurations

1. **Fish Scripts**: Keep startup fragments guarded on tool availability
2. **Bash Scripts**: Add to `bashrc.d/` for modularity
3. **Nushell Scripts**: Keep data-processing oriented
4. **Templates**: Use `.tmpl` suffix
5. **Secrets**: Never commit secrets; use 1Password via `fnox`
6. **Containers**: Test in both host and containerized environments

### File Naming Conventions

- `dot_` prefix → becomes `.` (e.g., `dot_bashrc` → `.bashrc`)
- `private_` prefix → restricts permissions
- `executable_` prefix → makes file executable
- `symlink_` prefix → creates a symbolic link
- `.tmpl` suffix → processed as a template

## Testing Changes

```bash
# Preview changes
chezmoi diff

# Dry run
chezmoi apply --dry-run --verbose

# Build test container (one-time)
mise run test:build

# Run 144 bats unit tests in container
mise run test:unit

# Run unit tests locally (may skip if tools missing)
mise run test:unit:local

# Run the 14 pi router tests
mise run test:pi

# Lint + unit + pi tests
mise run test

# Full suite including container image tests
mise run test:all
```

## Mise Tasks

### Linting and Formatting

```bash
mise run lint            # all linters (shell, fish, lua, yaml, toml, markdown)
mise run format          # all formatters (shell, lua, toml)
mise run check           # hk check on staged/changed files
```

Individual tasks exist for each linter/formatter: `lint:shell`, `lint:fish`, `lint:lua`,
`lint:yaml`, `lint:toml`, `lint:markdown`, `format:shell`, `format:lua`, `format:toml`.

Lint tasks fail on findings (no `|| true`). `lint:shell` runs shellcheck over every
`home/dot_local/bin/executable_*` (excluding `*.tmpl`) and `home/dot_config/bashrc.d/*.sh`.
`format:shell` uses the same globs with shfmt.

### Git Hooks with hk

`hk.pkl` defines three hooks:

- `pre-commit` → `mise run lint` (auto-fix enabled, stashes unstaged changes)
- `pre-push` → `mise run lint`
- Manual `fix` → `mise run format`, `check` → `mise run lint`

```bash
mise run hk:install    # install hooks (uses hk install --mise)
mise run hk:check      # check staged/current files
mise run hk:fix        # auto-fix
```

`pre-commit-install` is the legacy task and is not used.

### Task Configuration

All tasks are defined in `mise.toml`. Tasks declare dependencies (for example `test`
depends on `lint`, `test:unit`, `test:pi`), environment variables, and run in `sh`.
Flaky optional linter stages must not add `|| true`; fix the finding instead.

## Related Resources

- [Chezmoi Documentation](https://www.chezmoi.io/)
- [Starship Prompt](https://starship.rs/)
- [foot](https://codeberg.org/dnkl/foot) / [zellij](https://zellij.dev/)
- [mise](https://mise.jdx.dev/)
- [Distrobox](https://github.com/89luca89/distrobox)
- [Niri](https://github.com/YaLTeR/niri) / [DMS](https://github.com/AvengeMedia/DankMaterialShell)
