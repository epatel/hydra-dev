# Adding a language

First check if you need to. On a Mac, any program can run `build/hydra --json` and read one JSON object
per line. That format is in [README.md](README.md), and it needs none of the steps below.

A reader has four parts. Only the first is generated.

| Part | From |
|---|---|
| Byte layout, start command, constants | Generated from `hydra-usb/v1.toml` |
| Opening the device and starting the data | Written by hand, step 2 |
| Calibration and the mirror fix | Written by hand from [tracking.md](tracking.md) |
| Output | The object in `controller/v1.schema.json` |

`mac/hydra.c` and `web/hydra.js` are complete examples.

## 1. Generate the definitions

In `api/generate.py`:

1. Write a function that returns the text of the new file. Start from `js_module()`, which is the
   shorter of the two. Begin the file with `NOTE`, so nobody edits it.
2. Add a line for it to the table near the end, with the path of the file:

   ```python
   {"mac/hydra_usb.h": c_header, "web/hydra_usb.js": js_module, "python/hydra_usb.py": python_module, ...}
   ```

3. Run `make api`, and commit the generated file. `make test` fails when it is out of date.

The file needs: the vendor and product IDs, the report length, both block offsets, a function that
reads one block, the scales, the button names and bits in order, a function that builds the mode
command, all `[calibration]` constants, and the version from the controller schema.

Take every number from the definitions. Watch out for these:

- All numbers are little-endian, and `int16` is signed.
- The fields are not aligned: `stick` starts at an odd offset. Read bytes. Do not lay a struct over them.

## 2. Open the device

1. Find the HID interfaces with the vendor and product ID. There are two: one has the feature report
   (usage page 1, usage 5) and one sends the motion reports (usage page 1, usage 0). Open both. Some
   systems and libraries do not tell you which is which. Then send the command to each one, and take
   motion data from the one whose reports have the right length. Sending may fail on the wrong one.
   Ignore that error if the other one accepted it.
2. Listen for one second. The device may already be sending motion data.
3. If it is not, send the mode command for `motion` as feature report 0. Repeat every 5 seconds until
   data arrives. It can take a few seconds.
4. Ignore input reports of any other length. The device starts as a gamepad and sends those too.
5. When no motion report arrives for half a second, tell your users that there is no data. After a
   second of silence, go back to step 3 of this list.
6. When you stop, you may send the command for `gamepad`, which is how the device starts. The Mac
   reader does, if it sent the start command. The browser reader does not. Both work.

With more than one base plugged in, keep separate state for each. The two interfaces of one base share
a USB location, which the Mac reader uses as `base`. WebHID does not show it, so the browser reader
numbers the interfaces it opens. Any text will do, as long as it differs between bases.

The reports have no ID. Libraries differ in how they show that: HIDAPI wants a zero byte in front of
the feature report, so you send 91 bytes, and gives you input reports without one. WebHID and IOKit
take the ID as a separate argument.

On Linux, a normal user needs a udev rule to open the device. On Windows, Razer or Sixense software can
hold the device or change its mode, so quit it. This project has not been tested on either.

## 3. Decode, track, output

1. Read both blocks. Block 0 is sensor 0 and block 1 is sensor 1.
2. Multiply by the scales, and convert the axes.
3. Run [tracking.md](tracking.md) for each sensor.
4. Output the fields of `controller/v1.schema.json`. List buttons in the order of the definition.

Do steps 1 to 3 for every report, also when you pass on only some of them.

## 4. Test it

Both files hold raw reports with the right answers. Neither came from a reader.

| File | Checks | How |
|---|---|---|
| `vectors/v1.json` | Decoding, buttons, axes and the start command | Decode each report without tracking |
| `vectors/tracking-v1.json` | Calibration, mirror fix, angle and hand | For each movement, start with fresh state, run all its reports in order, and compare after the reports named in `expect` |

Reports are 52 bytes written in hex. `motion_command` is the 90-byte command for the mode `motion`, also
in hex and without a report ID. `after_report` counts from 0, so 0 is after the first report.

Numbers must match within 0.0006. An angle also matches if all four numbers have the opposite sign.

Then add the new reader to the project:

- Run it on both files in `tests/contracts.mjs`, next to the C and JavaScript readers.
- Add it to `make test-quick`, and to the table in `cards/reader-pair.md`. From then on, a change to
  the tracking must go into every reader.
- Try it with a real Hydra. The files cannot show that the device opens.
