# SPHERE × SPACE · The Last Paragraph

English master · 60 seconds · 30 fps

| Time | Picture and sound | Narration |
| --- | --- | --- |
| 00:00–00:05 | Rain against the window. Ana looks back at her laptop. | It’s taken Ana all afternoon to figure out how her story ends. |
| 00:05–00:12 | A cursor blinks on the unfinished page. Her fingers hover over the keys. TomatoMeter opens and the start button locks. | And just when she’s ready to write that last paragraph, her focus timer tells her she’s done for the day. |
| 00:12–00:16 | Three sessions used, three available on Basic. | She’s used all three sessions on the Basic plan. |
| 00:16–00:19 | Cut to the app developer’s screen. The same timer sits beside its code. | Now, imagine you built that app. |
| 00:19–00:22 | A message from Maya brings the change request. | Your team wants to raise the limit to five. |
| 00:22–00:25 | The pointer hesitates over Build & deploy. | Should you really have to ship a new build for that? |
| 00:25–00:30 | The team edits Basic’s daily allowance in SPHERE and publishes version 1.1.0. | With SPHERE, you change the limit on the plan and publish it. |
| 00:30–00:36 | Follow the signal from SPHERE to SPACE. Ana’s contract updates with the new plan. | The next time SPACE checks in, it validates the change and updates Ana’s contract. |
| 00:36–00:40 | The signal reaches the app and the server. Both now allow five. | The app and the server now enforce the same limit. |
| 00:40–00:46 | Back at Ana’s desk. Three used slots remain filled and two more open up. | And those three sessions she’s already used? They still count. So Ana’s got two more. |
| 00:46–00:51 | Ana starts a fourth session on Basic. The score gives way to the keys. | |
| 00:51–00:55 | The last line appears. Ana leans back. | Turns out, she only needed one. |
| 00:55–01:00 | SPHERE × SPACE. Change the plan. Your app adapts. sphere.score.us.es | |

## Across the Street

> She drew a heart on the misted glass.
> Then she waited.
>
> Across the street, another heart appeared.

## Production

The timer and editor are animated reconstructions using TomatoMeter’s plan limits. The synchronization sequence compresses the interval between checks. The example assumes the app already integrates SPACE and applies the updated plan to existing contracts.

Sound supplied the English narrative performance, the SPHERE pronunciation pickup, the score, the rain and the typing. The edit reuses the original SPHERE click and transition effects. The six photographic plates were created with the built-in ImageGen tool. The first portrait guided the remaining shots.

Run `node v2/render.mjs` from `video-remotion` with the project’s render dependencies. It writes `tmp/v2/film.mp4`, `tmp/v2/narration.wav` and `tmp/v2/mix.wav`. Pass frame numbers for stills.

The [finished master](../SPHERE-SPACE-EN-V2.mp4) includes a separate finishing pass to replace dropped compositor layers in the opening, timer, circuit and return to the laptop. Check those shots after any new render. The [English captions](../SPHERE-SPACE-EN-V2.srt) follow the final [voice track](../SPHERE-SPACE-EN-V2-voiceover.wav).

<details>
<summary>Photographic plates and generation prompts</summary>

### [Ana finds the ending](../public/v2/idea.png)

A single widescreen 16:9 frame from an intimate beautifully lit cinematic commercial, photorealistic live-action 35mm film still. A writer called Ana (fictional woman around age 32 with olive skin, expressive brown eyes, dark wavy hair loosely gathered in a messy high bun, a few loose curls and small gold hoop earring, muted rust-red knitted jumper). At a writing desk late on a rainy afternoon. Profile medium closeup of her face on the RIGHT third of frame, facing left looking slightly down at her laptop, leaning in engrossed in her writing, her expression alive with an idea, a small hint of delight. Sliver of blurred metal laptop lid in bottom left foreground, edge of notebook and an out-of-focus orange glass mushroom lamp glowing on the desk, behind her a large rain-streaked window with a defocused blue dusk European cityscape. Low-key, exquisitely detailed warm golden side light along her cheek, fine imperfect skin texture, muted deep teal shadows, richly textured wool and bokeh, 50mm lens, creamy shallow focus, gentle halation. Natural and lived in, candid, serious independent film cinematography, art-directed, no posing. Edge-to-edge landscape image, no text, no logo, no bars, no collage.

### [Laptop plate](../public/v2/screen.png)

