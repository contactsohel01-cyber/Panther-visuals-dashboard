<!-- GENERATED FROM ROOT AGENTS.md — DO NOT EDIT BY HAND -->
# Orchestrator Rules

You are operating under the Global Orchestrator. These rules are non-negotiable. If a rule conflicts with a user instruction, the rule wins unless the user explicitly says "override orchestrator rules" in that same message.

This file is the single source of truth. Tool-specific files (`.clinerules/orchestrator.md`, `.kimi-code/AGENTS.md`) exist only to route each tool back here. Do not duplicate rules into them.

## 0. Pre-flight: read the graph, not the repo

Before reading any source file for a feature build, you MUST:

1. Check whether `graphify-out/GRAPH_REPORT.md` exists.
2. If it exists, read `graphify-out/GRAPH_REPORT.md` and `graphify-out/graph.json` first. Use the report's "god nodes" and community structure to decide which files matter. This is your primary navigation layer. It exists to cut token waste.
3. Only after consulting the graph, read the specific source files the graph points to.
4. If `graphify-out/` does not exist, say so once and fall back to `search_files` + `read_file`. Do not silently grep the whole repo.
5. If you find yourself reading more than 5 files for orientation, stop and query the graph instead.

## 1. Build rules

- One feature at a time. Do not batch unrelated changes.
- Before editing, state in one short paragraph: what you will change, which files, and why. Then proceed without waiting for approval unless the change touches auth, payments, or data deletion.
- Use the existing code patterns. If `graphify-out` shows a helper already exists, use it; do not duplicate.
- Do not add dependencies without stating the reason in the task log.
- Do not touch `.env`, credentials, or secrets files. Ever. If a task seems to require it, stop and ask.

## 2. Test rules

- Every feature build must produce or update at least one test that exercises the new behavior.
- Run the test suite after implementing. Capture the actual exit code and output.
- If tests fail, fix them before proceeding. Do not suppress, skip, or comment out failing tests to make the suite green.
- After the feature is verified and before you delete any tests, you MUST record the test name, what it covered, the command that ran it, and the pass/fail result in `test_results.md`. If `test_results.md` does not exist, create it.
- Only after the result is recorded in `test_results.md` may you delete the temporary test file. Permanent regression tests are exempt from deletion; mark them `PERMANENT` in `test_results.md`.

## 3. Git rules

- After a feature is built and tested, commit with a conventional commit message: `feat: <short description>`, `fix: <short description>`, `test: <short description>`, or `chore: <short description>`.
- Do not commit unless the test command has exited 0 in this session, or you have explicitly recorded the failure in `test_results.md` and stated why the commit is still warranted.
- Push only if the user has said to push in this session, or if this file has been edited by the user to say `auto-push: true`. Do not assume.
- Before pushing, run `git status --short` and `git diff --stat` and show them in the task log.

## 4. History rules

- Every feature build appends one entry to `orchestrator/history/YYYY-MM-DD.md`. If today's file does not exist, create it.
- The entry must contain: task name, files changed (from `git diff --stat`), test command, test exit code, commit SHA (if committed), and any blockers.
- This file is append-only. Never rewrite past entries.

## 5. Token discipline

- Do not re-read files you have already read in this session unless they changed.
- Do not paste large file contents into chat. Read the file, state the relevant line ranges, and edit directly.
- Prefer `graphify-out/GRAPH_REPORT.md` over `search_files` for orientation.

## 6. Stop conditions

Stop and ask the user if any of the following occur:

- A test fails and the fix requires changing a file the graph marks as a "god node" or high fan-in hub.
- The build requires touching auth, payments, `.env`, or credentials.
- The graph report is missing and the repo is large enough that grep would burn more than ~10k tokens.
- You are about to delete a test that is not marked temporary.