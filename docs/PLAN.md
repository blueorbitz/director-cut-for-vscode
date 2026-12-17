# Director's Cut for VS Code: plan

Status: DRAFT for review. No code written yet.
Source of truth for behaviour: `C:\Users\PakWai\Documents\JsWorkspace\director-cut` (the Kiro Crew app, v0.4.0).

## 1. Goal

A developer opens a project in VS Code, says what they built, and gets a narrated demo video (`final.mp4`, subtitles, script).
The workflow stays the same as in Kiro Crew: Brief, Storyboard, Scenes, Final cut. The UI follows VS Code conventions.

Hard rules carried over from the Kiro Crew app:

- Only the user can confirm a third-party URL, confirm the storyboard, accept a scene, pause, resume, cancel or make the final cut. The AI has no tool for these.
- Real recording first, staged (Stageshow) screens second, short text cards last.
- Honest scope: unbuilt features appear only as a labelled roadmap scene.
- Secrets are masked in messages, scene code and narration.
- Every rebuild keeps the older version. Storyboard has full version history.
- Non-linear: any step already reached can be reopened and edited (except storyboard while rendering).

## 2. What Kiro Crew gave us, and what replaces it

| Kiro Crew gave | In VS Code we use |
|---|---|
| Sidebar entry and app page | Activity Bar container, TreeView, editor-area webview panel |
| Python backend (`backend/*.py`, FastAPI-like routes) | TypeScript core in the extension host (see Q2) |
| MCP server (`mcp/server.py`, 12 tools) | Same tools as plain TS functions. Also exposed through `vscode.lm.registerTool` and an MCP server definition provider so Copilot agent mode can call them |
| Chat per job with `producer` agent | Agent runtime inside the extension (see section 5, Q1) |
| Multi-agent handoff (director, capture, voiceover, scene-builder) | Sub-runs with their own prompt and tool allow-list |
| Skills (`skills/*`) | Bundled markdown prompts, same text, loaded by the runtime |
| App trust dialog and `chatLaunch` permission | Not needed. Workspace Trust and our own confirm gates |
| Data folder `%LOCALAPPDATA%\director-cut\jobs` | Job store (see Q4) |
| Setup card | Walkthrough plus `Director's Cut: Check Setup` command |
| Notifications | `showInformationMessage`, `withProgress`, status bar |

## 3. Architecture

```
VS Code extension host (Node)
  src/extension.ts            activation, commands, contributions
  src/core/                   pure TS, no vscode import, unit-tested
    jobs.ts store.ts schemas.ts storyboard-ops.ts safety.ts subtitles.ts
    scene-build.ts final-cut.ts setup-check.ts
  src/tools/                  the 12 tools, one file each, schema + handler
  src/agent/
    runtime.ts                agent loop: model call, tool call, repeat
    providers/                vscodeLm.ts, anthropic.ts, openai.ts, cliAgent.ts
    orchestrator.ts           job state machine, drives sub-runs
    prompts/                  producer, director, capture, voiceover, scene-builder, skills
  src/ui/
    jobsTree.ts               TreeView
    jobPanel.ts               webview panel host (messages in/out)
    storyboardEditor.ts       custom editor for storyboard.json
    chatParticipant.ts        @director in the Chat view
    diagnostics.ts            Problems panel for Scene.tsx errors
  webview/                    React + @vscode-elements, built by esbuild
  remotion/                   copied as is (render.mjs, bundle-scene.mjs, src/)
  media tools run as child processes: node (Remotion), Playwright, ffmpeg, piper
```

Why TypeScript core and not the Python sidecar: Node is already required for Remotion, the extension host is Node, and a Python requirement is a heavy ask of a VS Code user. The 14 Python test files become the spec for the port (same fixtures, same cases). Voice providers stay external binaries (piper) or HTTP.

The orchestrator is a **deterministic state machine in TypeScript**, not an LLM producer. The producer prompt today loops: capture, voiceover, scene-builder per scene, then `next_request`. That order is fixed, so code does it. The LLM is used only where judgement is needed: director (storyboard), scene-builder (Scene.tsx), narration writing, and answering edits. Result: cheaper, resumable after a VS Code reload, no "nothing started building" bug (the bug fixed on `fix/storyboard-sync-and-scene-build`).

## 4. Job model (unchanged)

