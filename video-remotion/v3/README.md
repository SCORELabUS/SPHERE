# SPHERE × SPACE · The Last Paragraph · V3

[English commercial](../SPHERE-SPACE-EN-V3.mp4) · [Optional captions](../SPHERE-SPACE-EN-V3.srt) · [Narration and script](../v2/script.md)

All four shots of Ana are live action. Ana is a fictional character in an illustrative story about TomatoMeter. The performer does not speak for the products. The 60-second edit preserves the English narration, original score and sound effects from V2. The audio stream and subtitle text are identical.

## Picture credits

[SHVETS production](https://www.pexels.com/video/a-woman-using-laptop-7988266/) shot the window sequence. The two sources were downloaded in 4K under the [Pexels license](https://www.pexels.com/license/). Pexels explains [commercial use](https://help.pexels.com/hc/en-us/articles/360042295214-Can-I-use-the-photos-and-videos-for-a-commercial-project) and prohibits implying a personal endorsement. Keep this material in context.

| Master frames | Cut | Source footage | Source frames |
| --- | --- | --- | --- |
| 0–92 | Ana pauses by the window. | [7988260](https://www.pexels.com/video/couple-using-laptop-together-7988260/) | 36–128 |
| 93–161 | Her eyes lift to the screen. | [7988266](https://www.pexels.com/video/a-woman-using-laptop-7988266/) | 195–263 |
| 220–254 | Focus shifts to her fingertips. | [7988266](https://www.pexels.com/video/a-woman-using-laptop-7988266/) | 110–144 |
| 1597–1799 | Ana smiles as the end card appears. | [7988266](https://www.pexels.com/video/a-woman-using-laptop-7988266/) | 0–202 |

Frame ranges are inclusive. The downloaded films run at 25 fps and are conformed frame for frame to 30 fps. The focus and gestures are from the original photography. The crop follows the camera on the last shot to leave room for the original SPHERE × SPACE titles. The city lights are taken from the same footage and composited around the laptop using the V2 camera movement. The graphic demonstration, generated voice and soundtrack are from V2.

## Local rebuild

From `video-remotion`, use the project's Remotion packages and fonts, Chrome, Python with NumPy, FFmpeg and FFprobe. The selected graded clips and out-of-focus city plate are in `v3/takes`. No model or network connection is needed to rebuild the film. The edit reads the V2 master and writes a separate V3.

```sh
node v3/title.mjs
python3 v3/windows.py
python3 v3/edit.py
python3 v3/verify.py
```

To recut from the original footage, download the two source clips from the pages above. Use the names `7988260-uhd_2160_3840.mp4` and `7988266-uhd_3840_2160.mp4` in a local directory. Run `python3 v3/footage.py /path/to/sources` to rebuild the four graded takes. To regenerate the city plate, pass the path to the landscape clip to `v3/windows.py`. Review the framing in `v3/footage.py` if Pexels supplies a different frame rate.
