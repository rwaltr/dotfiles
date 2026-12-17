# resticprofile — run resticprofile via podman-cmd
# shellcheck shell=bash
resticprofile() {
    podman-cmd ghcr.io/creativeprojects/resticprofile:latest "$@"
}
