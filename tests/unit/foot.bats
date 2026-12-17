#!/usr/bin/env bats
# Foot terminal configuration tests

load '../helpers/test_helper'

setup() {
  common_setup
}

@test "foot: config file exists" {
  [ -f "$CHEZMOI_SOURCE/dot_config/foot/foot.ini" ]
}

@test "foot: config has main and colors sections" {
  grep -q '^\[main\]' "$CHEZMOI_SOURCE/dot_config/foot/foot.ini"
  # foot accepts [colors], [colors-dark] and [colors-light]
  grep -qE '^\[colors(-dark|-light)?\]' "$CHEZMOI_SOURCE/dot_config/foot/foot.ini"
}
