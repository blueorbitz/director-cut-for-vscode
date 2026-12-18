# Design: Director's Cut for VS Code

Status: APPROVED with the changes in section 16. Phase 2 of 3 (requirements approved, tasks next).
Traces to `requirements.md` (R1 to R23). Behaviour reference: Kiro Crew app v0.4.0 at `C:\Users\PakWai\Documents\JsWorkspace\director-cut`. UI reference: `docs/mockups/index.html`.

## 1. Principles

1. **Code runs the pipeline, the model writes the content.** The order of work, the gates and all state live in TypeScript. Models are called for storyboard, narration and `Scene.tsx` only.
2. **Core has no `vscode` import.** Everything testable sits in `src/core` and `src/agent`; the VS Code layer is a thin shell.
3. **Files are the database.** Job state is JSON on disk in the project. A reload loses nothing.
4. **No polling, no hidden state.** State changes are events. The model gets a state snapshot each turn.
5. **Heavy work in child processes.** The extension host never renders, records, encodes or type-checks.
6. **Same model path for every provider.** Always `request.model` or a Quick Pick over `selectChatModels()`. Never match on vendor or id.
7. **Reuse what works.** Remotion kit, Stageshow kit, skills and prompts copy over from Kiro Crew.

## 2. Architecture

```
+----------------------------- VS Code window ------------------------------+
|  Extension host (Node, one process)                                       |
|                                                                           |
|  ui/        Jobs tree | Job panel (webview) | Storyboard editor | status   |
|             chat participant @director | commands | diagnostics | walkthr |
|     |                                                                     |
|  app/       JobService (facade): create, confirm, accept, pause, ...      |
|     |        EventBus (typed events to UI)                                |
|  agent/     Orchestrator -> AgentRunner -> ModelClient (vscode.lm adapter)|
|     |        ToolRegistry (actor-gated), ContextBuilder, Redactor         |
|  core/      schemas, JobStore, status machine, storyboard ops,            |
|     |        subtitles, safety, config, request queue (no vscode import)  |
|  infra/     ProcessRunner, RuntimeInstaller, AppRunner, AuthSession      |
+-----|---------------------------------------------------------------------+
      | spawn (argument arrays, abortable, JSON-lines progress)
      v
 child processes:  node remotion/render.mjs | bundle-scene.mjs | tsc
                   node playwright helper (capture.mjs, auth.mjs)
                   ffmpeg/ffprobe | piper | (cloud TTS via fetch in host)
```

Layer rules: `core` imports nothing above it. `agent` imports `core` only. `app` imports `core`, `agent`, `infra`. `ui` imports `app` only. Enforced by an eslint import-boundary rule (R22.7).

### 2.1 Runtime payload (project level)

The VSIX carries source only: `remotion/src`, `remotion/*.mjs`, `remotion/package.json` and its lockfile, prompts, skills, schemas, webview bundle. Heavy dependencies install on first need into the **project**, at `<folder>/runtime/` (default `.director-cut/runtime/`, set by `runtime.folder` in `director-cut.yaml`). Nothing is written to a global location.

| Item | Where | How | Size |
|---|---|---|---|
| Remotion packages | `runtime/node_modules` | `npm ci` with the bundled lockfile | about 200 MB |
| Remotion browser | `runtime/node_modules/.remotion` | `ensure-browser.mjs` | included above |
| Playwright + Chromium | `runtime/browsers` | `npm i playwright`, then `playwright install chromium` with `PLAYWRIGHT_BROWSERS_PATH=runtime/browsers` | about 150 MB |
| Piper binary + voice | `runtime/piper` | download on request, checksum verified | about 60 MB |
| npm cache | `runtime/.npm-cache` | `npm_config_cache` is pointed here, so npm's global cache is not touched | grows with installs |

What stays outside the project, because it is not ours to install: Node.js (required on PATH), optional ffmpeg and ffprobe (path in settings, or `runtime.downloadFfmpeg: true` fetches a static build into `runtime/ffmpeg`), and the extension's own files in VS Code's extensions folder.

