#!/bin/bash
# The steps of .github/workflows/test.yml, in order, inside the container scripts/ci-local.mjs makes. Every step runs;
# the ones that failed are listed at the end. CI_ONLY (words with | between them) picks steps by name. tests/unit/ci-local.test.ts checks this keeps up with the workflow.
PG="${PG_URL:?PG_URL is the Postgres server address}"
failed=()
ran=0
step() {
	local name="$1"; shift
	[[ -z "$CI_ONLY" || "$name" =~ $CI_ONLY ]] || return 0
	ran=$((ran + 1))
	printf '\n=== %s\n' "$name"
	env "$@" || failed+=("$name")
}

step "npm run check" npm run check
step "npm run lint" npm run lint
step "Unit tests on SQLite" npm test
step "Unit tests on Postgres" TEST_PG="$PG" npm test
step "Property and invariant tests on SQLite" npx vitest run --config verify/vitest.config.ts
step "Property and invariant tests on Postgres" TEST_PG="$PG" npx vitest run --config verify/vitest.config.ts
step "Browser tests (axe light and dark at 320 px on every page)" npm run test:e2e

if [ "$ran" -eq 0 ]; then
	printf '\nNo step has "%s" in its name.\n' "$CI_ONLY"
	exit 1
elif [ ${#failed[@]} -eq 0 ] && [ -n "$CI_ONLY" ]; then
	printf '\nThe %s chosen CI steps passed. The others did not run.\n' "$ran"
elif [ ${#failed[@]} -eq 0 ]; then
	printf '\nEvery CI step passed.\n'
else
	printf '\nThese CI steps failed:\n'
	printf '  %s\n' "${failed[@]}"
	exit 1
fi