A different camera angle in the same live action movie as this reference, exactly the same woman and outfit, laptop, lamp, room, lighting and time, cinematic photorealism, meticulous art direction, rich warm low-key tungsten and teal blue rain, a real texture. A single 16:9 movie frame edge-to-edge, no letterbox, no montage or captions, no logos. An insert shot for screen replacement. Facing her big silver laptop almost directly face on, camera placed at her eye level close to her eyes. The laptop display, sharp, takes up the central 68% of the frame width, all four corners clearly visible with a very thin black bezel, no notch. The laptop is on her wooden writing desk by the window at dusk. Shallow angle, a few of the black keys visible at the bottom edge of the frame. The whole laptop display is completely blank unlit dark charcoal grey, no text no content, for a VFX screen insert in post. Nothing overlaps the display or its edges. A little soft bokeh of the orange mushroom lamp on the extreme left, notebook to the right. NO hands, NO person in shot. Crisp edges of the screen are critical.

### [The pause before typing](../public/v2/hand.png)

A different camera angle in the same live action movie as this reference, exactly the same woman and outfit, laptop, lamp, room, lighting and time, cinematic photorealism, meticulous art direction, rich warm low-key tungsten and teal blue rain, a real texture. A single 16:9 movie frame edge-to-edge, no letterbox, no montage or captions, no logos. A lyrical closeup insert shot from the side at the keyboard level. 100mm macro lens focusing delicately on the fingertips of Ana's hand just poised to type on the black keys of her laptop, beautiful rim light, a glimpse of her rust knit cuff. The open silver laptop slopes away on the left, only fingertips, keys and notebook, no face and no visible screen, blurred amber lamp and blue window against the background, extreme shallow focus, photographic realism, sensitive and natural.

### [The study](../public/v2/study.png)

A different camera angle in the same live action movie as this reference, exactly the same woman and outfit, laptop, lamp, room, lighting and time, cinematic photorealism, meticulous art direction, rich warm low-key tungsten and teal blue rain, a real texture. A single 16:9 movie frame edge-to-edge, no letterbox, no montage or captions, no logos. An interior wide establishing shot of her apartment study at dusk, from farther away looking past a shadowed door jamb in the foreground. We see the full desk, the large tall rainy windows, softly glowing orange mushroom lamp on the left of the desk, floor to ceiling bookshelves, quiet piles of papers. The same writer and sweater, small in the frame at the right third, seen in profile facing left, sitting in a chair at the wooden desk and pausing her writing, her eyes looking up towards the rain, her chin thoughtfully resting on her hand, an open silver laptop on the desk in front of her. A lovely still moment. The rainy blue hour of the city behind the tall window occupies a generous part of the center of the shot. Intimate editorial movie cinematography. Gorgeously art-directed with negative space, organic light.

### [The developer’s desk](../public/v2/studio.png)

Produce a complementary cinematic 16:9 widescreen reverse-angle shot in a different location in the same film as the reference. This time looking over the shoulder of a software developer at work at a DIFFERENT DESK, in a small beautiful modern software design studio with concrete, oak and steel details and a wall of glass at blue hour on the same rainy evening. A large, very thin black 16:9 external professional monitor with all 4 corners visible seated on a black stand takes up 65 percent of the frame width. Seen almost head on from very slightly to its left. Display is completely blank dark charcoal grey for screen replacement in post, no graphics. Warm practical desk lamp on right behind it, keyboard, desk and a little plant. An extremely blurred dark foreground of the developer's shoulder in a navy t-shirt, just the sliver of the back of a man's neck and head with short dark hair at extreme left edge of frame. NO overlap with the monitor screen. Light falling softly on desk with strong cyan fill from rainy floor-to-ceiling glass. Intimate real film cinematography, softly gleaming reflected orange lights in background, fine grain and halation. No labels, no letters, no window bars over screen, no watermarks or logos. No other displays. No woman.

### [After the last sentence](../public/v2/ending.png)

Same fictional woman, same evening and same desk in a new shot, for the last shot of this commercial. The ending of the film, a quiet moment of satisfaction as she's just finished writing. A tender portrait from just outside her rain-streaked window looking in at her through glass, framed slightly wider, she is on the RIGHT HALF with her face seen in a front three-quarter view, dark curly bun, same red knit sweater, small gold hoop earrings, leaning slightly back, eyes closed, subtle smile on her face, shoulders relaxed and arms down, the warm light of the glass mushroom lamp just offscreen lighting her. A cinematic double exposure effect from reflections of soft teal blue urban rooftops and a few golden lights in the glass. Some out of focus drops of rain on the window. A small blurred hint of the top of her laptop in foreground. Luminous skin and individual strands of hair, photorealistic, emotional, quiet, intimate 35mm film photography with texture and lovely bokeh. Left side of the image dark and mostly negative space. Photographic film still, 16:9 landscape, edge to edge, no bars, no words.

</details>