Rules:
- `<folder>/.gitignore` ignores `runtime/` (R2.6).
- `RuntimeInstaller` writes `runtime/runtime.json` (extension version, lockfile hash, package versions). It reinstalls when the lockfile hash changes, and `check()` compares it for R1.3. It is idempotent.
- Cost: each project holds its own copy, about 400 MB. `director-cut.yaml` can point `runtime.folder` at a shared folder (for example one outside any repo) if disk use matters more than isolation. `Director's Cut: Remove Runtime` deletes the folder.
- Windows path length: setup warns when the project path is longer than 100 characters (deep `node_modules` can hit MAX_PATH) and explains how to turn on long paths or shorten it.
- Search and file watching: setup offers to add `.director-cut/runtime` to `files.watcherExclude` and `search.exclude` in `.vscode/settings.json`. It asks first and never changes settings silently.
- Installing runs package install scripts, so it is blocked in an untrusted workspace (R18.7) and starts only after the user clicks Install.
- VSIX install needs no network (R23.1). The first setup in a project does.

## 3. Repository layout

```
director-cut-vsc/
  package.json  tsconfig.json  esbuild.mjs  eslint.config.mjs  vitest.config.ts
  director-cut.schema.json            JSON schema for director-cut.yaml
  src/
    extension.ts                      activate/deactivate, wiring only
    core/      schemas.ts ids.ts jobStore.ts statusMachine.ts storyboardOps.ts
               requestQueue.ts subtitles.ts safety.ts redact.ts config.ts
               paths.ts clock.ts
    agent/     modelClient.ts runner.ts tools/*.ts toolRegistry.ts
               contextBuilder.ts roles.ts orchestrator.ts prompts/*.md
    app/       jobService.ts eventBus.ts chatThread.ts setupCheck.ts
    infra/     processRunner.ts runtimeInstaller.ts appRunner.ts authSession.ts
               piper.ts cloudTts.ts typecheck.ts remotionRun.ts capture.ts
    ui/        extension-side: jobsTree.ts jobPanel.ts storyboardEditor.ts
               chatParticipant.ts statusBar.ts diagnostics.ts commands.ts
               walkthrough/ configLoader.ts
  webview/                            React app for job panel + storyboard editor
    src/ index.tsx App.tsx views/{Brief,Storyboard,Scenes,Final,Chat}.tsx
         components/ lib/protocol.ts
  remotion/                           copied from Kiro Crew (kit, stageshow, render)
  skills/                             storyboarding, capture, voiceover, scene-builder, stageshow
  test/  unit/ integration/ e2e/ fixtures/
  docs/  .kiro/specs/
```

Build: esbuild bundles `src/extension.ts` (CJS, `vscode` external) and `webview/src/index.tsx` (ESM, browser). `tsc --noEmit` for types. Vitest for unit. `@vscode/test-electron` for integration. `vsce package` for the VSIX. Strict TypeScript, no `any` in `core`.

## 4. Domain model (core)

Compatible with Kiro Crew's v2 schema so jobs copy between apps (R19.2). On-disk scene kind names stay `faux`, `record`, `card`; the UI label for `faux` is "Staged". Job statuses and scene statuses are exactly Kiro Crew's v2 sets.

```ts
type JobStatus = 'draft'|'awaiting_confirmation'|'understanding'|'storyboard_review'
  |'building'|'paused'|'scenes_review'|'rendering'|'done'|'failed'|'cancelled';
type SceneStatus = 'pending'|'building'|'ready'|'accepted'|'failed';
type SceneKind = 'record'|'faux'|'card';
type Actor = 'ui' | 'agent' | 'orchestrator';   // who is asking

interface Brief { text; source: {type:'folder'|'url'|'gitRange'|'none'; value:string; range?:string};
  look:'auto'|'real'|'faux'|'explainer'; lengthSeconds:number; audience; tone;
  brand:{name;color;logo?}; run?:RunSpec; authSite?:string; voice?:VoiceSpec }
interface Scene { id; title; kind:SceneKind; seconds; narration; actions?:Step[]; notes?:string;
  roadmap?:boolean }                                   // roadmap = labelled vision scene (R7.6)
interface Storyboard { version:number; scenes:Scene[]; by:'user'|'crew'; at:string; summary:string }
interface JobState { schema:2; id; title; status; brief; storyboardVersion; scenes:Record<id,
  {status; version:number; acceptedVersion?:number; error?:string}>; confirmedAt?; thirdPartyOk:string[];
  lastStep:'brief'|'storyboard'|'scenes'|'final'; owner?:{pid:number; sessionId:string} }
interface Request { id; type:'ai'|'feedback'|'rebuild'|'narration'; sceneId?; text; storyboardVersion; at }
```

Validation: hand-written validators (as in Kiro Crew `schemas.py`) throwing `SchemaError` with a path. Limits: 3 to 12 scenes, 15 to 600 seconds, default from config else 60.

