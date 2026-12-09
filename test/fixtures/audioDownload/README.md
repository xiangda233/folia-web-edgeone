# Audio download fixtures

These files contain only a synthesized 440 Hz tone (0.15 seconds). They were generated with FFmpeg:

```powershell
ffmpeg -f lavfi -i 'sine=frequency=440:sample_rate=44100:duration=0.15' -c:a CODEC -map_metadata -1 tone.EXT
```

Codecs: MP3 `libmp3lame`, FLAC `flac`, M4A/AAC `aac`, Ogg `libvorbis`, Opus/WebM `libopus`, WAV `pcm_s16le`.
Tests use actual containers to verify embedded lyrics/artwork and unchanged audio payloads.
