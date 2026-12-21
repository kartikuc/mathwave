# MathWave

A browser music studio built around mathematics. You type an equation, hear it, put it on a track next to drums, bass and keys, arrange the song, and export it.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # production build in dist/ (preview with: npx vite preview)
npm test           # parser unit tests
```

Use a recent Chromium-based browser (Chrome, Edge, Brave). Click once anywhere to start audio. Press **Space** to play the demo song.

## Layout

- `src/math`: safe expression parser and compiler (does not use eval)
- `src/audio`: engine (lookahead scheduler), instruments (subtractive synth, drums, physical models), effects, mixer, offline render, AudioWorklet recorder
- `src/state`: zustand store, types, presets, demo project
- `src/views`: Studio, Arrangement, Piano Roll, Drum Sequencer, Math Synth, Synth Lab, Mixer, Assistant
- `src/util`: music theory, assistant generators, WAV and MIDI encoding
- `src/persist`: IndexedDB storage