### 4.1 Job status machine

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> awaiting_confirmation: third-party URL found
  draft --> understanding: brief saved
  awaiting_confirmation --> understanding: user allows (ui)
  understanding --> storyboard_review: save_storyboard (agent)
  storyboard_review --> building: confirm (ui)
  building --> paused: pause (ui)
  paused --> building: resume (ui)
  building --> scenes_review: all scenes ready or failed
  scenes_review --> building: feedback / rebuild / storyboard edit
  scenes_review --> rendering: make final cut (ui, all accepted)
  rendering --> done: render ok
  rendering --> scenes_review: render failed or cancelled
  storyboard_review --> understanding: brief edited
  scenes_review --> storyboard_review: unconfirm to edit (ui)
  building --> cancelled: cancel (ui)
  paused --> cancelled: cancel (ui)
  understanding --> failed
  building --> failed
  done --> scenes_review: reopen
```

`statusMachine.ts` is one table: `{from, to, actors:Actor[], guard?}`. `JobStore.transition(id, to, actor)` rejects a transition whose actor is not allowed. The gates of R14 are the rows with `actors:['ui']` only. A unit test walks every row and asserts `agent` is rejected for each ui-only row (R22.3).

"Interrupted" (R19.3) is derived, not stored: status in {understanding, building, rendering} and `owner` lock is stale (pid dead or session id differs). The UI shows a Resume action.

## 5. JobStore

- Path resolution: `<workspace>/<config.folder>/jobs/<id>/`. All paths go through `paths.ts` which rejects anything resolving outside the job folder (R4.3, R20).
- Write: `writeAtomic(path, data)` = write `*.tmp` in the same folder, fsync, rename. Windows rename over an existing file is retried 3 times with short delay.
- One in-process mutex per job serializes read-modify-write of `state.json`.
- `owner` lock: `state.json.owner` set when the orchestrator starts, cleared on clean stop.
- Storyboard versions: `storyboard.versions/<n>.json`, `storyboard.json` always equals the newest. `saveStoryboard(sb, by, summary)` allocates the next number and writes both.
- Scene versions: `scenes/<id>/v<n>/` is immutable once `ready`. A rebuild writes `v<n+1>` into a `.building` temp folder, then renames (R19.4).
- External edits: a `FileSystemWatcher` on the job folder emits `jobChanged`. The store reloads, validates, and on failure marks the job `invalid` in the UI with the error (R19.5). Our own writes are tagged to avoid echo.
- Chat and runs: `chat.jsonl` and `agent-runs.jsonl` are append-only JSON lines.
- Delete: `workspace.fs.delete(uri, {recursive:true, useTrash:true})` after a modal confirm (R18.8).

## 6. Orchestrator (R9, R10, R19)

```ts
class Orchestrator {
  start(jobId): void            // idempotent; no-op if already running
  pause(jobId) / resume / cancel
}
```

One `Run` per job, holding an `AbortController`. Loop:

```
runJob(job):
  acquire owner lock
  while true:
    if abort: break
    req = queue.peek(job)                       // ai|feedback|rebuild|narration
    if req: handle(req); continue               // between scenes only (R10.6)
    scene = firstScene(status in [pending, failed&&retryRequested])
    if !scene: break
    if paused: wait for resume event
    buildScene(scene)
  if all ready/failed: transition(scenes_review)
  release lock
