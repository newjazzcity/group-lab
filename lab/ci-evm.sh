#!/bin/bash
# EVM jobs in CI (protected; always run from the trusted base checkout, never from the pull request).
#   1. deps   (network, no pull-request file is executed): pinned v4-core, pinned solc (sha256 checked), the harness's own
#             node modules from the base lockfile with --ignore-scripts.
#   2. build  (--network none, read-only trees): forge compiles the harness contracts, then the submitted hook on its own.
#   3. check  anvil forks Robinhood Chain (the only container with internet); the harness reaches anvil over an internal
#             network. The submitted hook runs only as EVM bytecode inside the fork.
# Usage: ci-evm.sh <base dir> <tree dir> "<changed tool names>"
# Only jobs whose tool folder this change touches run (a merged tool never runs again in later pull requests).
set -euo pipefail
BASE=$(cd "$1" && pwd); TREE=$(cd "$2" && pwd); CHANGED=" ${3:-} "; W=${RUNNER_TEMP:-/tmp}/lab-evm; mkdir -p "$W"
D=$BASE/lab/deps.json; NODE=$(jq -r .nodeImage "$D"); FOUNDRY=$(jq -r .foundryImage "$D"); GASLIMIT=$(jq -r .fork.blockGasLimit "$D")
jobs=$(for j in "$BASE"/jobs/*/job.json; do [ "$(jq -r '.kind // "js"' "$j")" = evm ] || continue; t=$(jq -r .tool "$j"); case "$CHANGED" in *" $t "*) [ -d "$TREE/tools/$t" ] && echo "$j";; esac; done || true)
[ -z "$jobs" ] && { echo "evm: this change touches no EVM job tool, nothing to check"; exit 0; }

echo "evm: deps (pinned)"
mkdir -p "$W/deps/solc" "$W/out"
git -c advice.detachedHead=false clone -q --depth 1 --branch "$(jq -r .v4core.tag "$D")" "$(jq -r .v4core.repo "$D")" "$W/deps/v4-core"
[ "$(git -C "$W/deps/v4-core" rev-parse HEAD)" = "$(jq -r .v4core.commit "$D")" ] || { echo "evm: v4-core commit mismatch"; exit 1; }
curl -fsSL "$(jq -r .solc.url "$D")" -o "$W/deps/solc/solc"
echo "$(jq -r .solc.sha256 "$D")  $W/deps/solc/solc" | sha256sum -c --quiet; chmod 755 "$W/deps/solc/solc"
docker pull -q "$NODE" >/dev/null; docker pull -q "$FOUNDRY" >/dev/null

for j in $jobs; do
  id=$(jq -r .id "$j"); acc=$(dirname "$j")/acceptance; rel=${acc#"$BASE"/}; tool=$(jq -r .tool "$j")
  echo "evm: job $id"
  mkdir -p "$W/deps/harness-$id" && cp "$acc/package.json" "$acc/package-lock.json" "$W/deps/harness-$id/"
  docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -e npm_config_cache=/tmp/npm -v "$W/deps/harness-$id:/h" -w /h "$NODE" npm ci --ignore-scripts --no-audit --no-fund --loglevel=error
  out="$W/out/$id"; mkdir -p "$out"
  build() { docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 512 --memory 4g --tmpfs /tmp:rw,size=512m \
    --user "$(id -u):$(id -g)" -e HOME=/tmp -e FOUNDRY_OFFLINE=true -v "$BASE:/base:ro" -v "$TREE:/lab:ro" -v "$W/deps:/deps:ro" -v "$out:/out" --entrypoint forge "$FOUNDRY" "$@"; }
  build build --root "/base/$rel" --use /deps/solc/solc --remappings "v4-core/=/deps/v4-core/" --out /out/lab --cache-path /tmp/c1
  build build --root "/base/$rel/gate-build" --use /deps/solc/solc --remappings "v4-core/=/deps/v4-core/" --remappings "$tool/=/lab/tools/$tool/src/" --out /out/gate --cache-path /tmp/c2
  docker network create --internal "lab-$id" >/dev/null
  rpc=""; for u in $(jq -r '.forkRpc[]' "$D"); do curl -fsS -m 10 -H 'content-type: application/json' -A 'group-lab-ci/1' -d '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' "$u" | grep -q '"0x1237"' && { rpc=$u; break; }; done
  [ -n "$rpc" ] || { echo "evm: no Robinhood Chain RPC answered"; exit 1; }
  # anvil runs the submitted bytecode: hardened like the build, with a 30M block gas limit (so no call gets 2^50 gas).
  docker run -d --rm --name "anvil-$id" --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 256 --memory 3g --cpus 2 --tmpfs /tmp:rw,size=256m \
    --user "$(id -u):$(id -g)" -e HOME=/tmp --entrypoint anvil "$FOUNDRY" --host 0.0.0.0 --port 8545 --fork-url "$rpc" --gas-limit "$GASLIMIT" --silent >/dev/null
  docker network connect "lab-$id" "anvil-$id"
  set +e
  docker run --rm --network "lab-$id" --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 128 --memory 1g --cpus 2 --tmpfs /tmp:rw,size=64m --user "$(id -u):$(id -g)" \
    -e LAB_OUT=/out -e LAB_RPC="http://anvil-$id:8545" -e LAB_DEPS=/h -e LAB_SRC="/lab/tools/$tool/src" -e LAB_PINS=/base/lab/deps.json \
    -v "$BASE:/base:ro" -v "$TREE:/lab:ro" -v "$out:/out:ro" -v "$W/deps/harness-$id:/h:ro" "$NODE" node "/base/$rel/run.mjs"
  rc=$?; set -e
  docker rm -f "anvil-$id" >/dev/null 2>&1 || true; docker network rm "lab-$id" >/dev/null 2>&1 || true
  [ $rc -eq 0 ] || { echo "evm: job $id FAIL"; exit 1; }
  echo "evm: job $id PASS"
done
