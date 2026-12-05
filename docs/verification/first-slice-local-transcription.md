# First slice transcription setup

The Whisper setup runs on the owner's Linux computer. The phone-recording test still needs the recording that Alexander chooses.

## Tool and model

- Built [whisper.cpp v1.9.6](https://github.com/ggml-org/whisper.cpp/releases/tag/v1.9.6), commit `96ec4d98`, under the [MIT licence](https://github.com/ggml-org/whisper.cpp/blob/v1.9.6/LICENSE). The executable and model are in `.scratch/stack-1/transcription`.
- Downloaded the multilingual [`ggml-base.bin` model](https://huggingface.co/ggerganov/whisper.cpp/blob/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base.bin). The [pinned model card](https://huggingface.co/ggerganov/whisper.cpp/blob/5359861c739e955e79d9a303bcbc70fb988958b1/README.md) specifies MIT. The downloaded SHA-1 matches the [upstream model list](https://github.com/ggml-org/whisper.cpp/blob/v1.9.6/models/README.md). Its SHA-256 is `60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe`.

## Setup check

- Converted the public sample supplied with whisper.cpp to 16 kHz mono, 16-bit WAV with FFmpeg. The conversion took 0.10 seconds and peaked at 19.3 MiB.
- Ran `whisper-cli` on CPU with two threads and `--no-flash-attn --dtw base --output-json-full`. Whisper disabled DTW and logged the conflict when flash attention was enabled. After disabling flash attention, the JSON contained 25 timed tokens.
- Transcription took 2.71 seconds and peaked at 354.9 MiB. The scope enforced 1 GiB, zero swap and two CPUs. There were no memory limit or OOM events. The host had 5.5 GiB available RAM and 840 KiB free swap before transcription.

## Waiting for Alexander

- Test the chosen phone recording. Compare the text and at least ten word times with the audio. Check repeated words and “um.” Alexander listens to several cuts and decides if the result is good enough.
- Confirm how Prezi will find Whisper and the model. The proposed method is two explicit paths in local application settings. Start with version 1.9.6 and the base model. Read the full JSON with DTW enabled, and check the timing before using it for cuts or links.

The sample, transcript and all test code stay in the ignored scratch folder.
