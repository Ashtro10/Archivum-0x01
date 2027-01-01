# Local image effects

Code: `sidecar/effects.mjs`, offered to CLU's model as the `image_effect` tool. Tests: `test/effects.test.mjs`.

**How:** sharp (Apache-2.0, libvips inside, already part of CLU's dependencies) decodes and encodes the picture.
Every effect is computed on the pixels, on the CPU. Nothing is downloaded, and the original is never changed.

| Effect | What it does | Time (320×200, test; 768×512, a real picture) |
| ------ | ------------ | ------------------- |
| neon | 1-bit neon-blue light on near-black, with a blue glow (the look chosen for the AI family) | 59 ms; 158 ms |
| dither | Ordered Bayer 8×8, black and white (or a chosen ink) | 14 ms; 104 ms |
| diffuse | Error diffusion: Floyd–Steinberg, or Atkinson (`options.method`) | 113 ms; 404 ms |
| halftone | Dots on a grid sized by darkness; colour dots with `options.colour` | 19 ms; 71 ms |
| pointillist | Coloured, jittered dots on a toned ground | 40 ms; 124 ms |
| pixels | Pixel art: a small grid, a k-means palette of `options.colours` colours, enlarged without smoothing | 49 ms; 48 ms |
| ascii | Characters by brightness: a `.txt` file, and a neon picture drawn from built-in 5×7 glyphs (no fonts: SVG text took 5–15 s on Windows while fonts were scanned) | 126 ms; 97 ms |
| glitch | Colour-channel offsets, displaced rows, scanlines | 43 ms; 106 ms |

- **Where the results go:** a new file in `Pictures\CLU`, or `exports\Pictures` when portable.
- **The family's bodies:** they use the same looks live in the panel (`panel/family-body.js`).

## Not done

- **Video effects:** no ffmpeg is bundled.
- **Shader (WebGL) effects on pictures.**
- **Image editing, inpainting and upscaling** with the image engine.