Statuses, job: `draft, awaiting_confirmation, understanding, storyboard_review, building, paused, scenes_review, rendering, done, failed, cancelled`.
Scene: `pending, building, ready, accepted, failed`.
Request queue types: `ai, feedback, rebuild, narration`, same payload as `docs/handoffs.md`.
On-disk layout identical to Kiro Crew (`state.json`, `storyboard.json`, `storyboard.versions/<n>.json`, `scenes/<id>/v<n>/...`, `out/...`), so a job can be copied between the two apps.
`state.json` is written atomically (write temp, rename). On activation, any job left in `building`/`understanding`/`rendering` is shown as interrupted with a Resume action.

## 5. AI chat, sessions, agents

Kiro Crew gave one persistent chat per job. VS Code has no API to create or own a Chat view session. Three options:

| Option | How | Pro | Con |
|---|---|---|---|
| A. Chat participant | `@director` in the native Chat view, `/job`, `/edit`, `/feedback` | Most native, history, model picker | Needs Copilot Chat. Chat history belongs to VS Code, not to the job. Cannot start a session per job |
| B. Own chat in the job panel | Webview chat bound to the job, transcript saved in the job folder | Exact Kiro Crew behaviour, one thread per job, survives reload, works without Copilot | Not the native Chat view. We build the UI |
| C. Both | B is the primary per-job thread. A is a thin entry (`@director make a demo of this branch`) that creates a job and opens its panel | Native entry plus per-job state | More work |

Recommendation: **C, but ship B first.** Reason: the per-job thread is the product's core, and A is a bonus for Copilot users. Chat style in B: use VS Code look (codicons, `--vscode-*` colours, markdown rendering, progress and tool-call rows collapsed like the native Chat view).

Sessions:
- One job = one thread (`chat.jsonl` in the job folder). Reopen the job, the thread reloads.
- Each sub-agent run is a child session recorded in `agent-runs.jsonl` (agent, scene, tokens, result). Shown as collapsible rows in the thread, same as Kiro Crew shows handoffs.
- Context rebuild after reload: system prompt + `get_job` snapshot + last N turns. No hidden state in the model.
- Edits from the page (feedback, Ask AI) go to the request queue; the orchestrator pops them. The user does not have to type in chat for these.

Models (providers, pluggable, chosen in settings `directorsCut.model.*`):
1. `vscode.lm` (Copilot or any extension that registers a model). Zero-key.
2. Direct API: Anthropic, OpenAI, Bedrock. Keys in `SecretStorage`.
3. CLI agent bridge (Copilot CLI, Claude Code, Kiro CLI) as a subprocess. Later phase.
Per-role model override (cheap model for narration, strong model for Scene.tsx).

Tool safety: tool handlers re-check status gates (`_require_confirmed`, third-party URL gate) exactly like `mcp/server.py`. Confirm-type actions exist only as VS Code commands triggered from UI, never as tools.

## 6. UI mapping (VS Code native)

| Kiro Crew screen | VS Code surface |
|---|---|
| Home: job list, Setup card | Activity Bar "Director's Cut" view: TreeView `Jobs` (job > scenes, ThemeIcons for status). Welcome view with "New video" button when empty. `Setup` as a Walkthrough |
| New video form | Webview form in an editor tab, with a Quick Pick fast path (`Director's Cut: New Video from This Project`) |
| Job page, step tracker (Brief, Storyboard, Scenes, Final cut) | Editor-area webview panel. Step bar at top, each reached step clickable |
| Storyboard review (edit, reorder, Ask AI, Keep/Undo, confirm) | Custom editor for `storyboard.json` (undo/redo, dirty state, Git diff work for free) with a visual form view and a "Open as JSON" toggle. Keep/Undo uses the native diff editor between versions |
| Storyboard history, Go back to this | TreeView node "History" plus `vscode.diff` of two versions |
| Scene preview, Accept, Feedback, Rebuild, versions, narration edit | Scene panel: video/still preview, buttons, version dropdown. `Scene.tsx` opens in a real editor tab. Type errors go to the Problems panel |
| Crew chat tab | Chat tab in the job panel (option B) and `@director` (option A) |
| Third-party URL confirm | Modal `showWarningMessage` with the exact URL |
| Final cut progress, cancel | `withProgress` (Notification, cancellable) plus a progress row in the panel |
| Downloads | "Reveal in Explorer", "Open video", "Copy to workspace folder" |
| Pause, resume, cancel | Tree context menu and panel buttons |