```

`buildScene(scene)`:
1. `setSceneStatus(building)`.
2. If `kind==='record'`: `capture(scene)` (section 9.1).
3. `voiceover(scene)`: AgentRunner role `voiceover` writes narration; `synthesize` makes `voice.wav` and `cues.json`; or captions only (R10.3).
4. `sceneBuilder(scene)`: AgentRunner role `scene-builder` produces `Scene.tsx`. After each write the orchestrator runs `typecheck`; errors go back to the model as a tool result (max 3 rounds, R10.4). Secret scan on the file (R20.1).
5. `bundle` the scene, render `still.png`. Mark `ready`, or `failed` with the error.

Request handling:

| Request | Steps |
|---|---|
| `ai` | role `director` with `edit_storyboard`; new storyboard version; diff scenes by content hash; reset only changed scenes to `pending` (R9.3); emit `storyboardChangedByCrew` for the Keep or Undo card |
| `feedback` | if wording changed: voiceover then scene-builder; else scene-builder only; new scene version |
| `rebuild` | scene-builder (and capture if `record` and the clip is missing) |
| `narration` | voiceover then scene-builder |

Pause takes effect after the current scene. Cancel calls `abort()`: the model request is cancelled via its token, `ProcessRunner` kills the child process tree, `AppRunner` stops the started app. A test asserts everything is stopped within 5 seconds (R10.7), using fake processes.

Start building (R9.2): on `confirm` the `JobService` calls `orchestrator.start`. The UI also shows `Start building` whenever status is `building` and no run is live (covers a crash or reload). That is the fix for Kiro Crew's missing-start bug.

Understanding phase: `JobService.createJob` runs `analyze` (deterministic, no model) then the `director` role to produce the first storyboard.

## 7. Agent runtime (R15, R16)

### 7.1 ModelClient

```ts
interface ChatModel { id; vendor; name; maxInputTokens; toolCalling: boolean; raw: unknown }
interface ModelClient {
  list(): Promise<ChatModel[]>                        // selectChatModels() with no filter
  send(model: ChatModel, messages: Msg[], tools: ToolSpec[], token: CancellationToken):
       AsyncIterable<{type:'text',value}|{type:'toolCall',id,name,input}>
}
```

`VsCodeModelClient` adapts `vscode.lm`. A `FakeModelClient` (scripted replies) is used in tests. Nothing in `agent/` imports `vscode` except that adapter file.

Model selection (R16.1): `ModelPicker.current(source)`:
1. If the call came from `@director`, use `request.model` and remember it in `workspaceState`.
2. Else use the remembered model if still listed.
3. Else Quick Pick over `list()` (shows name, vendor, tool-calling flag), remember the choice.
Per-role override from settings is resolved by model `id` plus `vendor` stored together; if not found, fall back to the current model and warn once (R16.6).

Capability check (R16.3): before `start`, `model.toolCalling` must be true, else a message with "Pick another model".

Message rules (from the spike):
- No system role: the role prompt is the first `User` message.
- A follow-up that carries tool results is one `User` message with `[ToolResultPart..., TextPart('Tool results above. Continue.')]`.
- The assistant tool-call message is replayed as `Assistant([ToolCallPart])` before it.

Errors: `LanguageModelError` mapped to `ModelError{kind: consent|quota|provider|policy|cancelled|unknown, message}`. Retry with exponential backoff (1s, 2s, 4s, max 3) only on `provider` kind. Others surface to the user at once (R16.7).

Token budget (R16.10): `ContextBuilder` counts with `model.countTokens` when available, else chars/4. Priority when trimming: role prompt, task, job snapshot, current scene files, recent chat, older chat, extra files. Never trim the prompt or task.

### 7.2 AgentRunner

```ts
runner.run({role, task, jobId, sceneId?, model, signal}): Promise<RunResult>
```

Loop (bounded by `maxSteps`, default 25):
```
messages = [User(rolePrompt + skills + snapshot + task)]
repeat:
  stream = client.send(model, messages, tools(role), token)
  collect text + toolCalls
  if no toolCalls: return text
  for each call: result = registry.invoke(name, input, {actor:'agent', role, jobId})
  messages += Assistant(toolCalls); messages += User(results + text part)
