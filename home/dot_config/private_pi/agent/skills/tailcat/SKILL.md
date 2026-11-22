---
name: tailcat
description: Connect two machines over an encrypted peer-to-peer tunnel with tailcat (WireGuard + NAT traversal, no Tailscale account, no control plane, no root). Use to expose or reach a port across NAT, tunnel SSH to a host with no open inbound ports, copy files between machines, run a SOCKS5 proxy or exit node, or measure throughput/latency between two hosts.
---

# tailcat

`netcat` over Tailscale's data plane: userspace WireGuard, DERP bootstrap, then UDP hole-punching to a direct P2P path. No Tailscale account, no login, no tailnet, no IP addresses, no root, no route/DNS changes. Installed: `tailcat 0.7.0` (`brew install tailcat` to update).

The core object is the **tailcat address** — a string like `tcomFwWCCcjS5nKNq...` that encodes the server's WireGuard public key, a path-discovery key, an optional pre-shared key, and DERP bootstrap info. **The address is the credential.** Knowing it is what lets a client connect.

## The pattern

Every use is the same three moves:

1. **Server side** runs a listener and prints its tailcat address.
2. **Share the address out of band** (paste, chat, env var, DNS TXT, `TAILCAT_ADDR_FILE`).
3. **Client side** takes that address as its first argument.

Traffic is end-to-end WireGuard-encrypted. Initial connection bootstraps via a DERP relay, then upgrades to a direct UDP path when NAT traversal succeeds (usually).

## Task → command

