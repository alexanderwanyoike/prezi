# Connect an agent

Open Prezi, then choose **View > Agent connection**. Copy the connection configuration into an MCP client that supports Streamable HTTP and custom headers. Keep Prezi open. The copied JSON has this shape; the actual clipboard value contains your private token:

```json
{
  "mcpServers": {
    "prezi": {
      "type": "http",
      "url": "http://127.0.0.1:39471/mcp",
      "headers": { "Authorization": "Bearer YOUR_PRIVATE_TOKEN" }
    }
  }
}
```

The endpoint binds only to 127.0.0.1. Host and Origin guards reject non-local browser origins. The token stays in the main process and a private `mcp-token` file inside Electron's user-data directory. `mcp-connection.json` in the same directory supports local client discovery; both files use private permissions on Linux/macOS. They are not part of a `.prezi` archive. The dialog displays the address, without displaying the token.

The default port is 39471. Set `PREZI_MCP_PORT` to another available port before starting if necessary. Port 0 chooses a free port, useful for isolated verification. A failed MCP startup leaves the editor usable and is reported in the connection dialog. Use the newly copied configuration after changing the port or profile. Connection discovery is valid only while that app instance is running.

## Tools

| Tool             | Purpose                                                                              |
| ---------------- | ------------------------------------------------------------------------------------ |
| `read_project`   | Identity, ordered slide summaries, source paths/lengths, revision and history labels |
| `read_slide`     | Full properties and reveals for one stable slide ID                                  |
| `read_view`      | Selected slide/element and current presentation position                             |
| `select_element` | Select in the editor without navigating the presenter or editing content             |
| `read_source`    | Stored project source, default 16,000 characters per chunk, maximum 64,000           |
| `edit_project`   | One labelled atomic edit batch with revision and request ID                          |
| `import_media`   | Register an absolute local image/video path as one reversible edit                   |
| `undo` / `redo`  | Shared content history with revision guards and retry IDs                            |

Editable text element IDs are `<slide UUID>:heading` and `<slide UUID>:body`. Imported media uses `<slide UUID>:media`. Pass null for the element to select the slide itself. Media and custom layers with declared numeric frame mappings support Canvas move/resize handles. Each completed gesture publishes one shared edit and Undo action; Escape or pointer cancellation restores the previous frame. Media controls remain independent.

For an edit, first read the latest project revision. Supply a unique request ID, a short human-readable label and operations. A stale revision or invalid operation rejects the whole batch. Agent labels appear as `Agent: <label>` in the UI. Keep related operations in one batch so the human can undo them together. Undo/redo affect the shared chronological content history, including human work; read their labels before invoking them.

If a response is uncertain, retry the exact request ID and payload. Successful edits and history operations are remembered in a bounded cache. Concurrent identical media registrations share their result. A reused ID with a different payload is rejected. Read current state after an old retry response; its revision describes the original operation. Request bodies are limited to 1 MiB and edit batches to 100 operations.

Source reads access the project's stored source map, falling back to bundled scene source for a new deck. They cannot read arbitrary filesystem paths. Custom source jobs are described below. Bounded preview-image retrieval follows separately.

## Custom Remotion scenes

`compile_scene` accepts requestId, expectedRevision, slideId, label, candidate and properties. The candidate contains a stable UUID id, name, source `{entry, files}`, fields and layers. Use a TSX entry and static imports from local source files, react, remotion or prezi. Source is limited to 32 files and 1 MB. Editable fields support text (optional multiline), number (optional min/max), color and boolean, each with a label and default. Layers declare stable id/label, an optional property and optional frame mapping `{x, y, width, height}` to numeric field names.

A component default-exports a React scene. Import SceneProps from prezi for exact generated property types; it exposes title, body, reveal, the actual reveals array, hasMedia and props. Import Text and Layer for viewer editing, and Media to render the slide's attached image or video. For example, `Text property="headline"` binds a declared text field. Layer's id matches a layer declaration. Remotion's useCurrentFrame controls the current 12-frame entrance/reveal animation; reveal is manually controlled and independent of video time.

