# Optional local activity recording

Run one of the following in a trusted installation.

```sh
orchestra-review hooks config claude-code
orchestra-review hooks config codex
orchestra-review hooks config cursor
```

From a source checkout, substitute `node src/cli.ts` for `orchestra-review`. The command only prints a suggested JSON fragment. Verify the absolute Node and CLI paths. A move or reinstall may require refreshing them. Use a trusted installation outside any agent-writable project.

- [Claude Code hook reference](https://code.claude.com/docs/en/hooks) covers user settings and project settings. Append the generated event handlers to the appropriate arrays under hooks in your existing settings, such as `~/.claude/settings.json`.
- [Codex hook reference](https://developers.openai.com/codex/hooks/) covers user and trusted-project configurations. Append the generated handlers to the corresponding arrays in `$CODEX_HOME/hooks.json` (default `~/.codex/hooks.json`). Follow the client’s hook trust prompts. Avoid duplicating a handler across configuration layers.

- [Cursor hooks](https://cursor.com/docs/agent/hooks) use version 1 with direct command handlers. Merge into the existing hooks arrays in `~/.cursor/hooks.json` or the trusted project’s `.cursor/hooks.json`.

**Preserve AISOC and existing controls.** Never redirect the configuration command over a settings file. Keep existing handlers and matchers. Register the recorder once per event. Remove only the appended entries to disable recording. This tool does not install handlers, change trust, grant permissions or continue a turn.

## Capture and queue

The client sends JSON to `orchestra-review hooks capture claude-code` or `orchestra-review hooks capture codex` via stdin. Both record SessionStart, PostToolUse, SubagentStart, SubagentStop and Stop. Claude Code also records PostToolUseFailure. For Cursor, `orchestra-review hooks capture cursor` expects lower camel case event names and includes afterFileEdit. It hashes conversation_id to identify the stream and maps stop to Stop. The recorder emits the neutral JSON object `{}` on stdout. Capture errors produce a generic warning on stderr, so this recorder cannot serve as an enforcement or comprehensive auditing mechanism.

Set ORCHESTRA_REVIEW_HOME to a trusted absolute private directory outside the project, or use the default `~/.orchestra-review`. POSIX directories require owner-only access (0700). On Windows protect the directory with a user-only ACL. Use the same environment for the queue consumer and point it at the project folder where the session started. Claude Code names that folder itself. Codex sessions are matched by their first recorded event, so start them in the project root. For Cursor, one absolute workspace_roots entry must resolve to the running process directory. For Claude Code and Codex the hook payload cwd must resolve to the running process directory.

The storage layout under that home is

- `hooks/<project-hash>/events/<provider>-<session-hash>.jsonl` for append-only observations.
- `hooks/<project-hash>/queue/<provider>-<session-hash>-<uuid>.json` for each Stop notification. A ticket references the session log by basename. Later activity can appear in that log by processing time. A ticket does not attest a particular source tree or authorize an action.

Only event type, provider, version, capture time, hashed IDs, allowlisted tool category and a failure flag are stored. No shell text, source paths, prompts, transcript bodies or tool results are copied. SHA-256 identifiers can correlate activity and can be guessed for predictable inputs. Keep the directory private. Inputs above 4 MiB and appends beyond 16 MiB per log are rejected. Import is limited to 50,000 records per stream. Archive old logs when no tickets are pending. Hook recording uses local files only and never reads a transcript or executes a supplied command.

These optional hooks yield unverified observations. Interrupted sessions can lack a Stop record. Activity recorded by other hooks or tools can be missing. Test with a non-sensitive session and inspect the queue before relying on local scheduling.