```
Every run appends to `agent-runs.jsonl` (role, scene, model, steps, tokens if known, result, context file list for R20.2) and emits events for the chat thread rows.

### 7.3 Roles and tools

| Role | Does | Tools it may call |
|---|---|---|
| director | storyboard from brief and source; apply edits | `get_job`, `analyze_project`, `explore_url`, `read_file`, `list_files`, `save_storyboard`, `edit_storyboard` |
| capture | plan and run a recording | `get_job`, `capture_scene`, `read_file` |
| voiceover | narration text, audio, cues | `get_job`, `synthesize_scene`, `read_file` |
| scene-builder | `Scene.tsx` | `get_job`, `read_file`, `list_files`, `write_scene`, `list_artifacts` |
| chat (Q and A in the thread) | answer status questions, queue edits | `get_job`, `list_artifacts`, `queue_edit` |

Role prompts are the Kiro Crew prompts with Kiro Crew references removed. The `producer` role is deleted: its job is the orchestrator.

### 7.4 Tool registry and gates

```ts
registry.register({name, description, schema, roles:Role[], handler(input, ctx)})
registry.invoke(name, input, ctx)  // checks ctx.actor, role allow-list, schema, job status gate
```

Tools exposed to a model are only those whose `roles` include the current role. Gate actions are not tools at all and live only in `JobService` methods that take `actor:'ui'`. The same `JobService` methods are what commands call. `JobService` rejects calls whose actor is not `ui` for gate methods (defence in depth, R14.2).

Tools (new vs Kiro Crew `mcp/server.py` in bold): `get_job`, `analyze_project`, `explore_url`, `save_storyboard`, `edit_storyboard`, `capture_scene`, `synthesize_scene`, `write_scene`, `set_scene_status`, `list_artifacts`, `request_confirmation` (shows the third-party URL modal request; the user decides), **`read_file`**, **`list_files`** (workspace-confined, size-capped, redacted), **`queue_edit`** (chat role: adds an `ai` or `feedback` request).
`next_request` is no longer a tool: the orchestrator reads the queue.

`write_scene` refuses a `ready` scene unless the orchestrator reset it (as in Kiro Crew). `set_scene_status` is used by the orchestrator only; not given to models.

### 7.5 VS Code agent mode

Not exposed. The extension registers no `languageModelTools`, so Copilot agent mode cannot call into a job. The crew stays isolated and every action goes through `JobService` (decision from review, 2026-12-17).

## 8. Chat and sessions (R15)

### 8.1 Thread

- `chat.jsonl`: one line per entry `{id, at, kind:'user'|'assistant'|'run'|'note', text?, run?:{role,sceneId,status}}`.
- `ChatThread` (app layer) is the only writer. Both the panel Chat tab and `@director` read and append through it, so they always match.
- When a user message arrives from either surface: append, build a snapshot (`get_job` summary, scene statuses, pending requests, last 10 thread entries), run role `chat`, stream the reply to the originating surface and append the final reply to the thread.
- Edits typed in chat are turned into queue requests by the `chat` role through `queue_edit`; the orchestrator performs them (R15.6).

### 8.2 `@director` participant

- `package.json`: participant id `directorscut.director`, name `director`, commands `new`, `edit`, `feedback`, `status`, `help`.
- Handler: resolve job (R15.2), pick up `request.model`, call `ChatThread.say`, stream with `stream.markdown`, `stream.progress`, and `stream.button` (for Open job panel, Confirm in panel). Gate buttons open the panel at the right step, never perform the gate.
- Cancellation: `token` is passed through the runner.
- Chat history from VS Code (`context.history`) is ignored; the job thread is the source of truth, so the same job gives the same context from any surface.

### 8.3 Panel chat

A webview Chat tab drawn with codicons and VS Code colors. Streaming text, collapsible run rows, a send box, a model chip (current model, click to change), a Stop button. It works with no Copilot Chat installed, since it needs only `vscode.lm` models (R15.8).

## 9. Infrastructure

### 9.1 ProcessRunner

```ts
run({cmd, args[], cwd, env, signal, onLine}): Promise<{code, stdoutTail}>
```
Always `spawn` with an args array and `shell:false` (R20.5). Kills the process tree on abort (`taskkill /T /F` on Windows, process group on others). Parses JSON lines for progress (`{"progress":0.4,"label":"..."}`) from our own scripts. Output goes to the `Director's Cut` channel, redacted.

### 9.2 Capture (R10.2)

`capture.mjs` (runs in the runtime folder, uses Playwright): input JSON `{url, steps[], viewport, authState?, outDir}`; output `clip.webm` (converted to mp4 with ffmpeg if present), `still.png`, `events.json`. Masks from config (passwords, tokens) are applied before recording. The director's steps use `goto, click, type, scroll, wait` as in Kiro Crew. Typing into a password field is refused by the script (R6.4). If the page URL matches the login page while a session exists, the script exits with code 42 `LOGIN_REQUIRED`, and the orchestrator pauses with a Sign In prompt (R6.6).

### 9.3 AppRunner (R5)

| Mode | Start | Ready | Stop |
|---|---|---|---|
| `task` | `vscode.tasks.fetchTasks` find by label, `executeTask`, show in terminal | poll `readyWhen` (or base URL) every 500 ms up to timeout (default 60 s) | `TaskExecution.terminate()` |
| `launch` | `vscode.debug.startDebugging(folder, name)` | same | `vscode.debug.stopDebugging(session)` |
| `url` | nothing | one request | nothing |

This poll is only for app readiness and is not UI polling (R21.3). Only what the extension started is stopped. In an untrusted workspace none of these run (R18.7).

### 9.4 AuthSession (R6)

`auth.mjs` is a long-lived child: launches headed Chromium on the login URL, then waits for a JSON line `{"cmd":"save"}` on stdin. The command `Sign In to Site` starts it and shows a notification with button `I am signed in, save session`. On save it writes `context.storageState({path})` to `<folder>/auth/state.json` and exits. `Forget Session` deletes the file. The path is git-ignored by the generated `.gitignore`. The file content is never read into the extension host; only passed by path to `capture.mjs`.

