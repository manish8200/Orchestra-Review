# Publishing an alpha release

The release workflow targets the public npm package `@manish8200/orchestra-review` on the `alpha` channel. It does not create tags, publish GitHub releases or promote packages to `latest`.

## One-time setup

1. Enable GitHub Actions on `manish8200/Orchestra-Review`. Protect main and restrict creation and updates of release tags. Review changes to the release workflow carefully.
2. Configure the GitHub environment `npm` with required reviewers where available and restrict deployment to release tags matching `v*-alpha.*`. The environment name alone does not enforce approval.
3. In the npm package settings, add a GitHub Actions trusted publisher. Use owner `manish8200`, repository `Orchestra-Review`, filename `npm-release.yml`, environment `npm`. Allow direct publication via `npm publish`. No separate dist-tag management permission or npm token is required. If the package does not exist yet, arrange its authorized initial publication before configuring package-level trust.
4. Use GitHub-hosted runners. The publish job uses Node 24 and requires npm 11.5.1 or newer. Verify that the package repository URL matches this repository. npm can generate provenance automatically for eligible public repositories. A private source repository does not receive automatic provenance.

See [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for prerequisites and troubleshooting.

## Release steps

1. Update the manifest and lockfile to an unused alpha version, for example `0.9.0-alpha.3`. Review the diff, test it and merge to main.
2. Tag the reviewed main commit with exactly `v` plus the manifest version, for example `v0.9.0-alpha.3`. With release approval, publish a GitHub prerelease for that tag. A draft or tag push alone does not trigger publication.
3. Watch the release run on Linux, Windows and macOS. Each runner validates the release tag and main ancestry, runs type checks and tests, builds and smoke tests a packed installation. Review the Ubuntu artifact before approving the protected environment. Only the publish job gets OIDC access. It publishes the tested Ubuntu tarball without rebuilding or running lifecycle scripts.
4. Verify the registry result with `npm view @manish8200/orchestra-review@alpha version dist.integrity`. A GitHub release can remain visible even when npm publication fails.

Resolve a configuration error and rerun the failed job only after checking whether that exact version already exists. For code changes, use a new version and tag. Never move an existing release tag or try to overwrite an npm version.