Read `read_job` with the returned job ID until complete, failed or cancelled. Compilation and preview validation run serially, with at most three waiting jobs and 32 retained status records. Completed jobs report the accepted revision and compiler resource measurements. An uncertain retry uses the original requestId and payload. A changed candidate needs a new requestId. Cancel pending work with cancel_job; reverse accepted work through shared Undo.

The source is accepted only after type checking and isolated render validation. Failed/stale/cancelled jobs preserve the working version. `updateSceneProperties` in edit_project merges a property patch into one scene instance and validates its types/limits. Named custom element IDs are `<slide UUID>:<layer id>`. Source paths returned by read_project include `scenes/<definition UUID>/source/<file>` and `scenes/<definition UUID>/definition.json`; read_source remains bounded and never reads arbitrary disk paths. Successful custom source and instance properties persist inside portable projects.

Human drafts are exposed at `drafts/<slide UUID>/source/<file>` and `drafts/<slide UUID>/definition.json`. `setSceneDraft` in edit_project retains incomplete source without replacing the working scene. compile_scene accepts optional expectedDefinitionVersion (UUID or null) and consumeDraft. Agent installs preserve drafts by default; set consumeDraft only when deliberately applying that human draft. Working definitions include a fresh version UUID after every accepted installation.

read_project includes the resolved presentation theme. Use setTheme with a partial patch in edit_project; it is one shared history action. Custom SceneProps.theme includes deck colours, padding, motion defaults, and resolved fontFamily/monoFamily strings.

## Project fonts

read_project lists registered font IDs, names, format, provenance and notice length. read_font({fontId}) returns one retained notice (maximum 65,536 characters). import_font accepts requestId, expectedRevision, absolute path and optional credit {provenance, license}. Retry with identical input. Use a setTheme patch with bodyFont or monoFont set to that UUID to select it. updateFont edits supplied credit metadata. Font imports are limited to 16 MiB input and declared WOFF/WOFF2 decoded size of 64 MiB; only 16 registrations are allowed per project.

## Resource replacement

Images are checked before import and resource serving: 32 MiB, 8192 pixels per side and 33,554,432 pixels overall, with at most 512 KiB of header data read. PNG/JPEG/WebP/GIF headers must match their extension. Invalid images leave the revision and history unchanged.

import_media accepts optional credit {provenance, license} and replace: true. Replacement retains the old frame/playback/credits, requires the same image/video kind and registers a new resource identity. updateMedia can edit provenance and licence text. import_font accepts replaceFontId to replace one registration, retain its supplied credits and update body/detail theme references atomically. Both replacement routes use the same request-ID retry and revision rules as normal imports. Undo restores the original resource references.

Focused editor text and numeric properties follow accepted MCP updates. Valid numeric values commit while typing; unfinished invalid drafts are retained with an explicit conflict notice. updateMedia.frame accepts partial coordinates and merges them with the current frame before validating bounds, so clients should send only the components they intend to change.

## Preview capture

`capture_preview({requestId: "preview:<unique ID>", expectedRevision, slideId, reveal})` captures any slide at held frame 11, including custom scenes, deck fonts and media. It leaves the human view, selection, playback, revision and Undo history untouched. Poll `read_job`, then call `read_preview({jobId})` for JPEG image content. `cancel_job` cancels queued or active capture. Retrying identical input reuses the job.

Compilation/validation and captures share one serial queue with at most three waiting jobs. Captures use a muted offscreen renderer, a 10-second deadline and 960 × 540 JPEG output capped at 1 MiB. Linux renderer limits default to 512 MiB, zero swap and one CPU after preparation; `PREZI_SCENE_MEMORY_MB` configures 256 to 1024 MiB before startup. Other platforms retain process isolation and deadlines. Preview records expire after 16 entries or 4 MiB of image text; the editor retains at most 2 MiB. Previews are temporary. Use the camera control above the slide list to update the selected thumbnail; edits invalidate its image without starting background renders.

