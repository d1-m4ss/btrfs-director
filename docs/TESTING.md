# Testing

Results of different layers are reported separately. A local test is not evidence
for native Btrfs behaviour, and a virtual machine is not physical hardware.

| Layer | What it shows | What it cannot show |
| --- | --- | --- |
| Contracts and GUI | PHP and frontend logic, with system commands simulated | Btrfs behaviour, real processes and disks |
| Native Linux (container) | Real Btrfs on file-backed loop images | Unraid integration, reboot, hardware |
| Unraid virtual machine | Installation and workflows on Unraid | Physical disks and controllers |

## Results recorded for 2026.12.28.3

These runs were made during development on 2026.12.28.3, before the public
repository was created. 2026.12.28.4 is the first public release. Since those
runs the version number and the comment at the head of `frontend/tokens.css` have
changed, and the install file now carries its update address and change notes;
the other package files and the helper binary are the same. The GUI
tests now load a stand-in host stylesheet written for this project, and the
helper build script links statically.

| Layer | Result |
| --- | --- |
| Contracts | 1374 of 1374 passed |
| GUI | 566 of 566 passed |
| Native Linux (arm64) | 32 of 32 suites passed; after that run five small PHP/JS fixes were made and only the affected `maintenance` suite was repeated |
| Unraid 7.3.3 virtual machine | All scenarios passed, some on the second run because of errors in the scenario itself |
| Upgrade and downgrade rehearsal (2026.12.28.2 ↔ 2026.12.28.3) | Passed |

The counts include tests of the development tooling and of the test virtual
machine. Those, the native suites and the virtual machine scripts are not part of
this repository, so it runs fewer tests.

## Not run

- A physical hardware matrix: different controllers, disks and pool layouts.
- On physical hardware: scrub, balance and their schedules, device operations,
  array stop, sleeping hard disks, the 2 minute limit of the size count.
- Power loss and a full fault and reboot matrix.
- A licensed Unraid array.
- Native x86_64 Linux suites (they ran on arm64; the Unraid virtual machine runs
  x86_64).

## Run the checks

Use Node `^22.22.2` or `^24.15.0`. On Node 26 the PHP contract tests do not load.

```sh
npm ci
npm test            # tests/contracts, sequential
npm run test:gui    # tests/gui
python3 tools/check-release.py
```

Contract tests run the PHP handlers in PHP/WASM with simulated commands and files.
GUI tests run the real frontend against synthetic replies. Their browser layout
checks need Google Chrome at its macOS path and are skipped elsewhere, in CI too.

## Build checks

```sh
python3 tools/build-installer.py --helper /absolute/path/btrd-fs --output artifacts/candidate
python3 tools/check-package.py artifacts/candidate
```

See [README](../README.md#build-from-source) for the helper build.