### 9.5 Voice (R17)

`VoiceProvider` interface `{synthesize(text, opts): Promise<{wavPath, durationMs}>}` with `PiperProvider` (child process), `OpenAiTts`, `ElevenLabsTts` (HTTPS from the host, key from SecretStorage), and `NoVoice` (estimates duration from word count, captions only). Cues come from sentence timing (as in Kiro Crew `voiceover.py` and `subtitles.py`). `Preview voice` plays a fixed sample.

### 9.6 Typecheck, bundle, render

- `typecheck.ts`: `tsc --noEmit` child against the scene folder with the kit's types; parses output to diagnostics `{file,line,col,message}`.
- `bundle-scene.mjs`: esbuild to `scene.bundle.mjs` and still render via Remotion.
- `render.mjs`: final cut; emits JSON progress lines; honors abort.
- Concurrency (R21.4): a `Semaphore(1)` for render and one for browser recordings.

## 10. VS Code UI

### 10.1 Contributions (`package.json`)

| Area | Contribution |
|---|---|
| Activity Bar | `viewsContainers.activitybar` `directorscut`; views `directorscut.jobs` (tree) and a welcome view |
| Custom editor | `customEditors` viewType `directorscut.storyboard`, selector `**/storyboard.json`, `priority: "option"`; we open it with `vscode.openWith`. Default JSON editor stays available |
| Webview panel | `directorscut.jobPanel`, created with `createWebviewPanel`, one per job, `retainContextWhenHidden:false`, state restored from host |
| Commands | `directorsCut.newVideo`, `.newVideoFromProject`, `.newVideoFromGitRange`, `.openJob`, `.resume`, `.pause`, `.cancel`, `.confirmStoryboard`, `.acceptScene`, `.rebuildScene`, `.makeFinalCut`, `.revealOutput`, `.checkSetup`, `.createConfig`, `.signIn`, `.forgetSession`, `.openChat`, `.deleteJob`, `.showLog` |
| Menus | `view/title` (new, refresh), `view/item/context` (pause, resume, cancel, reveal, delete), `explorer/context` (folder), `scm/title` (branch) with `when` clauses |
| Chat | `chatParticipants` (section 8.2) |
| Config | `directorsCut.model.roleOverrides`, `.voice.piperPath`, `.ffmpegPath`, `.ffprobePath`, `.logLevel` |
| Commands (extra) | `directorsCut.removeRuntime` |
| Walkthrough | `walkthroughs` with steps: check setup, create config, pick a model, make a first video |
| Capabilities | `untrustedWorkspaces: {supported:"limited"}`; read-only features work in untrusted workspaces |
| Activation | `onView:directorscut.jobs`, `onCommand:*` (implicit), `onChatParticipant`, `workspaceContains:director-cut.yaml` |

### 10.2 Jobs tree

`TreeDataProvider` with node kinds: `job`, `step` (Storyboard, Scenes, Output, History), `scene`, `version`. Icons: `ThemeIcon` ids (`pass`, `sync~spin`, `circle-outline`, `error`, `warning`). `description` shows status text. Refresh on `EventBus` events only. Lazy children (R21.2). Clicking a node opens the job panel at the step.

### 10.3 Job panel and storyboard editor (webview)

One React app, two entry modes (`panel`, `storyboard`). It uses `@vscode-elements/elements` web components and codicons, themed by `--vscode-*` variables only (R18.3). CSP: `default-src 'none'; img-src ${cspSource} data:; media-src ${cspSource}; style-src ${cspSource}; script-src 'nonce-...'; font-src ${cspSource}`. `localResourceRoots`: the job folder and the extension `dist/webview` folder.

Protocol (`webview/src/lib/protocol.ts`, shared types, zod-validated on the host side):

```
host -> view   {t:'state', job:JobView, step, requests, run:{live,paused,sceneId?,progress?}}
               {t:'chat', entries:[...]} {t:'chatDelta', id, text} {t:'storyboardChanged', by:'crew', diff}
view -> host   {t:'ready'} {t:'setStep', step} {t:'saveBrief', brief}
               {t:'saveStoryboard', scenes} {t:'askAi', sceneId?, text}
               {t:'keep'|'undo'} {t:'confirm'} {t:'accept', sceneId} {t:'feedback', sceneId, text}
               {t:'rebuild', sceneId} {t:'editNarration', sceneId, text} {t:'pause'|'resume'|'cancel'}
               {t:'finalCut'} {t:'chatSend', text} {t:'openFile', path} {t:'refresh'}
```