## Transition source

`compile_transition` accepts a `transition:` requestId, expectedRevision, label, candidate `{id, name, source, fields}` and properties. Optional expectedVersion guards the working definition; consumeDraft is explicit. Retry identical input and poll `read_job`; `cancel_job` cancels queued/running work. Source, properties and validated samples persist as one shared Undo action. Errors and stale revisions retain the previous working transition.

Default-export a function using `TransitionProps` and `TransitionStyle` from `prezi`. Inputs are progress (0 to 1), direction (`entering`/`exiting`), navigation (`advance`/`back`) and generated typed props. Remotion interpolation and easing functions are available; React hooks require a component context and do not belong in this function.

Outputs are numeric: opacity 0 to 1, x/y in slide percentages from -200 to 200, scale 0.1 to 4, rotate in degrees from -360 to 360, blur 0 to 24 pixels, and clipTop/Right/Bottom/Left from 0 to 100 percent. Missing values use the normal slide state. Entering must finish at that normal state; exiting must start there. All 61 samples for each role/navigation direction are checked in a muted, isolated worker with a 10-second evaluation deadline. Compilation/evaluation share the existing serial queue. Presentation plays the accepted numeric samples after the incoming scene is ready. Space/Right and Left still control slide/reveal navigation.

`read_project` exposes transition metadata and properties. `read_source` exposes `transition/definition.json` and `transition/source/<file>`. A raw saved draft uses `setTransitionDraft` and `transition-draft/` source paths. Accepted agent jobs preserve drafts by default.

Human authors use **Code > Transition**, then **Create transition code** or **Edit transition code**. Property changes enter the same saved draft as source edits and take effect through **Apply transition code**. Drafts can contain invalid source/metadata without replacing accepted playback. A changed working version blocks normal Apply; an explicit force apply uses the latest accepted version. The preceding working source and the invalid draft both survive portable save/reopen.

## Connected stage steps

Use `read_slide` to read a custom scene's optional `stage.steps`. Send `{type: "setStageSteps", slideId, steps}` in a normal `edit_project` batch to set its ordered steps. Each step has a unique UUID `id`, a nonempty `name`, `camera: {x, y, zoom}` and `moveMs`. Set optional `holdMs` for the hold length in milliseconds, including for the opening view. If omitted, it equals `moveMs`. The step end for validation is the larger of `moveMs` and `holdMs`. Each time is an integer from 0 to 3600000. The stage supports 1 to 100 steps and must fit the one-hour frame timeline. An overlong stage edit names the step that exceeds the limit. The opening view has `moveMs: 0`. Send `steps: null` to remove the stage. Save the project as `.prezi` to keep connected content.

When presenting a connected scene, Space or Right Arrow starts the next step. Left Arrow returns to the frame at which the presenter left the previous step. The hold length does not limit live playback or change the Space control. `useStep(stepId)` from `prezi` returns the number of elapsed composition frames (30 fps) since that step started, or `null` before it starts. Use Remotion interpolation to hold the final animation value. The live clock has a one-hour limit. `read_view` exposes the active `stepId` while the stage is open.

Wrap the moving world in `<Camera>` from `prezi`. The camera uses the saved step coordinates in composition pixels and a zoom from 0.1 to 8. Inside the camera, `<Depth factor={0.3}>` moves a far layer less than a near layer with factor 1. A new step samples the current camera position before starting its move. The calculation uses Remotion's cubic easing and the composition frame, so the same starts and frame give the same position. Change the steps through MCP to update the camera during playback.

## Shared project images

Use `import_image` with an absolute path, the current revision, a request ID and optional `credit`. The project supports 32 images. The same 32 MiB, 8192-pixel and 32-megapixel limits as slide images apply. Read `read_project.project.images` for IDs and credits. In a custom scene, use `<ProjectImage id="image UUID" alt="Description" style={{width: 640}} />`. Missing or unreadable images cause a scene error. Images use the version 2 archive and move with the project.

