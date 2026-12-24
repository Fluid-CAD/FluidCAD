#!/usr/bin/env bash
# Links the single-threaded twin of ocjs-fluidcad 2.1.0 into dist/kernel-st.
# Reads the kernel checkout, writes only here.
#   ./build-kernel.sh        CPUS=8 KERNEL_SRC=/path ./build-kernel.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="${KERNEL_SRC:-$HERE/../../../../ocjsv8/opencascade.js}"
IMAGE="${IMAGE:-ghcr.io/taucad/opencascade.js:3.1.0-single-threaded}"
CPUS="${CPUS:-10}"
OUT="$HERE/dist/kernel-st"
STAGE="$HERE/dist/kernel-src"

rm -rf "$STAGE"; mkdir -p "$OUT" "$STAGE"
node "$HERE/build-configs/derive.mjs" "$SRC/build-configs/fluidcad_multi.yml" > "$HERE/build-configs/fluidcad_single.yml"
# Copies, so nothing mounts the kernel checkout.
cp "$HERE/build-configs/fluidcad_single.yml" "$STAGE/"
cp -r "$SRC/build-configs/fluidcad" "$SRC/fluidcad-pkg" "$STAGE/"
LIBEMBIND_SHA="$(cat "$SRC/src/patches/libembind-overloading.expected.sha256")"

# taskset rather than --cpus: rootless podman has no cpu controller here, and
# the build sizes its jobs from the affinity mask. Labels are disabled instead
# of relabelling files. Container root is the calling user, so no chown.
podman run --rm --security-opt label=disable --name fluidcad-kernel-st \
  -e OCJS_CONFIG=single-threaded -e OCJS_OUTPUT_DIR=/out \
  -v "$OUT:/out" \
  -v "$STAGE/fluidcad_single.yml:/opencascade.js/build-configs/fluidcad_single.yml:ro" \
  -v "$STAGE/fluidcad:/opencascade.js/build-configs/fluidcad:ro" \
  -v "$STAGE/fluidcad-pkg:/pkg:ro" \
  --entrypoint taskset "$IMAGE" -c "0-$((CPUS - 1))" bash -c "
    set -e
    echo '$LIBEMBIND_SHA  /emsdk/upstream/emscripten/src/lib/libembind.js' | sha256sum -c --quiet
    cd /opencascade.js
    ./build-wasm.sh --config single-threaded link build-configs/fluidcad_single.yml
    cp build/ncollection-manifest.json /out/
    node /pkg/gen-aliases.mjs --manifest /out/ncollection-manifest.json \
      --dts /out/opencascade.fluidcad.single-threaded.d.ts --out /out
  "
# The package entry, loading the other module. OCCT's pool is held at one slot,
# the calling thread, whatever pool size the caller asks for: with more, OCCT
# would wait forever for threads this build cannot start.
sed -e 's/opencascade\.fluidcad\.multi-threaded\.js/opencascade.fluidcad.single-threaded.js/' \
  -e 's/DefaultPool(poolSize)/DefaultPool(1)/' "$STAGE/fluidcad-pkg/index.js" > "$OUT/index.js"
grep -q 'single-threaded\.js' "$OUT/index.js" && grep -q 'DefaultPool(1)' "$OUT/index.js"
ls -lh "$OUT"
