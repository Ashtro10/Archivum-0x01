# Hardware detection and backend choice

Code: `sidecar/hardware.mjs`. Tests: `test/hardware.test.mjs`. Windows is simulated in those tests with what its
PowerShell query returns on three kinds of laptop; the run on the test machine itself is real.

## What CLU detects (and how)

| Item | Windows | Linux |
| ---- | ------- | ----- |
| CPU instruction sets (SSE3 to AVX-512) | `IsProcessorFeaturePresent`, the OS's own answer, through koffi | `/proc/cpuinfo` flags |
| CPU model, cores, threads | Win32_Processor | `os.cpus()` |
| RAM | `os.totalmem()` | same |
| GPUs: vendor, model, driver | Win32_VideoController | `/sys/class/drm` |
| Dedicated graphics memory | The driver's registry value (`HardwareInformation.qwMemorySize`) | Not read |
| Shared graphics memory | Estimated as Windows' default (up to half the RAM), and said to be an estimate | None |
| Vulkan | `vulkan-1.dll` plus a GPU that isn't Microsoft's basic adapter | `libvulkan.so.1` plus a GPU |
| DirectX 12 | Runtime present on Windows 10 and later; feature level not measured | None |
| ONNX Runtime providers | What the bundled runtime reports (CPU; DirectML where bundled) | Same |
| NPU | Listed if Windows reports a compute accelerator; present only, no model assumed to run on it | None |
| Free storage | On CLU's data drive | Same |

- **Speed:** one PowerShell call on Windows. 15 ms on the test machine.
- **When:** 4 seconds after CLU starts, in the background.
- **Where:** kept per computer in `Data/hardware.json`, keyed by a hash of the hardware (no computer or user name).

**Moving a portable drive to a different computer** is noticed: it's logged, and CLU says so when asked about the
hardware.

## Choosing a backend (the image engine)

1. **Builds measured on this computer** come first, fastest first, whatever the vendor.
2. **Then, from what was detected:** CUDA for an NVIDIA GPU, then Vulkan.
3. **Last, a CPU build** matching the instruction sets (AVX-512, AVX2, AVX or none). It works on every computer.

Nothing assumes AMD, NVIDIA, Intel, an NPU or dedicated memory. ROCm and CUDA are never required.

The installer now picks the CPU build by instruction set, instead of always AVX2.

## Asking

"What hardware does this computer have?" is answered with no model call: what was detected, and the image
builds in order, each marked measured or "not measured here".

## Not done

- **Benchmarks:** `recordBench` exists but is not called after a generation yet, so every build is still "not
  measured here".
- **DirectX 12 feature level** is not measured.
- **DirectML and Windows ML** are reported when the runtime lists them, but nothing runs on them yet.
- **The NPU** is not used.
- **Real Windows laptops:** none has run the detector yet. The Windows path is tested only with simulated
  PowerShell output.
