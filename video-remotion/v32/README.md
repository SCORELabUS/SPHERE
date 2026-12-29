# The Last Paragraph · English V3.2

[60-second master](../SPHERE-SPACE-EN-V3.2.mp4) · [Review the two changes](../SPHERE-SPACE-EN-V3.2-preview.mp4) · [English captions](../SPHERE-SPACE-EN-V3.2.srt)

## Edit notes

- 00:30–00:40. SPACE validates the published plan. The contract's denominator moves from 3 to 5 and the three used sessions remain filled. Both endpoints receive the new limit.
- 00:41–00:44. The timer stays at 25:00. A highlight travels clockwise over the full ring. Three filled slots change colour, two open slots appear and Start session becomes available. The clock tracks elapsed time independently of usage.
- 00:46.53. The original Start session click and all subsequent footage retain their timing.

The new English lines were recorded with Sound as a continuation of the existing generated narration. The dry pickup is in `space.wav`. The score, ambience and keyboard recording come from the original project. The light sweep uses a filtered copy of the project's transition effect. See [picture credits](../v3/README.md) for the live-action shots.

> On the next sync, SPACE validates the change and updates Ana’s contract. Her app shows the new limit. The server enforces it.

## Rebuild

Run from `video-remotion` with the V3.1 master and its sidecar, the installed Remotion packages, Chrome, FFmpeg, FFprobe and Python with NumPy and SciPy.

```sh
node v32/render.mjs flow
node v32/render.mjs timer
python3 -B v32/finish.py
python3 -B v32/check.py
```

The source graphics live in `v2/Flow.tsx` and `v2/Unlock.tsx`. To let Chrome settle longer for individual frames, pass frame numbers after the scene name, for example `node v32/render.mjs flow 1059`, then run the last two commands again. All frame numbers start at zero. The rebuild needs no external audio service.
