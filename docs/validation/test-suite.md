# WeaselPlex test audit

The [December 2026 review](https://github.com/Weaseltv/streamyfin/pull/258)
started from `ec0c7c2d` on `weaselfin`. The PR records the measurements.

## Good tests

These 18 cases failed on assertions when run against earlier app logic and
passed against the corrected implementation. Keep the behavior covered if
the tests move. A broken import, stale test double or timing failure alone
did not qualify a case for this list.

| Fix | Test file | Cases | Regression exposed |
| --- | --- | ---: | --- |
| [#233](https://github.com/Weaseltv/streamyfin/pull/233) | [showCards](../../utils/jellyfin/showCards.test.ts) | 5 | The “season cards outside Recently Added” group checks the show title, season line, specials, custom season names and missing show names. |
| [#250](https://github.com/Weaseltv/streamyfin/pull/250) | [libraryQueries](../../utils/query/libraryQueries.test.ts) | 1 | A server reports 24 as both the page size and the total. The grid must still ask for offset 24. |
| [#251](https://github.com/Weaseltv/streamyfin/pull/251) | [libraryQueries](../../utils/query/libraryQueries.test.ts) | 1 | Narrow library searches need whole rows of at least 100 results because the server caps the number of pages. |
| #251 | [playbackRefresh](../../utils/query/playbackRefresh.test.ts) | 2 | An unknown item refreshes all episode lists. A known show refreshes its own lists and a known movie leaves them alone. |
| #251 | [sync](../../utils/requestStatus/sync.test.ts) | 1 | A definitive 404 removes a request loaded from a saved snapshot. Other failures preserve it. |
| #251 | [titleSearch](../../utils/titleSearch.test.ts) | 3 | Retain 50 ranked matches and 10 typo matches, and split long ID lists across requests. |
| [#255](https://github.com/Weaseltv/streamyfin/pull/255) | [activityRow](../../utils/requestStatus/activityRow.test.ts) | 2 | Shows with episodes already in the library need an unknown next date in both waiting and partly watchable states. |
| #255 | [titleProgress](../../utils/requestStatus/titleProgress.test.ts) | 3 | Blocked notices, poster actions and badges distinguish an unknown next date and a later episode from a premiere. |

The replay used the affected modules from the parents of `e766c826`,
`f213db1a`, `173139b8`, `bd2f77d4`, `d93db6ee` and `ff3ef490`. It omitted
unrelated tests and imports for helpers that did not exist yet. The assertions
above ran unchanged. These replays show what each case catches. The old
ship-branch PR workflow only checked the Android build and artifact comment.

## Reproduce the order checks

Use the same Bun version and frozen dependencies in both source trees.
Initialize the Jellyseerr submodule before installing. Record process exit
codes as well as the number of cases discovered. A file-level import error
can remove an entire group from the total.

```sh
git submodule update --init --recursive
bun install --frozen-lockfile
bun run test:unit
bun test --isolate
for seed in 7 825 37 257 4123 250 251 254 255 20261226
do
  bun test --randomize --seed "$seed" || exit 1
done
bun run i18n:check
bun utils/integration/downloadAssets.check.ts
```

The download check runs separately because it replaces native filesystem
and cancellation globals. The i18n check scans app code for missing and
unused request-status keys, including keys in descriptors.

When isolating a failure, run the two suspect files together in both orders.
For example, seed 3 puts the Expo config test before locale loading on Bun
1.3.14. The Node-only TypeScript loader installed by Expo used to break
relative JSON requires in that order.

```sh
bun test --randomize --seed 3 ./utils/androidPushConfig.test.ts ./utils/bundledLocales.test.ts
```

For end-to-end local checks, `bun run test` also runs TypeScript, Biome
and Expo Doctor. Its exit code reflects every check. The type check runs
the installed TypeScript compiler with Node to reduce peak memory. It uses
Bun when Node is absent. Both paths use the same project and compiler flags.

For PR wall time, measure from the first related workflow creation through
the last completion on the same head and event. Adding durations of parallel
jobs overstates it.
