# Contributing

Use Node.js 24.12 or later. Run `npm ci --ignore-scripts`, `npm run check`, `npm test`, and `npm run build`. Run `npm start` for the synthetic workflow. To inspect the packed contents, run `npm pack --dry-run --ignore-scripts` after building.

Open a focused pull request with a reproduction, expected behavior, test results and limits. For adapters, include a small synthetic export, a malformed case and an example with missing evidence. For UI changes, check keyboard navigation, small screens and the script-free summary. Keep the runtime local and preserve independent verification.

Use invented paths, identities and records in fixtures. Never attach real workflows, source patches, tokens or databases to public issues. Follow [Security](SECURITY.md) for private reports.
