# Reviewing code changes and potential conflicts

Supply a standard Git patch with `--patch` as described in the README. The analyzer reads the imported patch and task file lists locally. It never runs source code, opens referenced files, or sends code to a model. With no patch, the analyzer can only flag overlap in agent-reported file lists.

Each finding includes a stable ID derived from the rule, affected paths, detail and evidence. IDs identify observations. For decisions and audit records, retain the workflow ID and snapshot as well. Tasks are associated by their reported paths. A shared path can result from sequential work, and the final patch cannot establish who changed a specific line.

| Observation | Meaning and follow-up |
|---|---|
| Code change | Old and new declaration names when available, changed line counts and counts of branch markers in changed text. A rise of four markers prompts closer review. Inspect the enclosing function before drawing conclusions. |
| Public declaration removed or renamed | A removed public or exported routine is absent from additions in that hunk. Check its callers and compatibility tests. |
| Possible contract mismatch | A field declaration disappears from a hunk and a different file adds a matching property access. Compare the types and execute a contract test. Unrelated models can share names. |
| Shared file | At least two task IDs reported the path. Check their intent and the integrated result. |
| Two-way import | Changed relative imports appear to form a direct pair. Verify resolution, including type-only imports and aliases. |
| Repeated function change | Two paths add the same trimmed block containing one recognized declaration, at least three lines and at least 75 characters. Check for generated files or intentional copies. |
| Different dependency majors | Changed package.json sections show different major numbers across manifests. Confirm whether consumers need a common version. A single declaration produces an informational item. |
| No added test lines | No recognized test path includes additions. Inspect test execution records and determine if existing tests cover the change. |
| Partial or opaque patch | Review omitted content independently, including binary changes and paths with no text hunks. |

High and medium findings are candidates for human investigation. Low findings summarize changes. No severity confirms a defect, establishes coverage, or grants approval. The scanner uses lexical patterns geared to JavaScript and TypeScript plus common declaration and test conventions in several other languages. It does not resolve symbols, infer behavior, calculate full-function cyclomatic complexity or verify dependency compatibility. Comments, strings, renames, partial hunks, missing manifest context and unusual layouts can cause false results. The analysis assumes a trusted patch corresponding to the reviewed snapshot.

Analysis limits are 60,000 hunk lines, 2,000 characters per analyzed line, and 1,000 findings plus a limit warning. Each finding lists up to 20 paths, 20 evidence items and 50 task IDs. For large reviews inspect the underlying records separately. Run `node --test tests/analysis.test.ts` for focused regression checks.
