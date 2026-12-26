#!/bin/bash
# Every test, in parts that run side by side: about a minute and a half instead of six. Usage: bash v2/run_tests.sh
# Each part has its own server on a free port and its own browser, so they do not meet.
cd "$(dirname "$0")" || exit 1
out="$(mktemp -d)"
one() { name="$1"; shift; ( "$@" >"$out/$name.log" 2>&1; echo $? >"$out/$name.rc" ) & }
one js node --test tests-js/
( cd pipeline && uv run pytest -q >"$out/pipeline.log" 2>&1; echo $? >"$out/pipeline.rc" ) &
cd tests-browser || exit 1
uv run python -c pass # one install, not one for each part
tests="$(uv run pytest --collect-only -q 2>/dev/null | grep '::')"
parts="${PARTS:-5}"
for i in $(seq 1 "$parts"); do
  # every fifth test: the slow ones sit side by side in the files, so this spreads them
  mine=(); while IFS= read -r t; do mine+=("$t"); done < <(echo "$tests" | awk -v n="$parts" -v i="$i" 'NR % n == i % n')
  one "browser-$i" uv run pytest -q -p no:cacheprovider --durations=4 "${mine[@]}"
done
wait
bad=0
for f in "$out"/*.rc; do
  name="$(basename "$f" .rc)"; rc="$(cat "$f")"
  echo "$name: $(grep -E '^(ℹ (pass|fail)|[0-9]+ (passed|failed)|=+ .*(passed|failed))|(passed|failed).* in ' "$out/$name.log" | tr '\n' ' ')"
  if [ "$rc" != 0 ]; then bad=1; grep -E '^(FAILED|ERROR|E  |not ok)' "$out/$name.log" | cut -c1-400 | head -40; echo "   whole log: $out/$name.log"; fi
done
grep -hE '^[0-9.]+s call' "$out"/browser-*.log | sort -rn | head -8
exit $bad
