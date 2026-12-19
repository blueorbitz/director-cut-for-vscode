# When the `.director-cut` folder is made

A project that never uses Director's Cut must never get a `.director-cut` folder. This is what makes the folder (the name is the default of the `folder` setting in `director-cut.yaml`), found by reading `src/` on 2026-12-19.

| Where | What it writes | Can it run before the user does anything? | Now |
|---|---|---|---|
| `src/ui/composition.ts` `buildStack` calling `refreshGitignores` (`src/ui/rootGitignore.ts`) | Made the data folder with `mkdir`, wrote its `.gitignore`, and wrote a managed block into the project's own `.gitignore` | **Yes.** It ran on every start of a trusted workspace, so every project got the folder just by being opened | Runs at start only when the data folder already exists. Otherwise it waits for the first job or runtime install (the two rows below) |
| `src/core/jobStore.ts` `create()` | `jobs/` and the job folder | No. A job is created from New video or Start, or by the chat participant `/new` | Calls `beforeCreate` first, which makes the folder and the `.gitignore` files (`prepareData` in `composition.ts`) |
| `src/infra/runtimeInstaller.ts` `claimRoot()` | The runtime folder (`.director-cut/runtime` by default), its marker, `tmp/`, Piper | No. It runs from the Setup view's Install buttons | Calls `beforeWrite` first, which is the same `prepareData` |
| `src/ui/composition.ts` frozen config (`config.frozen.json`) | A file inside the new job folder | No. It follows a job being created | Unchanged: the folder exists by then |
| Job runs: `src/core/jobStore.ts` scene folders, `src/infra/sceneTools.ts` `tmp/`, `src/infra/capture.ts`, voice providers, `finalCut.ts` `out/` | Files inside an existing job or the runtime | No. They need a job, so the folder already exists | Unchanged |
| `src/infra/authSession.ts` sign-in (`auth/state.json`) | The saved browser session | No. It runs from a job that needs a login | Unchanged: a job exists by then |
| `src/ui/configHost.ts` `createConfig()` | `director-cut.yaml` in the project root, not the data folder | No. It runs from the command "Create director-cut.yaml" | Unchanged |

Read-only at start-up, and never writing: the jobs tree (`src/ui/jobsTree.ts`), the status bar, the setup check (`src/infra/setupCheck.ts`), the storyboard watcher (`src/ui/storyboardSync.ts`, which only watches a folder that may not exist), the output channel logger and the chat participant's help.

Reading a project with no folder is not an error: `JobStore.list()` returns no jobs and the tree shows its empty state.

The test is `test/unit/uiComposition.test.ts`: a project with no data folder keeps no data folder, no `.gitignore` and no root block after start-up; the first job, or `prepareData` passed to the infra layer, makes them once.