Styling rules: only `--vscode-*` CSS variables, codicons, `@vscode-elements/elements` (the old Webview UI Toolkit is deprecated). No custom palette. Keyboard first: every action also a command in the Command Palette with a `directorsCut.` id. Webview a11y: focus order, `aria-live` region for build progress (carry over `LiveRegion`). Light, dark and high-contrast checked.

## 7. VS Code-only advantages to build in

- Workspace aware: "New video from this project" pre-fills the source with the open folder.
- Git aware: brief from a branch, a PR, a commit range ("demo what I changed since main"). `analyze_project` gets the diff, so the storyboard targets the new feature.
- Dev server: run via a VS Code Task or `launch.json` config the user picks, then record it with Playwright. Stop it after capture.
- Scene code in a real editor with IntelliSense and a live type check (existing `scene-builder` check, surfaced as Diagnostics).
- Videos saved beside the code (`docs/demo/`) if the user wants them committed.

## 8. Scene pipeline (reuse)

`remotion/` copies over unchanged (`render.mjs`, `bundle-scene.mjs`, `ensure-browser.mjs`, kit in `src/`). Setup downloads Remotion's browser and Playwright Chromium into `globalStorage` on first use, not into the VSIX. ffmpeg and piper are detected on PATH or set in settings. Setup check returns the same report as `GET /setup` today.

## 9. Settings and commands (draft)

Settings: `directorsCut.model.provider`, `.model.id`, `.model.roleOverrides`, `.jobsFolder`, `.voice.provider`, `.voice.piperPath`, `.ffmpegPath`, `.defaultDurationSeconds`, `.visualStyle`, `.brand.name/.color`.
Commands: New Video, New Video from This Project, New Video from Git Range, Open Job, Resume Job, Pause, Cancel, Confirm Storyboard, Accept Scene, Rebuild Scene, Make Final Cut, Reveal Output, Check Setup, Open Log (Output channel), Open Chat.

## 10. Phases (stop for your approval after each)

0. **Mockups.** Interactive widgets of: Jobs tree, job panel (4 steps), storyboard editor, scene panel, chat. You approve before any code.
1. **Spec.** Requirements, design, tasks as separate commits.
2. **Core port.** Schemas, store, jobs state machine, storyboard ops, safety, subtitles, tests ported from `tests/*.py`. No VS Code yet.
3. **Extension shell.** Activation, TreeView, New Video, job panel skeleton, Setup walkthrough.
4. **Agent runtime.** Provider interface, `vscode.lm` provider, tools, director and storyboard review end to end.
5. **Scenes.** Voiceover, capture, scene-builder, Remotion preview, accept/feedback/rebuild/versions.
6. **Final cut.** Render, progress, downloads, pause/resume/cancel, restart recovery.
7. **Polish.** Chat participant, git-aware briefs, diagnostics, a11y, themes, remote check.
8. **Package.** VSIX, Marketplace and Open VSX, CI, README.

One commit per task, per your usual rule.

## 11. Testing

- Core: Vitest, ported cases and fixtures from `tests/`.
- Tools: schema and gate tests (same as `test_mcp_server.py`).
- Orchestrator: fake model provider with scripted replies, so state-machine tests need no network.
- Extension: `@vscode/test-electron` for commands and TreeView.
- Webview: render tests like today's `render.test.mjs` (esbuild plus SSR), plus screenshots of each theme.
- E2E: one real render of `samples/storyboard.json`.

## 12. Risks

| Risk | Mitigation |
|---|---|
| Target IDE has no `vscode.lm` (Kiro IDE, Cursor, other forks) | Provider interface with direct API keys from day one |
| Scene.tsx quality depends on the model | Keep the existing skills text, the type-check loop and the "build one scene at a time" rule |
| Heavy installs (Chromium ~150 MB) | Lazy install with progress, clear setup status |
| Webview CSP and local media | `asWebviewUri`, `localResourceRoots` limited to the job folder |
| Remote/WSL/Codespaces | Extension runs on the workspace side; webview media via the resource server. Test in phase 7 |
| Large Python port | Port core first, run the same fixtures on both sides to compare output |

## 13. Decisions (from review, 2026-12-17)