Connected scene compilation checks the start, middle and end of each step, including the opening view when it has a hold length. The check uses a fixed sequence of step starts with each step end determined by the move time and hold length. It rejects a sequence that exceeds the one-hour frame limit. Each frame reply must identify the requested frame and request ID. A failed check includes the step name and elapsed time, and retains the previous working source.

For a connected slide, send `stepId` and `timeMs` to `capture_preview` with the current revision and unique request ID (prefix `preview:`). The time is relative to the start of that step and must be from zero through the larger of its move time and hold length. An omitted step and time select frame zero of the opening view. The completed `read_preview` response identifies the step, time and exact frame. Older slides still use `reveal`.

## Voice takes

Use `import_take` with an absolute local audio path, `expectedRevision` and `requestId`. Prezi validates and copies the original recording. Read `read_project.project.takes` for stable IDs, names, extensions and durations in milliseconds. A project supports 32 takes, up to 512 MiB and one hour each. Supported file types are WAV, MP3, M4A, AAC, FLAC, OGG, Opus, WebM and 3GP. FFmpeg and ffprobe must be installed. Each import is one Undo action. The original is not modified. Takes travel in the version 2 archive.

## Local transcription

Install Whisper CLI v1.9.6 and the multilingual base model. Prezi does not download them. On Linux the default paths are `~/.local/share/prezi/tools/whisper-cli` and `~/.local/share/prezi/models/ggml-base.bin`. Set `PREZI_WHISPER_CLI` and `PREZI_WHISPER_MODEL` to override these with absolute paths before launching Prezi. FFmpeg converts a copy to mono 16 kHz PCM and measures pauses of at least 0.7 s below -40 dB. Whisper hears only the speech parts of at least 300 ms, each with 150 ms of padding, so that long pauses do not move the word times. Prezi then moves each word time back to the original recording. A word does not continue over a removed pause. A word with no length ends where the next word starts. Whisper uses CPU, two threads, DTW base and full JSON. The current command uses English.

Call `transcribe_take` with `takeId`, `expectedRevision` and a unique `transcript:` request ID. Poll `read_job` or use `cancel_job` with the same ID. The complete job installs one immutable transcript file and registers its ID and word count on the take. It refuses a changed or missing original take, but permits unrelated edits. Use `read_transcript` with the take ID, zero-based `offset` and `count` (up to 200 words). Each word contains its position, text and start and end times in milliseconds. The times are estimates, not approved cuts. Undo changes only the file registration. The project archive includes the file.

Whisper DTW supplies one experimental alignment point per token, not a start and end pair. Prezi requires valid DTW metadata and uses the full JSON token start and end offsets for cut boundaries. The public saved output fixture verifies this distinction. The alignment point is not a replacement for a word interval.

Voice tracks use ordered cuts from the copied recordings. The shared join operation uses FFmpeg `aresample`, sample-based `atrim`, `asetpts`, linear `afade` and the safe concat demuxer. It creates mono 48 kHz PCM16 WAV; each cut has up to 5 ms of fade at both ends without changing its length. A track has at most 100 cuts and one hour of audio. The joined file is temporary and is never saved in the project. The same operation is used for later listening, playback and export.

### Suggest cuts

Call `suggest_cuts` with a `cuts:` request ID, current revision, take ID, and zero-based `firstWord` and `lastWord` from the transcript. Poll `read_job` or use `cancel_job`. Prezi checks up to 500 ms outside each word boundary, within the recording and before any adjacent word. It uses FFmpeg `silencedetect` to find pauses of at least 80 ms below -40 dB. The response has suggested `startMs` and `endMs` and a source for each. A `word` source means no suitable pause was found, so that suggestion is less certain. The agent may adjust the times. This operation never changes the project. The owner must listen to every cut before approving it.

## Voice proposals

