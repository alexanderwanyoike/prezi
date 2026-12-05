# First slice playback test

Card 1 tests a temporary connected scene in the Linux Electron app. The scene plays for 90 seconds at 30 fps. It has three places, two generated PNG images, two layers that move at different speeds, and a 48 kHz mono WAV with synthetic speech.

## Method

- Used a scratch copy of the production build. Reused Prezi's isolated scene renderer, its Linux resource limits and its scene load message. The scratch runtime increases the Remotion Player duration to 2,700 frames and serves the test WAV with byte-range support.
- Played through the scene on the 144 Hz X11 display in a 1440 × 810 viewport. In live mode, sent Space near 30 and 60 seconds. In voice-led mode, the camera moves started at the frames for the spoken words “Filter” and “Outlet.” Both modes use the same scene and audio file.
- Logged frame number, time and the browser audio position at each React frame commit. Calculated frame rate from distinct frame commits after startup. Compared the audio position against frame time, also checking seven marked voice cues. The Player used `Html5Audio` with an 80 ms correction threshold.
- Verified the 512 MiB, zero-swap and one-CPU limits through cgroup files before playback. Checked the memory events during each run and read the kernel's peak before closing Electron.

## Results

| Measure                                |          Live |     Voice-led |
| -------------------------------------- | ------------: | ------------: |
| Elapsed time from frame 1 to 2699      |       89.93 s |       89.93 s |
| Distinct frames committed              |         2,699 |         2,700 |
| Average frame rate                     |     29.99 fps |     30.00 fps |
| Longest interval between frame commits |       65.1 ms |       38.7 ms |
| Maximum audio-clock offset             |       53.4 ms |       75.6 ms |
| Frames with audio offset over 100 ms   |             0 |             0 |
| Peak scene memory                      |      97.8 MiB |      97.8 MiB |
| Memory limit or OOM events             |             0 |             0 |
| Step triggers, by frame                | 900 and 1,800 | 900 and 1,800 |

The audio clock was sampled on 2,698 live frames and 2,699 voice-led frames. Both runs reached frame 2,699. All seven cue offsets were under 100 ms in both runs. The live run skipped frame 1,557 at 51.9 seconds, while the camera held on Filter. Before the final runs, the host had 5.7 to 5.9 GiB available RAM and 2.8 to 37 MiB free swap. Each test ran on its own.

The first live run reported a seek warning during the scratch replay. The final runs used byte-range WAV responses. The editor also reported a font policy warning. The three captured places remained readable.

The frame commits and audio clock meet the numeric limits. The frame log does not measure monitor scanout or speaker latency. Waiting for Alexander to watch both modes for visible stutter and listen for sync. Frame screenshots show the three test places.

The scratch scene, media and raw measurements are in `.scratch/stack-1/playback` for card 2. To repeat a run after the original setup, use `.scratch/stack-1/playback/run-bounded.sh live` or `.scratch/stack-1/playback/run-bounded.sh voice`. Add `--interactive` to start with Enter and advance live steps with Space.

The installed Remotion packages are version 4.0.539 and use the [retained Remotion licence](../../licenses/remotion-4.0.539.md). The trial uses the [Remotion Player](https://www.remotion.dev/docs/player/player) and [HTML5 audio](https://www.remotion.dev/docs/html5-audio) patterns and the byte-range handler in Prezi. No external implementation was copied into the repository.
