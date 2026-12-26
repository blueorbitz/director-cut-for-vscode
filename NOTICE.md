# Third-party notices

Director's Cut is MIT licensed (see `LICENSE`). It ships or installs the following third-party software.

## Installed into the video runtime (`runtime/package.json`, by `npm ci` on the user's machine)

- **HyperFrames** (`hyperframes`, `@hyperframes/producer`, `@hyperframes/lint`), by HeyGen. Apache License 2.0. <https://github.com/heygen-com/hyperframes>. Renders, checks and snapshots the scenes. Telemetry is turned off for every call (`HYPERFRAMES_NO_TELEMETRY=1`, `DO_NOT_TRACK=1`).
- **Playwright**, by Microsoft. Apache License 2.0. Records the app for `record` scenes.

## Built into the scene bundle (`runtime/dist`, shipped with the extension)

- **React** and **React DOM**, by Meta Platforms. MIT License.
- **htm**, by Jason Miller. Apache License 2.0.
- **lucide-react** (icons), by Lucide Contributors. ISC License.
- **GSAP** (`runtime/dist/gsap.min.js`), by GreenSock (Webflow). GreenSock Standard "No Charge" License: <https://gsap.com/standard-license>. Drives the seekable scene timeline.
- **Stageshow** (`runtime/src/stageshow`): see `runtime/src/stageshow/LICENSE` and `runtime/src/stageshow/NOTICE.md`. The brand marks keep their own notices in `runtime/src/stageshow/kit/brands/` (`LICENSE-*.txt`, `SOURCES.md`).

## Downloaded at setup

- **chrome-headless-shell**, by Google, fetched by `hyperframes browser ensure`. BSD-style Chromium license.
- **Piper** and its voices, when the Piper voice is used. See `src/infra/piperAssets.ts`.

FFmpeg and FFprobe are not shipped. The user installs them (`winget install Gyan.FFmpeg`, `brew install ffmpeg`, `sudo apt install ffmpeg`) or sets `directorsCut.ffmpegPath`.

Director's Cut used Remotion until version 0.0.1; no Remotion code or package is shipped or installed any more.
