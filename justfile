# example: an arra plugin (rename it). `just` lists the recipes. The same recipe names in every plugin repo.
# ARRA_DIR: a checkout of Soul-Brews-Studio/arra-oracle-v3 with node_modules (the tests load the plugin through its real loader).
# ARRA_PLUGINS: where `install` copies; default ~/.arra/plugins.
export ARRA_DIR := env_var_or_default("ARRA_DIR", justfile_directory() + "/../arra-oracle-v3")
plugins := env_var_or_default("ARRA_PLUGINS", env_var("HOME") + "/.arra/plugins")

default:
    @just --list

# parse the server files and page modules, check plugin.json is JSON, and fail when a file imports arra's source
check:
    bun build --no-bundle index.ts --outdir /tmp/arra-plugin-check >/dev/null
    for f in *.mjs; do [ -e "$f" ] && { node --check "$f" || exit 1; }; done; true
    bun -e 'JSON.parse(require("fs").readFileSync("plugin.json","utf8"))'
    ! rg -n "from ['\"](@/|@tools/)" --glob '!tests/**' --glob '*.{ts,mjs}' . || { echo "a plugin never imports arra's source"; exit 1; }
    @echo "ok: files parse, plugin.json is JSON, no core imports"

# hygiene, manifest shape and the loader contract (needs ARRA_DIR)
test:
    bun test --isolate tests/

# copy this checkout into arra's plugin folder (a no-op when it already is that folder); arra picks it up without a restart
install:
    #!/usr/bin/env bash
    set -euo pipefail
    name=$(bun -e 'console.log(JSON.parse(require("fs").readFileSync("plugin.json","utf8")).name)')
    dest="{{plugins}}/$name"
    if [ "$(cd "$dest" 2>/dev/null && pwd -P)" = "$(pwd -P)" ]; then echo "already installed here: $dest"; exit 0; fi
    mkdir -p "$dest"
    rsync -a --exclude .git --exclude node_modules --exclude tests --exclude .github ./ "$dest/"
    echo "installed: $dest (a copy: the loader skips a symlink that leaves the plugins folder)"

# bump the CalVer version (yy.m.d-alpha.HMM) in plugin.json and package.json; `just calver --check` only prints
calver *ARGS:
    bun scripts/calver.ts {{ARGS}}
