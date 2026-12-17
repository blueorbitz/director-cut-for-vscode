# Worker brief (read first)

You are one of four workers building "Director's Cut for VS Code". Specs are approved and in `.kiro/specs/director-cut-vscode/` (requirements.md, design.md, tasks.md). Background in `docs/PLAN.md`. UI reference: `docs/mockups/index.html` (open it as a file, read its HTML/CSS/JS). Behaviour reference app (Kiro Crew version, read-only, never modify): `C:\Users\PakWai\Documents\JsWorkspace\director-cut`.

## Already on main (the contracts you build against)

- `src/core/*`: schemas, JobStore, statusMachine, redact, config, storyboardOps, subtitles, urlSafety, paths, fsAtomic, ports (all port interfaces). 171 unit tests pass. Do not change behaviour of core. You may ADD to core only when unavoidable, as a separate small commit, and say so in your report.
- `src/agent/modelClient.ts`: ModelClient, ChatModel, Msg, ToolSpec, ModelError.
- `src/app/jobServiceApi.ts`: JobServiceApi (what the UI calls), JobServiceDeps, JobEvent, CreateJobService.
- `src/shared/protocol.ts`: JobView, SceneView, ChatEntryView, HostToView, ViewToHost, parseViewMessage.
- Stubs you replace: `src/app/jobService.ts` (app worker), `src/infra/index.ts` (infra worker).
- Layer lint rules (eslint.config.mjs) are enforced: core has no vscode and no upper layers; agent imports core only (and `vscode` only in `src/agent/vsCodeModelClient.ts`); infra imports core only; app imports core, agent, infra; ui imports app (and core types) and may use vscode.

## Rules for every worker

1. Work ONLY in your own git worktree (path given in your task). Always use absolute paths, set `cwd` to the worktree for shell commands. Never touch the main worktree at `C:\Users\PakWai\Documents\JsWorkspace\director-cut-vsc`, and never the other workers' worktrees.
2. First run `npm install` in your worktree. Use `npm run check` (typecheck, lint, unit tests) before EVERY commit. It must be green. Fix lint and type errors properly, do not disable rules.
3. One task (or one tight group) = one commit, message `feat(<area>): <task id> <title>` (or `test(...)`, `fix(...)`). Commit often. Never leave work uncommitted at the end. Never rewrite history. Never push.
4. Own only the files listed under "You own". Need a change elsewhere (package.json, esbuild.mjs, core)? Make the smallest additive edit, in its own commit, and list it in your report so the integrator can merge. Never reformat files you do not own.
5. Tests: Vitest unit tests in `test/unit/` (file names given in your task, so workers do not collide). No real network, no real model, no real VS Code in unit tests. Use fakes. Use `test/helpers/*` (makeTempDir, makeFakeClock, fixtures) which exist.
6. Windows paths: the machine is Windows. Use `node:path`, no shell strings, no bash. Child processes: `spawn` with argument arrays, `shell:false`.
7. Security rules from requirements R14, R20 apply: no gate actions exposed to a model; redact secrets everywhere they leave the machine or hit disk; confine file access with `resolveInside`; never log secrets.
8. Do not install anything globally. npm cache stays under your worktree: set env `npm_config_cache` to `<worktree>/.npm-cache` (already git-ignored; add `.npm-cache/` to .gitignore if missing).
9. Write UTF-8 without BOM. After editing non-ASCII text check there is no mojibake.
10. No placeholders, no TODO stubs left behind, no `any` in src/core, src/agent, src/app. If something is impossible, say so in the report instead of faking it.
11. Report at the end: final commit hash, list of commits, what is done per task id, what is NOT done and why, any contract deviations or additions (exact file and symbol), and the exact commands to verify.
