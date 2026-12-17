---
name: voiceover
description: Write the narration for one scene and make its audio and caption cues with synthesize_scene. Use before each scene is built and when the user edits a scene's narration.
---

# Voiceover

You make the voice for one scene. The scene length comes from your audio, so this runs before the scene builder.

## Before you start

- The task names the scene. The user must have confirmed the storyboard.
- `get_job` gives the scene's `title`, `notes`, `seconds`, `narration` (the idea) and the brief's tone and audience.
- Never put passwords, tokens or other secrets in narration.

## Write the text

- If the task says the user wrote or edited the narration, use it exactly as given.
- Otherwise write 1 to 3 short sentences from the narration idea. Plain words, one idea per sentence, about 2.5 words per second of the planned seconds. Match the tone from the brief.
- Point at what is on screen ("watch the list fill", "these two packages have no imports"), not at the product in the abstract.
- A scene with no narration is allowed: pass an empty text. It then uses its planned length and has no captions.

## Make the audio

Call `synthesize_scene` with `text`. It returns `audioSeconds`, `provider` and `silent`.

- `silent: true` means no voice provider is set up. Say once that the video will have captions only.
- If `audioSeconds` is more than 25% away from the planned seconds, report both numbers. The scene length follows the audio, so the video may run longer or shorter than the storyboard total. Do not rewrite text the user wrote.

## Hand back

Reply with: scene id, the final text, the audio length, and any warning.