The host validates every inbound message (type, ids belong to the job) and applies `actor:'ui'`. Gate messages (`confirm`, `accept`, `finalCut`, `pause`, `resume`, `cancel`) are accepted only from a webview the extension created, which is the only source of `ui`.

Step bar enabled rules: a step button is enabled once reached (R13.1). Final cut enabled when all accepted. Storyboard edits locked while `rendering` (R12.5).

Scene preview: `<video>` with a `<track>` of cues for captions, source `asWebviewUri` of `clip.mp4` or a rendered preview mp4; for `faux` scenes a short preview mp4 rendered by Remotion at low quality when the scene becomes ready (so no Remotion Player is needed in the webview).

Live region: a visually hidden `aria-live="polite"` element receives short progress messages.

Storyboard editor: a `CustomTextEditorProvider` backed by the real `storyboard.json` document. Edits in the form apply a `WorkspaceEdit` to the document (so undo, redo, dirty and Git diff are native). It also emits the storyboard validation errors as diagnostics. Keep or Undo card compares the last two versions with `vscode.diff` on request.

### 10.4 Diagnostics, status bar, logs

- `DiagnosticCollection('directorscut')`: config errors (R2.5), scene type errors (R11.5).
- Status bar item: current job and run state, plus model name (R16.8). Click opens the job.
- `LogOutputChannel` named `Director's Cut` with levels; all text passes through `redact`.

### 10.5 Config loading (R2)

`director-cut.yaml` parsed with `yaml`, validated by hand-written validator that mirrors `director-cut.schema.json` (one source: the schema is generated from the TS types in a build script and checked by a test). Errors become diagnostics with line and column from the YAML AST. `contributes.yamlValidation` associates the schema with `director-cut.yaml`, so completion and hover appear if a YAML extension is installed; our own validation does not depend on it. Config changes are watched; jobs started use a frozen copy.

```yaml
folder: .director-cut
defaults: { lengthSeconds: 60, look: auto, audience: "", tone: "" }
brand: { name: "", color: "#2563eb", logo: "" }
run: { mode: task|launch|url, task: "", launch: "", url: "", readyWhen: "", timeoutSeconds: 60 }
auth: { enabled: false, site: "", storage: ".director-cut/auth/state.json" }
voice: { provider: piper|openai|elevenlabs|none, piper: { model: "" } }
output: { copyFinalTo: "" }
runtime: { folder: .director-cut/runtime, downloadFfmpeg: false }
git: { ignore: [media, auth] }
```

## 11. Security (R20, R14, R18.7)

- `redact.ts`: patterns for common key shapes (AWS, GitHub, OpenAI style `sk-`, JWT, bearer headers, `password=`, private keys) plus every value from `.env*` files and any secret the user stored; applied to model input, job files, logs, narration, scene code. Unit tested with a corpus.
- Path confinement: one `resolveInside(root, rel)` used everywhere, rejecting `..`, absolute paths and symlinks escaping the root (`fs.realpath` check).
- Context log: each run records the exact file list sent (R20.2); a command `Show what was sent` opens it.
- Workspace Trust: `if (!vscode.workspace.isTrusted)` gate in `AppRunner`, `analyze`, and any script execution. Read-only browsing of existing jobs still works.
- Webview: CSP above; message validation; no `eval`; no remote content.
- Generated `Scene.tsx` runs only in the Remotion bundler child process with a timeout. It is scanned for `fetch(`, `XMLHttpRequest`, `import(` of non-allowlisted modules, and `process.` use, and fails the scene on a hit.
- Runtime install: blocked in untrusted workspaces; package scripts run only after the user clicks Install.
- Secrets: SecretStorage for cloud TTS keys. The auth state file is a secret (git-ignored, excluded from context, masked in logs).
- Outbound: only to the picked model's provider (through VS Code), the chosen TTS provider, the user's URLs, and package downloads during setup.

## 12. Error handling

| Failure | Behaviour |
|---|---|
| No model or no tool calling | Block start, explain, offer Pick Model |
| Model error (consent, quota, policy) | Pause the run at the scene boundary, show message, Resume after user fixes |
| Provider transient error | Backoff retry, then pause |
| `Scene.tsx` fails type check 3 times | Scene `failed` with error and a Rebuild button |
| App not ready | Offer to switch affected scenes to `faux` |
| Login required | Pause, Sign In prompt |
| Child process crash | Scene `failed` with last 20 log lines, redacted |
| Invalid job file | Job shown as invalid with the schema error, no crash |
| VS Code closes mid-build | Job shows `interrupted`, Resume continues at first unfinished scene |
| Disk full or permission | Surface error, never leave a half-written file (atomic write) |