| Task | Server | Client |
|------|--------|--------|
| Pipe stdin→stdout | `tailcat` | `echo hi \| tailcat <addr>` |
| Expose local ports | `tailcat serve 8080,8443` | `tailcat <addr> 8080` |
| Expose a remote LAN host | `tailcat serve 5555:10.2.200.213:5555` | `tailcat forward <addr> 5555` |
| Local ports as real TCP ports | `tailcat serve 8080,3306` | `tailcat forward <addr> 18080:8080 3306` |
| Browse a web server | `tailcat serve 80` | `tailcat browse <addr>` |
| SSH, key-auth | `tailcat serve --ssh-authorized-keys=alice@github ssh` | `tailcat ssh <addr>` |
| SSH, no auth | `tailcat serve no-auth-ssh` | `tailcat ssh <addr>` |
| Run a cmd per connection | `tailcat serve exec -- /usr/bin/fortune` | `tailcat <addr> 80` |
| Receive files (drop box) | `tailcat recv ~/inbox` | `tailcat cp report.pdf <addr>:` |
| Offer files | `tailcat serve files` / `--files=/pub:rw` | `tailcat ls -l <addr>` · `tailcat cp <addr>:f .` |
| SOCKS5 proxy | — | `tailcat socks <addr> curl http://server.tailcat:8081/` |
| Exit node (reach server's network) | `tailcat serve exit-node` | `tailcat socks <addr> curl https://example.com/` |
| Throughput/latency test | `tailcat serve perf` | `tailcat perf <addr>` |
| Connectivity check | — | `tailcat ping --until-direct <addr>` |
| Inspect an address | — | `tailcat parse <addr>` · `tailcat resolve <addr>` |

Global flags (`--key`, `--verbose`, `--json`, `--derpmap-url`) go **before** the subcommand: `tailcat --verbose serve 8080`.

## Recipes

### Expose a port and reach it

```sh
# server (prints: 🐈 Server listening with new address: tcXXXX)
tailcat serve 8080

# client — raw stdio to that port
tailcat <tc-addr> 8080
# or as a normal local port for browsers/DB clients that can't do SOCKS
tailcat forward <tc-addr> 18080:8080
```

`forward` binds `127.0.0.1` by default; add `--bind=0.0.0.0` only when other machines should reach the local listener. Local port `0` = OS-assigned free port.

### SSH with no open inbound ports

```sh
# server — only the listed keys may connect; every source must load or startup fails
tailcat serve --ssh-authorized-keys=~/.ssh/authorized_keys ssh
tailcat serve --ssh-authorized-keys=bradfitz@github,./contractor.pub ssh

# client
tailcat ssh <tc-addr> uptime
tailcat ssh -p 2222 <tc-addr>          # non-default server port
tailcat ssh -p 10.0.0.1:22 <tc-addr>   # ip:port via the server's exit node
```

`exec`/command form makes it `ForceCommand`-like (no shell, no SFTP, no client-chosen command):

```sh
tailcat serve --ssh-authorized-keys=alice@github ssh -- ./deploy.sh
```

### Move files

```sh
tailcat recv ~/inbox                       # write-only drop box, server-chosen names
tailcat cp report.pdf <tc-addr>:           # client sends (system scp, real progress)
tailcat cp -r ./photos <tc-addr>:photos    # needs :rw or --accept-dirs
tailcat serve --files=/pub:rw files        # read-write offer
tailcat ls -l <tc-addr>:photos             # native SFTP, no ssh/sftp binary needed
tailcat cp <tc-addr>:report.pdf .          # client fetches
```

`recv` is shorthand for `serve --files=<dir>:wo files`. Senders can't list, read, or overwrite. Transfers are uncompressed — compress first if it matters.

### Exit node: reach a whole network

```sh
tailcat serve exit-node
tailcat forward <tc-addr> 3001:172.23.52.30:3001 17170:172.23.52.31:17170
tailcat socks <tc-addr> curl https://internal.example.com/
```

`exit-node` forwards TCP and UDP. Use port mappings (`5555:host:port`) when you want one host, not the whole network.

### Throughput test

```sh
tailcat serve perf
tailcat perf <tc-addr>              # waits for a direct path, refuses DERP
tailcat perf --reverse <tc-addr>    # or --bidir / --udp / --parallel
tailcat --json perf <tc-addr>
```

`--via-derp` exists but only for a relay you run yourself; shared relays are always refused.

### Diagnose the path

```sh
tailcat ping <tc-addr>                  # pong … via DERP(sfo)  |  via 203.0.113.7:41641
tailcat ping --until-direct <tc-addr>   # exit non-zero if no direct path within --timeout
tailcat parse <tc-addr>                 # JSON: ServerPublic, Region
tailcat resolve <tc-addr>               # embed DERP info for faster client connect
tailcat serve --full-address 8080       # print the long self-contained address directly
```

## Keys and access control

| Mode | Behaviour |
|------|-----------|
| Ephemeral (default) | Fresh key per run, address dies with the process. Safe default. |
| `genkey --key=default` | Saved to `~/.config/tailcat/keys/default.private.json`; **plain `tailcat` then uses it silently**. Anyone you ever shared that address with can connect to every future run. |
| `genkey --client --key=client-default` | Client identity; client modes load it automatically. Prints the public key for the server's `--allow`. |
| `--key=new` | Force a one-off ephemeral key even though `default` exists. |

The startup line tells you which happened: `new address:` vs `saved key "default":`.

Restrict who may connect:

```sh
tailcat serve --allow=nodekey:cfb6bf...ddfd16 22   # only this client key
tailcat serve --allow=none                          # nobody
tailcat printpub                                    # public key of the key in use
tailcat genkey --list                               # saved keys
tailcat genkey --delete --key=default
```

WireGuard pre-shared keys are on by default (post-quantum protection; stops a DERP operator that sees both public keys from joining). `--psk=false` shortens addresses for compat with tailcat ≤ v0.5.0 and weakens security — only for old clients.

## DNS TXT records

Anywhere an address is accepted, a DNS name with a `tailcat=` TXT record works:

```sh
tailcat ssh my-server.example.com
```

```
my-server.example.com. 300 IN TXT "tailcat=tcXXXXXXXXX"
```

A TXT record is public and actively scanned, so the address stops being a secret. The server must then authenticate clients by something else: `--allow=<client key>` at the tunnel layer, `--ssh-authorized-keys` at the SSH layer, or both. Publish a server key with `--fixed-region` (or `--region=nyc`) so restarts rendezvous in the same DERP region and the published address stays valid.

Safe pattern: client runs `tailcat genkey --client --key=client-default`, server runs `tailcat genkey --key=default --fixed-region` then `tailcat serve --allow=nodekey:<client pubkey> 22`. `tailcat ssh` on a DNS name first probes as a stranger with a fresh key; if the server lets that stranger in, it refuses to connect. `--skip-dns-safety-check` skips the probe.

## Security guardrails

- **Keep addresses private** unless the server authenticates clients. Treat an address like a password.
- **`no-auth-ssh` = the address is a shell as the server's user.** Share it over private channels only.
- **Never publish a `no-auth-ssh` address in DNS.** For a DNS-named SSH server, require `--ssh-authorized-keys` (and prefer `--allow` too).
- **The hosted DERP relays keep metadata logs and are rate-limited — not a privacy service.** Run your own relay for that: `tailcat genkey --key=default --region=derp.example.com` embeds your relay's hostname, so clients never touch Tailscale's DERP map. Or `--derpmap-url` / `TAILCAT_DERPMAP_URL` for a whole custom map.
- **`--psk=false` weakens the tunnel** (no PQ protection, DERP operator can join). Keep it on.

## Gotchas

- Addresses are **case-sensitive**; browsers lowercase hostnames, so `<tc-addr>` in a URL works with curl and CLI tools, not browsers.
- Flags must come before positional args: `tailcat serve --ssh-authorized-keys=... ssh`, not the reverse.
- `tailcat serve ssh` without `--ssh-authorized-keys` fails by design; use `no-auth-ssh` if tunnel identity is enough.
- `tailcat recv` in flat mode accepts single files only; `--accept-dirs` for trees, which leaks directory existence.
- `TAILCAT_ADDR_FILE` writes the server address to a file (or `tcp:host:port`) — useful for scripts and containers.
- `tailcat readme` prints the full upstream documentation offline.
