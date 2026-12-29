# SPHERE × SPACE

**Change the plan. Your app adapts.**

The [English V3.3 master](./SPHERE-SPACE-EN-V3.3.mp4) runs for 60 seconds at 1920 × 1080. [English subtitles](./SPHERE-SPACE-EN-V3.3.srt) are available separately.

Earlier exports stay local. See the [V2 script](v2/script.md), [V3 footage credits](v3/README.md) and [V3.2 edit notes](v32/README.md). The later edit scripts use previous exports as inputs. V3.3 is preserved as a finished film without a dedicated rebuild script.

## Original 90-second cut

The instructions below produce `comercial_final.mp4` at 1920 × 1080 and 30 fps. The narration script is in `guion_locucion.txt`.

## Creative treatment

Ana wants two more focus sessions. A daily limit appears as a three on a physical dial, as two copies of a rule, then as a five in the pricing editor. The same counter returns as a working timer. The orange glass sphere takes its layered silhouette from SPHERE’s visual identity.

| Time | Frames, inclusive | Story |
| --- | --- | --- |
| 00:00–00:20 | 0–599 | A duplicated limit, branching plan logic, a stale paywall and the cost of another deployment. |
| 00:20–00:45 | 600–1349 | SPHERE publishes the pricing. SPACE checks the linked version, validates it and applies the migration policy. The frontend and backend enforce the same rule. |
| 00:45–01:15 | 1350–2249 | The demo replays the update from Ana’s perspective and then follows her upgrades. |
| 01:15–01:30 | 2250–2699 | Less maintenance, immediate access on upgrade and a shorter path to conversion. The end card points to sphere.score.us.es. |

The story draws on sections 1.2 and 2.3.2 of the supplied dissertation excerpt, in particular figure 2.11. The opening conflict is illustrative. The conversion message describes a design goal, without claiming a measured lift.

## What the demo models

The UI is a scripted React recreation. No production requests are made. The two live views represent a SPACE contract and the TomatoMeter client. SPHERE appears earlier as the publishing tool. The clock compresses the wait for SPACE’s periodic version check. The example uses the tutorial policy that migrates existing contracts when a version becomes active. The features and limits in this story have already been integrated.

| Plan | Daily sessions | Daily summary | Dark mode | Custom duration and advanced analytics |
| --- | ---: | --- | --- | --- |
| Basic 1.0.0 | 3 | Locked | Locked | Locked |
| Basic 1.1.0 | 5 | Available | Locked | Locked |
| Advanced | 10 | Available | Available | Locked |
| Premium | 15 | Available | Available | Available |

The three completed sessions survive the pricing publication and both plan changes. Starting session four leaves the count at three until completion, matching TomatoMeter. Ana, the session times and her productivity history are illustrative.

The source snapshot is `src/TomatoMeter.yml` from `TomatoMeter/demo/api/resources` on `icsoc2026-tutorial` (898611c). The Basic 1.1.0 change comes from that tutorial. The reference implementation uses `pomodoro-timer`, `daily-summary`, `settings`, `weekly-productivity`, `subscriptionSynchronization.ts` and the server’s `routes/pomodoro.ts`. The contract and migration behavior follow `SphereSyncService`, `migration.ts` and `ContractUsageLevelsSection` in space-api (29bb499). The editor uses the SPHERE working tree’s plan palette and visual editor as references. The horizon image and SPACE mark come from SPHERE’s public assets. The TomatoMeter mark comes from the demo. Local Inter and JetBrains Mono fonts include their licenses.

## Reproduction

Run these commands inside this folder. The render uses Node, pnpm, Chrome, FFmpeg and FFprobe. The glass cache rebuild uses a C++17 compiler and libpng. The Python scripts use NumPy and SciPy. The production machine used Node 24 and Python 3.12. Chrome is detected in the standard macOS location. Set `CHROME_PATH` to use a different executable.

```sh
pnpm install --frozen-lockfile
python3 -m pip install -r scripts/requirements.txt
pnpm run check
pnpm run audio
pnpm run glass
pnpm run render
pnpm run verify
```

- `pnpm run studio` opens the Remotion editor. The composition ID is `Comercial`.
- `pnpm run proof 125 710 1672 2211 2627` renders selected frames at full resolution.
- `pnpm run layout` checks text positions on the complete timeline. Review any candidate intersections in the corresponding frames.
- `pnpm run verify` decodes all 2,700 frames, checks the time grid and stream durations, measures the soundtrack and locates each click against the score. Reports are written to `tmp/review`.
- `src/cues.json` sets the timing. One beat is 15 frames at 120 BPM. `scripts/sound.py` writes three 48 kHz stereo WAV files to `public`. The final three seconds fade out.
- `scripts/glass.cpp` computes the lens geometry and light transport for 420 frames. The generated PNG cache is ignored by Git. Rendering regenerates missing assets when needed.
- `scripts/pricing.mjs` validates the reference plans and prepares `src/pricing.json` before rendering. Update its checks if changing the tutorial scenario.

The renderer mixes Remotion Audio tracks to PCM, keeps the H.264 picture on a 90 kHz clock and encodes the final stereo AAC once. The delivered cut includes a second pass of the demonstration after adjusting the Daily Summary transition. The corrected transition is in the project source.
