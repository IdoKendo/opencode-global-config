---
name: create-narrated-video
description: >-
  Create a narrated video, concept walkthrough or voiceover. Load alongside independent
  reads of user-specified briefs or handoff files.
---

# Create a narrated video

## Default voice

Use this preset for English narration unless the user specifies another voice or delivery.

- Generate each clip locally with Kokoro v1.0 ONNX and its matching v1.0 voices.
- Use `voice="am_michael"`, `lang="en-us"` and `speed=1.06`. Aim for a firm, measured delivery.
- Keep the source audio at 24 kHz. Apply the pitch adjustment once to the assembled narration,
  before adding music. Use this FFmpeg audio filter chain:

```text
rubberband=pitch=0.965,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000
```

Check that FFmpeg includes `rubberband`. If the voice or pitch filter is unavailable, ask
before substituting a different sound.

## Workflow

1. Identify the audience, visual sources and intended takeaway. For concepts, label the preview
   and use illustrative data. Remove customer identifiers from footage.
2. Script one short narration clip per scene. Explain what changes on screen and why it matters.
3. Generate the voice clips first. Use their measured lengths to time the visuals. Allow about
   0.25 seconds before each line and 0.6 seconds after it. Align actions with the spoken cues.
4. Export a 1080p, 30 fps MP4 with H.264 video and 48 kHz AAC audio unless requested otherwise.
5. Check both streams and their durations with `ffprobe`. Inspect sample frames and measure
   audio loudness and peaks. Deliver the file, duration and AI voice disclosure. State whether
   you reviewed playback or estimated synchronization from clip timing.