Call `propose_voice_track` with a `proposal:` request ID, the current revision, a connected slide ID and an ordered list of phrases. Each phrase has its own UUID `id`, `takeId`, zero-based `firstWord` and `lastWord`, and exact `startMs` and `endMs` in the original recording. Adjust a cut by submitting a new proposal with the same phrase IDs. The boundaries must be within 500 ms of and overlap the chosen words. The track has at most 100 phrases, at most one hour, and a session has at most four active proposals.

Poll `read_job` with the proposal ID. Completed proposals contain the exact phrase list and audio length. The audio is a temporary WAV file. A project revision change marks an active proposal stale and deletes its audio. `cancel_job` discards a proposal. The project and Undo history do not change. Proposals and their temporary audio are lost on exit. The agent can propose, but cannot approve a track. Only the owner can approve it in Prezi.

Only the owner interface can approve a voice proposal. The Voice review section compares the current and proposed WAV files one at a time. Approve saves exactly the played proposal in `slide.stage.phrases` in one Undo action. Reject changes no saved content. A stale proposal cannot be approved. Generic project edits cannot add, remove or replace approved phrases; changing connected steps preserves them. A slide with approved voice cannot be deleted or duplicated through a generic edit. Shared Undo and Redo remain available.

## Link steps to words

Use the `setStageLinks` operation in `edit_project` with the current revision and an array of `stepId`, `phraseId` and zero-based `wordPosition`. Each step after the opening needs one link to a word in an approved phrase. Phrase IDs distinguish repeated parts of the same recording. The operation does not edit the phrases. A voice approval updates phrases and any affected links in one Undo action.

Use `read_voice_timeline` with a slide ID and the current revision. It reports the total duration, frame count, exact step start times and any missing, cut, flagged or out-of-order links. Start time is the length of all earlier phrases plus the word start minus the phrase start. The opening starts at zero; later steps start on the first 30 fps frame at or after their linked word.

Use `capture_preview` with absolute `voiceTimeMs` instead of `stepId` and `timeMs`. The preview uses the same voice timeline at the corresponding frame. It fails when any link has a problem. Fix the links before trying voice-led playback or export.

## Retakes

Call `propose_retake` with a `proposal:` request ID, the current revision, slide ID, approved `phraseId`, and the zero-based first and last word positions for the old line. Supply `replacement` with a transcribed take ID, first/last word positions and exact start/end times. Prezi retains the old words and audio outside the line, except for excess silence at the new split boundaries. If a transcript gap is longer than 500 ms, Prezi keeps at most 500 ms of that gap next to a retained phrase. The owner can hear the result before approval. It keeps the line identity for the replacement. It moves a link only when the word occurs exactly once in both lines, ignoring capital letters and punctuation. Other links are flagged and shown in the owner review. Later linked words retain their identities and get new start times from the changed phrase lengths.

Poll `read_job` and use `cancel_job` as with a normal voice proposal. The proposal reports updated phrases, links and link problems. It changes no saved data until the owner compares and approves it in Prezi. One Undo restores the original phrases and links. Rejected and stale proposals do not change the project.

## Export a voice-led scene

Call `export_scene` with a unique `export:` request ID, the current `expectedRevision`, the connected `slideId`, and an absolute `path` ending in `.mp4`. Existing files are never replaced by the agent. One export can be queued or running. A changed request needs a new ID.

Poll `read_job` with the export ID. The job reports the saved revision, path, state, captured frames and total frames. A complete job also reports the render and encoder peak memory on Linux and elapsed time. Call `cancel_job` with that ID to stop the job. The export uses a frozen scene and copied assets. A revision change before the snapshot is ready causes a conflict, and changes after that point do not alter the captured scene.

Prezi refuses missing voice links and writes the MP4 to a temporary directory beside the final path. The same 30 fps voice timeline used for playback and previews controls each frame. FFmpeg receives one 1920 x 1080 BGRA image at a time and joins it with the approved 48 kHz voice track. The exported video must pass FFprobe's stream, dimension, frame count, frame rate, duration and audio checks before Prezi publishes it without replacing an existing file. Failure or cancellation removes temporary audio, media snapshots and unfinished video. No project content or history changes.
