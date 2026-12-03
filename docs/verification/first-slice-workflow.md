# First slice workflow

Status: ready for review of the implementation and automated evidence. Waiting for the owner recording, viewing and listening checks.

## Setup

- Real Electron desktop, authenticated local MCP, Whisper.cpp base model, FFmpeg and FFprobe.
- Two take files from the public JFK sample. The second full run used the original and a copy with the first 200 ms replaced with silence. No owner recording or transcript was used.
- Three places in a connected scene, two repository images, 2D depth, two three-second camera moves and a running animation.
- The test used the mouse and keyboard to exercise the owner controls. Approvals were test-only actions in a temporary project, not owner acceptance. System audio was muted during automated playback.
- Linux scene limit 512 MiB, zero swap, one CPU. Media tools limit 1 GiB, zero swap, two CPUs. The outer test scope limit was 2 GiB, zero swap, two CPUs. Tests ran one at a time.

## Workflow results

| Check                              | Result                                                                                                                                                                                                                                                               |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Live presentation before recording | Space moved through all three places before any voice track. Both images and camera/depth motion rendered.                                                                                                                                                           |
| Record and import                  | Two public take files imported and transcribed through real MCP. Waiting for the owner to record the two phone takes.                                                                                                                                                |
| Suggest a cut                      | With the original sample the suggested boundaries were 320 and 940 ms, both word fallbacks. With the quiet-lead copy the suggested start was 101 ms at a measured pause and the end 940 ms at the word time. The test used that suggested cut in the proposed track. |
| Propose and approve                | The agent proposed phrases through MCP; the owner controls were exercised with Play proposal and Approve. The MCP tool list had no approval endpoint.                                                                                                                |
| Link words                         | The initial linked starts in the quiet-lead example were 0, 20299 and 43809 ms.                                                                                                                                                                                      |
| Longer retake                      | Starts became 0, 20150 and 46270 ms. All links remained valid.                                                                                                                                                                                                       |
| Shorter retake                     | The removed Filter word was flagged. The Outlet start moved to 43220 ms with the same later link. Export was disabled. One Undo restored the longer track and links.                                                                                                 |
| Portable project                   | Saved, moved and reopened the archive. The reopened timeline was identical to the approved longer timeline.                                                                                                                                                          |
| Voice playback                     | All 1979 numbered frames of the approved 65.95 s scene were observed. Both later linked steps changed at their planned positions.                                                                                                                                    |
| Playback resource limit            | Both tests stayed below the scene limit. The owner visual smoothness check remains open.                                                                                                                                                                             |
| MP4                                | See the measured results below.                                                                                                                                                                                                                                      |
| Version one                        | A version-one example opened and played in the actual Electron app.                                                                                                                                                                                                  |

## Measured playback

| Metric                          | Original sample run | Quiet-lead run |
| ------------------------------- | ------------------: | -------------: |
| Approved track                  |             65.95 s |        65.95 s |
| Observed frames                 |           1979/1979 |      1979/1979 |
| Average fps                     |              29.953 |         29.927 |
| Maximum audio-to-frame offset   |            42.23 ms |        9.73 ms |
| Largest observed frame interval |            126.5 ms |       198.4 ms |
| Live scene peak                 |            46.7 MiB |       49.6 MiB |
| Voice scene peak                |           113.2 MiB |      105.9 MiB |

Both original runs exceed the 29 fps threshold and show audio-to-frame offsets below 100 ms. These measurements did not include step-frame rounding, so they do not prove the full spoken-word timing limit. The maximum frame interval can affect visible smoothness. Do not treat average fps as proof of uninterrupted motion. Separate [playback gap investigation](https://app.notion.com/p/42bb86307d1c810aaa53c0df54d96bce) records this observation; no feature code changed for this verification.

## Export and ForgeCut

| Metric                    | Original sample run | Quiet-lead run |
| ------------------------- | ------------------: | -------------: |
| Export elapsed time       |            106.03 s |       102.73 s |
| Export scene peak         |            80.9 MiB |       81.0 MiB |
| Encoder peak              |            96.0 MiB |       95.9 MiB |
| Whisper peak, first take  |           479.8 MiB |      480.6 MiB |
| Whisper peak, second take |           348.7 MiB |      348.6 MiB |

The Whisper samples came from the media service cgroup while Whisper was running. No memory limit, swap or OOM events were recorded for those services.

The last MP4 passed FFprobe validation and an independent FFmpeg decode of all 1979 numbered video frames. It has 1920 x 1080 H.264 yuv420p video at 30 fps and 48 kHz AAC audio. Both streams start at 0. Video duration is 65.966667 s; audio duration is 65.950000 s. Their difference is 16.67 ms. Video size is 7,256,084 bytes. Frame samples 100, 715 and 1499 show the three planned camera positions and match the visible stage in the playback screenshots.

The file imported into a new temporary ForgeCut 1.0.4 project. It played and saved without page errors. The asset and video preview measured 1920 x 1080. In 30 consecutive video frame callbacks at around six seconds, the maximum difference between the media timestamp and the video clock was 32.0 ms. The ForgeCut test scope peak was 858.2 MiB. The visual playhead delay observed in the earlier card 22 screenshot was not reproduced in this sample. The owner must still check voice and visual matches by watching and listening to the complete video.

No owner recording, transcript, archive or video file was added to Git. The original final-check PR contains screenshots only.

## CI after review round 1

- The normal transcription, voice proposal, MCP export and owner export Electron tests use a committed public sample and saved Whisper output. They run without a local model installation.
- Real Whisper execution remains optional with `PREZI_TEST_WHISPER=1`. Long playback and export stress checks are opt-in. CI does not establish the quality of speech recognition or owner listening.
- The playback timing test now includes frame rounding in its measurements and uses unmuted audio. The 100 ms rule on the owner's computer and visible smoothness remain open.

## Waiting for the owner

- Record real takes while using live Space control.
- Listen to the cuts and compare both retakes before approval.
- Watch the full voice-led presentation and video in ForgeCut. Confirm smooth motion, voice/visual matches and natural cut sound.
- Card 4 distribution and licence confirmation remains deferred.

Do not mark the final card complete until the owner checks pass. The results above do not establish subjective listening quality.
