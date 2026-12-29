# What Video Coach is missing

Checked on 2026-12-30 by testing the app and comparing it with CapCut, [OpenCut](https://github.com/opencut-app/opencut-classic) and [Concat](https://github.com/jub0t/Concat).

## Done on 2026-12-30

| Was missing | Now |
| --- | --- |
| Only one clip at a time | Several clips and photos become one film |
| No short version | Best 15, 30 or 60 seconds, cut on the beat of the music |
| Cuts in the picture also cut the music | The music runs through |
| No title, no cover picture | Both |
| Closing the page lost everything | Continue with your last video |
| Cutting needed seconds and numbers | Cut out a sentence by its text (idea from Concat) |
| "Um" and doubled words | One tick, when the speech AI wrote them down. It often leaves "um" out by itself, and then it cannot be cut |
| Upright and square shapes cropped the picture | Show the whole picture with soft edges (idea from OpenCut) |
| "Show the original" failed while the sound was still being read | Fixed |

## Still missing

| Missing | Why |
| --- | --- |
| Videos much longer than 2 minutes | The browser's memory |
| Blurred or replaced background behind a person | Needs a mask for every frame, slow in a browser |
| Music to choose from | Free music with a clear licence has to be found first |
| Black bars inside a clip are not cut off | Not built yet |
| Softening sharp "s" sounds | Not built yet |
| Bending from fast phone movement | Needs data about the phone's movement that the video does not hold |
| Wrong words when it is noisy | Limit of the speech AI |
| Tested on a real phone, in Safari and Firefox | Only Edge on a computer was used |

## Left out on purpose

A timeline with many tracks, effects, stickers and hundreds of fonts, as in OpenCut and Concat. This app is for people who do not want to edit by hand. Concat's code was not used: its licence (AGPL 3.0) would then apply to this app too.
