# hydra-dev

Brings the Razer Hydra (a 2011 magnetic motion controller) back to life without Razer's software:
a reader, a 3D view and a duck shooting game. The Mac version is a C reader plus a small Python
server. The browser version is one HTML file that talks to the device through WebHID and is meant
to work on Windows too. No frameworks except a committed copy of three.js, and no package manager.

## Commands

- List: `make help`
- Play: `make game`. 3D view: `make view`. Both need the Hydra
- Browser version: `make web`, then open `hydra-web.html` in Chrome or Edge
- Test: `make test` (no Hydra needed; Node 22 or newer, and Chrome). Without Chrome: `make test-quick`.
  One test: `node tests/readers.mjs` after `make build/read_reports`
- Live data as text: `make hydra`, then `build/hydra`, or `build/hydra --json` for programs

Generated, do not edit: `hydra-web.html` (from `web/`, run `make web`), and `mac/hydra_usb.h`,
`web/hydra_usb.js` and `api/README.md` (from the definitions in `api/`, run `make api` first).

## Cards

- [hydra-hardware](cards/hydra-hardware.md) — anything about the device itself: USB, report bytes, axes, mirrored or flipped positions, the dents, wrong angles
- [reader-pair](cards/reader-pair.md) — changing mac/hydra.c, web/hydra.js, a page, a data format or its version, or how the browser version is built
- [aim-calibration](cards/aim-calibration.md) — crosshairs or shots land in the wrong place, or changing the five-target step

When you commit a change that adds non-obvious logic, settles an architectural choice,
or makes a card above wrong, update or add the card in that commit and keep this index
in sync. Proposed diffs and answers need no card edits. Cards stay self-contained: no
card links to another.

@CARDS.md
