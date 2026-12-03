# Whisper public test fixture

The recording is the public JFK speech sample from [whisper.cpp](https://github.com/ggml-org/whisper.cpp/tree/e96ee10008c09ab96abe35d3d34fa951dfb5f759/samples). The repository MIT licence is included. The recording is a public speech by a US government official.

The JSON is the saved full output from Whisper.cpp v1.9.6 with the base model and DTW enabled. Only the local model path is removed from the metadata. The token offsets and DTW points are unchanged.

CI exercises Prezi's media conversion, parsing, project edits and MCP using these saved tokens. Set `PREZI_TEST_WHISPER=1` to use the installed Whisper tool instead.
