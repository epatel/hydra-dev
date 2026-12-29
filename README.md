# hydra-dev

[![Made with Claude](https://img.shields.io/badge/made%20with-Claude-D97757?logo=claude&logoColor=white)](https://claude.com/claude-code)
[![Code health](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/epatel/hydra-dev/badges/aihealth.json)](https://github.com/epatel/ai-health)

Brings the **Razer Hydra**, a magnetic motion controller from 2011, back to life. No Razer
software, driver or SDK needed. Includes a 3D view and a duck shooting game.

## In the browser

1. Open **<https://epatel.github.io/hydra-dev/>** in desktop Chrome or Edge.
2. Quit any Razer or Sixense software. Lay both controllers in the dents on the base.
3. Click **Connect Hydra** and pick the Razer Hydra.

To play offline, download [`hydra-web.html`](hydra-web.html) and open that instead. It is one file
and talks to the device through WebHID, which Firefox and Safari
do not have. Tested on a Mac. It should also work on Windows and Linux, but that is not confirmed.
On Linux you will probably need a udev rule that gives you access to the device.

## On a Mac, without WebHID

Needs the Xcode command line tools and Python 3.

```sh
make game      # duck range
make view      # 3D view
```

**Use it in your own programs:** `make hydra && build/hydra --json` prints live data. The format is
versioned and described in [api/README.md](api/README.md). To write a reader in another language, see
[api/adding-a-language.md](api/adding-a-language.md).

`make` lists all commands. `make test` runs the tests, which need Node 22 and Chrome but no Hydra.

## The duck range

Aim both controllers at five targets and squeeze the triggers. Where the two rays cross tells the
game where your screen is. Then you have 60 seconds. Press **C** to line up the aim again.

## How it works

The base station does the tracking. One 90-byte USB command makes it stream positions. The report
format is in [api/README.md](api/README.md), its quirks in [cards/hydra-hardware.md](cards/hydra-hardware.md).

## Files

| Path | What it is |
|---|---|
| `hydra-web.html` | The browser version, built by `make web`. Do not edit |
| `web/` | Game, 3D view, browser reader and the script that packs them |
| `mac/` | Mac reader in C, the local server and the spoken axis test |
| `api/` | Definitions of the data formats, and the script that generates code and docs from them |
| `tests/` | Tests, with a recording of real movement |
| `cards/`, `CLAUDE.md`, `.claude/`, `ast.*` | Notes and tools for coding agents |

## Credits

- The USB protocol was learned from the Razer Hydra driver in [VRPN](https://github.com/vrpn/vrpn)
  by Rylie Pavlik (Boost Software License 1.0).
- 3D graphics by [three.js](https://threejs.org) (MIT, see [its licence](web/vendor/three.LICENSE)).

## Licence

[MIT](LICENSE).

Not affiliated with Razer or Sixense.
