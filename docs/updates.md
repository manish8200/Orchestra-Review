# Update notifications

Orchestra Review does not check for updates by default. Run these commands with an installed CLI, or substitute `node src/cli.ts` when running from source.

| Command | Effect |
| --- | --- |
| `orchestra-review updates status` | Show local settings and any previous results with their timestamp. |
| `orchestra-review updates check` | Contact npm once and refresh cached results, leaving consent unchanged. |
| `orchestra-review updates enable` | Allow interactive dashboard launches to refresh stale information. |
| `orchestra-review updates disable` | Stop automatic requests and notices. Existing results remain available offline. |

Automatic checks run only on dashboard startup with a terminal attached to stderr and no nonempty CI environment variable. They use a 24-hour cache, including failed lookups. Run a manual check to retry sooner. The CLI writes notices to stderr. No background scheduler runs.

Checks request public distribution tags for `@manish8200/orchestra-review` and `@manish8200/aisoc` over HTTPS from registry.npmjs.org. The registry sees your IP, request metadata and package names. Requests exclude credentials, installed versions, workflow details and source files. Redirects are disallowed. No package is downloaded, installed or executed.

The CLI compares the latest tag against its own version and the AISOC version found in the current directory’s node_modules or alongside the installed Review package. It also considers the alpha tag for prerelease installations. Unknown installations and unavailable registry data never generate upgrade notices. Other global or nested installations may go undetected.

The settings file `updates.json` and tag cache `updates-cache.json` live in `~/.orchestra-review`. Override the directory with an absolute `ORCHESTRA_REVIEW_HOME` path under your control. Delete the cache file to clear prior results.
