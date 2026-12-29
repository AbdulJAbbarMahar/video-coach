# How Video Coach decides

| Step | Rule |
| --- | --- |
| Shots | A new shot starts where the colours change suddenly. Each shot gets one fixed colour setting, so nothing wanders while it plays. |
| Colour | Photo Coach's rules for the kind of scene, on up to 3 moments per shot, averaged. If a person fills most of the shot, their face decides the brightness. |
| Shake | The movement between all frames is measured and smoothed. Pans stay. A steady shot is not touched. The zoom is never more than 13%. |
| Voice | Noise is removed, but about 7% of the room stays, or the voice sounds cut out. Then: rumble below 80 Hz off, muffled voices a little clearer, levels evened, −14 LUFS, peaks at −1.5 dB. With music in the video only part of the cleaning is used. |
| Nature sounds, music, and people talking in the distance | Not cleaned, only set to a normal volume. |
| Captions | Written from the original sound, because the speech AI understood that better than the cleaned sound. At most 42 letters per line, 26 on upright videos, and above the area that apps cover with buttons. |
| Pauses | Pauses longer than 0.9 seconds are shortened. By itself only if one person talks to the camera in one shot. Every second piece is 7% closer, which hides the cut. |
| Useless ends | Black frames and wild movement at the start and end are left out. |

## Not in it

Joining several clips, titles, softening of sharp "s" sounds, and the bending that fast movement gives in phone videos.

## Sources

The rules above are a mix of these guides and my own measurements on test clips. The guides are from companies and engineers, not official standards, and some disagree.

- Volume and voice: [Ian Shepherd on loudness](https://www.soundonsound.com/techniques/ian-shepherd-loudness-dynamics), [Dialogue loudness for video](https://josephnilo.com/blog/dialogue-loudness-lufs-true-peak-video/)
- Caption place and length: [Safe zones for short videos](https://reap.video/blog/short-form-video-safe-zones), [Caption placement](https://blitzcutai.com/blog/best-caption-placement-short-form-video)
- Colour: the guide of [Photo Coach](https://github.com/AbdulJAbbarMahar/photo-coach/blob/main/GUIDE.md)
