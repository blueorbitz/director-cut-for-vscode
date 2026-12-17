# Director's Cut for VS Code

Turn the software you built into a narrated demo video, inside VS Code.

Status: under construction. See `.kiro/specs/director-cut-vscode/` for requirements, design and tasks, and `docs/PLAN.md` for the background.

## Install

Build the installer once (or get `director-cut-0.0.1.vsix` from a colleague):

```
npm install
npm run package
```

Install it:

```
code --install-extension C:\path\to\director-cut-0.0.1.vsix --force
```

Or in VS Code: Extensions view, `...` menu, Install from VSIX, pick the file. Restart VS Code afterwards.

First run, in your project:

1. `Ctrl+Shift+P`, then `Director's Cut: Check Setup`.
2. Click Install on the runtime item. It downloads about 400 MB into `.director-cut/runtime` inside the project. Nothing is installed globally.
3. `Director's Cut: New Video`, then pick Full form.

## Uninstall

```
code --uninstall-extension pakwai.director-cut
```

This removes the extension only. Project files stay. To free the disk space of a project, run `Director's Cut: Remove Runtime`, or delete `.director-cut/runtime`. Jobs live in `.director-cut/jobs`.

## Develop

```
npm install
npm run check      # types, lint, unit tests
npm run build
```

Press F5 in VS Code to start an Extension Development Host.