| # | Decision |
|---|---|
| 1 | Runs inside VS Code. Chat uses the native Chat view through an `@director` chat participant, with the same job thread mirrored in the job panel. Models: whatever the Chat model picker offers. Copilot is not required for models: own-key and local models are added through VS Code's language model provider API (Manage Models), and the extension also registers its own provider for Anthropic, OpenAI, Azure, Bedrock, OpenRouter and Ollama so they appear in the same picker. |
| 2 | TypeScript. Heavy work already runs in child processes (Remotion, Chromium, ffmpeg, piper), so Rust adds nothing. Revisit Rust only if profiling shows a hot spot, and then as a small native helper binary, not the extension. |
| 3 | Per-job thread plus `@director`: yes, same experience. Source of truth for the transcript is `chat.jsonl` in the job folder. |
| 4 | Jobs live in the project folder. |
| 5 | Folder `.director-cut/`, configurable through `director-cut.yaml` at the project root (JSON-schema validated, completion in the editor). `.director-cut/.gitignore` is created, keeping config and storyboards and ignoring media and auth. |
| 6 | Personal use first, then share with colleagues (VSIX file), Marketplace last. So: no Marketplace polish until the final phase, but config in the repo and setup checks matter early. |
| 7 | Run the app either way: start it from a VS Code Task or launch config, or use a URL you already run. Login walls: a visible Chromium window opens, the user signs in, the session is saved to `.director-cut/auth/` (gitignored) and reused by Playwright. |
| 8 | Remote/WSL/Codespaces: out of scope. |
| 9 | Voice: Piper (local) and cloud (OpenAI, ElevenLabs) both, plus captions only. |
| 10 | Reuse `remotion/`, skills and agent prompts, with Kiro Crew names removed. |
| 11 | Name stays "Director's Cut". |
| 12 | Phase 0 is mockups. File: `docs/mockups/index.html`. No code until approved. |

### Still open after these answers

- Which agent mode do you want the chat to run in: our own loop (the extension calls the picked model itself) or VS Code's agent mode (Copilot Chat drives, our tools are called as language model tools)? Recommendation: our own loop for build work, because it needs fixed order and gates; VS Code agent mode can still call the same tools.
- Whether the Chat view needs Copilot Chat installed. The native Chat view comes with VS Code, but some features depend on the Copilot extension. To be checked against your VS Code version in the spec phase.
- Minimum VS Code version (language model provider API is recent).
## 14. Model requirement: Copilot at work, own provider for personal

Requirement (user, 2026-12-17): at work use Copilot models. For personal use, other models connected to the VS Code Chat view through an external provider (Manage Language Models, bring your own key, or an extension-provided provider). The extension must work with both, with no Copilot-only code path.

Design rules:
- Never hard-code `vendor: 'copilot'`. Use the model the user picked in the Chat picker (`request.model` in the `@director` handler). For panel buttons, remember the last model used by `@director`, with a Quick Pick when none is known.
- Model discovery uses `vscode.lm.selectChatModels()` with no vendor filter, so any provider in the picker is listed.
- Check `capabilities.toolCalling` of the chosen model before a build. If false, show a clear message and offer another model.
- No system messages in the VS Code model API: instructions go in as the first user message.
- Handle consent, quota and "BYOK disabled by policy" errors (`LanguageModelError`) with a readable message.
- Work vs personal: use VS Code Profiles (one profile with Copilot, one with the external provider). The extension stores nothing model-specific in the project, so `director-cut.yaml` is the same for both.
- Own provider (Anthropic, OpenAI, OpenRouter, Ollama) via `registerLanguageModelChatProvider` stays as a fallback, only if the spike below fails.

Spike (first task of the spec, before any other code): a 50-line test extension, run with (a) a Copilot model and (b) a BYOK model from Manage Language Models. Confirm for each: it is visible to `selectChatModels`, it arrives as `request.model` in a chat participant, and tool calling works through `sendRequest`. The outcome decides if the fallback provider is needed.
### Spike results (2026-12-17, VS Code 1.151.0)

| Model picked | vendor | Visible (Q1) | Arrives as request.model (Q2) | Tool calls (Q3) |
|---|---|---|---|---|
| DeepSeek-V4.1-Flash via copilot-llm-gateway | copilot-llm-gateway | yes | yes | pass |
| Copilot Auto (free plan) | copilot / auto | yes | yes | pass, but only if the tool-result message also has a text part |
| Nemotron 3.5 via NVIDIA NIM | nvidia-nim | yes | yes | pass |

Conclusions:
- Copilot and external-provider models take the same code path. No own provider is needed for these. Not yet tested: AWS Bedrock itself (the other providers use the same API, so the risk is low; test it when convenient).
- Rule for the agent loop: every follow-up user message that carries a tool result also carries a short text part. Auto mode refuses a request with no text to route on.
- Model vendor and id are not stable across providers. Never match on them. Use `request.model` and `capabilities.toolCalling`.