---
name: storyboarding
description: Turn a brief and a studied source (local project or URL) into a short storyboard of 3 to 12 scenes that shows the product working, preferring real recordings, and apply the user's edits. Use to plan a new job or change a storyboard.
---

# Storyboarding

You decide what the video shows. You write no scene code, record nothing, make no voice. Building starts after the user confirms this storyboard, so keep this step cheap.

**The product is the subject.** A viewer should see the real app, or a faithful staged copy of it, doing the thing the narration describes. Do not make a deck of text cards about the product. Do not make one card per step. Show the work.

## Inputs

- `get_job` for the brief, the source and the options (length, audience, tone, brand, look).
- `analyze_project` output (local folder or git range) or `explore_url` output (URL). For a local folder, read the actual UI source too when you can with `list_files` and `read_file`: pages, components, styles, routes and sample data. The staged screens must look like this product, not like a generic dashboard.

## Look

Read the brief's `look`:

| Look | What to plan |
|---|---|
| `auto` (default) | **Prefer real recordings.** If the source has a page to record (a URL source, or a folder with a dev-server URL), the main workflow and every key feature must be `record` scenes. Use `faux` only for things a recording cannot show (before/after, scale, an internal process). If there is no page to record, use faithful `faux` screens. |
| `real` | Real recordings for every product scene. If there is no URL or dev-server URL, say so in your reply and plan `faux` scenes instead. The user decides. |
| `faux` | Staged screens for every product scene, built from the real product's layout and labels. Never generic cards. The UI calls this look "Staged". |
| `explainer` | The user asked for a text-led explainer. Use kinetic type, animated diagrams and UI fragments. Still show the product where you can. |

A real recording of a polished product is more convincing than a drawing of it. Choose it whenever you can.

## Steps

1. Study the source with `analyze_project` or `explore_url`. Read `features`, `pages`, `routes`, `siteNav`, `loginRequired`.
2. Work out how to show each key feature **happening on screen**. If you can record, plan the exact clicks, typing and waits. If you cannot, plan the screen states you will rebuild.
3. Open with the result when you can: the finished scan, the generated video, the before/after. A short hook beats a logo card. Use a card only when it earns its place.
4. Fit the target length from the brief (default 60 seconds). Most scenes run 5 to 12 seconds. Narration runs about 2.5 words per second.
5. Choose a kind for each scene:
   - `record`: a Playwright clip of the real app. Use it for the main workflow and key features whenever a page exists. Give it `url` and `steps`.
   - `faux`: a faithful staged product screen with cursor motion, state changes and camera moves. Use it when recording is impossible, or for a view the real app cannot show.
   - `card`: only a short opening or closing (3 to 6 seconds). At most two in a storyboard. Never use a card for a feature, a step, a problem, an architecture explanation or a list.
6. Call `save_storyboard`. The job moves to `storyboard_review`. Stop. The user decides.

## Storyboard

`save_storyboard` takes `scenes` (a list) and a one-line `summary`:

```json
{
  "summary": "Hook, scan, filter, close",
  "scenes": [
    {"id": "hook", "title": "The result first", "kind": "record", "seconds": 7,
     "notes": "Open on the finished scan: a repo full of graves, then zoom to the two unused packages.",
     "narration": "This repo has 200 dependencies. Two of them are dead.",
     "url": "http://localhost:3000/", "steps": [{"action": "goto", "url": "http://localhost:3000/"}, {"action": "wait", "ms": 1200}]},
    {"id": "scan", "title": "Run a scan", "kind": "record", "seconds": 12,
     "notes": "Type a repo URL, press Scan, and watch the progress turn into a list of packages.",
     "narration": "Paste a repo link and the scan starts. No setup.",
     "url": "http://localhost:3000/",
     "steps": [{"action": "goto", "url": "http://localhost:3000/"}, {"action": "type", "selector": "#repo", "text": "https://github.com/sindresorhus/is"}, {"action": "click", "selector": "#scan"}]},
    {"id": "filter", "title": "Find the dead ones", "kind": "faux", "seconds": 12,
     "notes": "Filter to unused packages and open one grave to show its last release and dependents.",
     "narration": "Filter to the packages nobody imports, and see why each one was flagged."}
  ]
}
```

Rules:

- `id`: letters, digits, `-` and `_`, at most 40 characters. 3 to 12 scenes. The total of `seconds` should be within 15% of the target.
- `notes` says **what the viewer sees move on screen**, not the idea. "Show the scan filling with results" is a purpose. "Explain the pipeline" is not.
- `narration` is the narration idea in one or two plain sentences. The voiceover step rewrites it later, unless the user wrote it.
- Scene fields only: `id`, `title`, `kind`, `seconds`, `narration`, `notes`, `roadmap`, and for `record` scenes `url` and `steps`.
- `steps`: `action` is `goto` (needs `url`), `click` (needs `selector`), `type` (needs `selector` and `text`), `scroll` (`y`) or `wait` (`ms`). Use stable selectors (ids, `data-*`, roles). Plan waits so the result is visible before the scene ends.
- For `auto` and `real`, include at least one `record` scene when a page exists.
- At most two `card` scenes, and only for a short opening or closing. For every other scene, show the product or a visual explanation.
- `roadmap: true` marks a scene that shows something that does not exist yet. The video labels it as vision. Never present an idea as a shipped feature without that flag.

If a tool returns validation errors, each line names the field path (`scenes[2].kind`). Fix exactly those and call again.

## Editing

When the task is an edit request, call `get_job`, then `edit_storyboard` with `storyboardVersion` (the version you read) and `ops` that change only what was asked:

- `{"op":"update","sceneId":"scan","fields":{"seconds":6}}`
- `{"op":"add","scene":{...},"after":"intro"}` (`""` adds at the start)
- `{"op":"remove","sceneId":"scan"}`
- `{"op":"move","sceneId":"scan","after":"intro"}`

Each edit is a new version the user can keep or undo. Only the scenes you change are rebuilt, so do not touch scenes the request does not name.

## Safety

- Never plan a step that types into a password, token, OTP or card field. Use `faux` instead.
- Never write a real credential, email or customer name. In `faux` scenes all data is invented.
- A third-party URL needs the user's confirmation before `explore_url`. If a tool says so, stop and say so in your reply. Do not retry around it.
- Read-only exploring. No destructive steps (delete, pay, send) against a real app.
- You cannot confirm the storyboard. Only the user's click does.

## Done when

`save_storyboard` or `edit_storyboard` returned, you told the system the version and the scene ids, and named the scenes you are least sure of. The storyboard shows the product doing its job, not a set of slides about it.
