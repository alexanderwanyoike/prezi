# First slice video export test

Card 2 tested the 90-second scene from card 1. Prezi's hidden Electron scene window captured 2,700 frames at 1920 × 1080. The FFmpeg encoder made a 30 fps MP4 with H.264 video in `yuv420p` and 48 kHz AAC audio.

## Method

- Used the isolated scene window and resource boundary from the Prezi production build. The scratch test moved the Remotion Player to each frame, waited for the scene frame to commit and read the number from the captured image.
- Sent one bitmap at a time to FFmpeg 6.1.1. Waited until it could take the next bitmap. Muxed the original 48 kHz WAV into the MP4 and renamed the output after FFmpeg completed.
- Used `ffprobe` for stream formats and presentation timestamps. Decoded the full video and read the twelve-bit number in each image. Decoded the AAC track and compared seven tone onsets with the visual markers at the same cues.
- Checked cgroup limits before capture, monitored memory events and read the kernel peak for both the scene and encoder. Host free swap was 1.7 MiB and available RAM was 6.2 GiB before capture.
- Imported the MP4 through ForgeCut 1.0.4 in a fresh profile. Placed the asset at the start of the timeline and played it to 9.4 seconds. The video decoded at 1920 × 1080 and reported a 90-second duration. Electron reported audible output. Saved the test project in the same scratch folder.

## Results

| Check                      | Result                                                                  |
| -------------------------- | ----------------------------------------------------------------------- |
| Frame count and order      | All 2,700 frames, 0 to 2,699, decoded once in order at 1/30 s intervals |
| Stale captures             | 0 retries                                                               |
| Voice and visuals          | Each decoded tone onset was within 1 ms of its visual cue               |
| Capture and encode time    | 201.6 s for 90 s of output                                              |
| File size                  | 7,369,437 bytes                                                         |
| Scene limits and peak      | 512 MiB, zero swap, one CPU. Peak 48.8 MiB                              |
| Encoder limits and peak    | 1 GiB, zero swap, two CPUs. Peak 119.5 MiB                              |
| Memory limit or OOM events | 0 for the scene and encoder                                             |

Waiting for Alexander to listen in ForgeCut and decide if the export time is fast enough. The first capture method passed the file checks, so the renderer backup was not used.

The media, temporary project and test code are in `.scratch/stack-1/export`. The test uses Prezi's existing hidden scene window and [Electron offscreen rendering](https://www.electronjs.org/docs/latest/tutorial/offscreen-rendering). It calls the host FFmpeg as a process. The trial adds no dependency to Prezi.