## 13. Testing (R22)

| Layer | Tests |
|---|---|
| core | Vitest: schemas, store (temp dirs), status table, storyboard ops, subtitles, redact corpus, path confinement. Cases ported from Kiro Crew `tests/test_*.py` |
| gates | One test per ui-only transition and per gate method: actor `agent` is rejected; tool lists contain no gate |
| agent | `FakeModelClient` scripts: tool-call loop, retry on type error, token trimming, "tool result carries text part", per-role tool allow-list |
| orchestrator | Fake client plus fake `ProcessRunner`: order of steps, pause, cancel under 5 s, resume after simulated crash, request handling |
| infra | ProcessRunner kill-tree test; AppRunner with a tiny HTTP server |
| extension | `@vscode/test-electron`: commands registered, tree content, config diagnostics, custom editor opens |
| webview | esbuild + SSR render tests, protocol validation tests, screenshots in light, dark, high contrast |
| e2e | `samples/storyboard.json` renders a real `final.mp4` (skipped without runtime) |
| model smoke | Manual script based on the spike: lists models, runs the tool test (not in CI: R16 and the VS Code docs say not to use real models in tests) |

## 14. Traceability

| Req | Design section |
|---|---|
| R1 | 2.1, 10.1 (walkthrough), `setupCheck.ts` |
| R2 | 10.5 |
| R3 | 10.1 (commands, menus), 6 |
| R4 | 11, 7.4 (`analyze_project`, `explore_url`, `request_confirmation`) |
| R5 | 9.3 |
| R6 | 9.2, 9.4 |
| R7, R8 | 5, 6 (requests), 10.3 |
| R9, R10 | 6 |
| R11 | 10.3, 10.4 |
| R12 | 9.6, 10.3 |
| R13 | 10.3 |
| R14 | 4.1, 7.4, 10.3 |
| R15 | 8 |
| R16 | 7.1 |
| R17 | 9.5 |
| R18 | 10 |
| R19 | 4.1, 5, 6 |
| R20 | 11 |
| R21 | 9.1, 9.6, 10.2 |
| R22 | 13 |
| R23 | 2.1, 3 |

## 15. Decisions and risks

| Decision | Why | Risk and answer |
|---|---|---|
| Orchestrator in code, no producer agent | Fixed order, resumable, cheaper, no handoff bugs | Less flexible. The `chat` role and request queue cover user-directed changes |
| Own chat tab plus `@director` over one thread file | Same experience as Kiro Crew, works without Copilot Chat | Two UIs to build. Panel chat is small |
| Low-quality preview mp4 per scene instead of Remotion Player in the webview (approved) | Smaller webview, same look as the final | Extra render per scene. Low quality and short |
| No agent mode tools (approved) | Isolated, full control | Cannot say "make a demo" in Copilot agent mode. Use `@director` |
| Install heavy runtime on first use, inside the project (`.director-cut/runtime`) | Small VSIX, no global pollution, same setup for colleagues | About 400 MB per project, and the first run needs network. `runtime.folder` can share one copy |
| Storyboard as custom editor over the real file | Native undo, dirty, Git | More code than a plain webview. Worth it for the native feel |
| Hand-written validators | No runtime dependency, same as Kiro Crew | Schema drift. A test compares with the generated JSON schema |
| Keep `faux` on disk, "Staged" in UI | Jobs stay portable to Kiro Crew | Naming gap. Documented |
| Model failures pause, not fail | User may just need to switch model | None |

## 16. Resolved in review (2026-12-17)

1. Scene preview: low-quality preview video per scene. Approved.
2. YAML help: no dependency on a YAML extension. Own validation only.
3. Agent mode tools: dropped from v1.
4. Heavy runtime: installed at project level under `.director-cut/runtime`, not in global storage.

## 17. Change after review (2026-12-18)

Scene preview is full size (scale 1, CRF 20), not low quality. The player has an expand button: it opens the scene in its own editor tab with the sidebars hidden, an Actual size (1:1) view and a Full screen button (window full screen, F11). The webview's own video full screen is turned off because VS Code webviews do not allow it. Older half-size previews are rendered again once, on first expand.
