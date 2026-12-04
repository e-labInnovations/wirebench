<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="branding/logo-dark.svg">
    <img src="branding/logo-light.svg" alt="Wirebench" height="64">
  </picture>
</p>

<h1 align="center">Wirebench: online Fritzing breadboard editor</h1>

<p align="center">
  Open, edit and save Fritzing <code>.fzz</code> sketches in your browser.<br>
  The full Fritzing parts library, free and open source, nothing to install.
</p>

<p align="center">
  <a href="https://wirebench.elabins.com"><b>Open Wirebench</b></a> ·
  <a href="#features">Features</a> ·
  <a href="#faq">FAQ</a> ·
  <a href="#development">Development</a>
</p>

<p align="center">
  <a href="https://wirebench.elabins.com"><img src="docs/screenshots/editor.png" alt="Wirebench editing the Fritzing Shift Register example: an Arduino Uno wired to eight LEDs and a 74HC595 on a breadboard, with the LED's colour and package in the inspector" width="900"></a>
</p>

Wirebench is a breadboard editor that runs entirely in your browser. It reads and writes the same
`.fzz` files as [Fritzing](https://fritzing.org), uses the same parts, and keeps everything it
doesn't edit untouched, so a sketch can go back and forth between Wirebench and Fritzing.

Use it to open a Fritzing project on a computer where Fritzing isn't installed, to build a quick
breadboard diagram for a class or a blog post, or to share a circuit with someone who only has a
browser (a Chromebook, a school lab, a tablet).

## Features

### Open and save Fritzing files
- Open any `.fzz` or `.fz` file by drag and drop or the Open button, or start from one of the
  44 example sketches that ship with Fritzing (Button, Melody, Shift Register, Timer…).
- Save back to `.fzz`. Only what you changed is rewritten; schematic and PCB views, traces,
  code and bundled custom parts are carried over unchanged. All 44 Fritzing examples open and
  save back with identical parts, positions, connections and properties.
- Your files never leave your computer: there is no server and no upload.

### Build circuits on a breadboard

<img src="docs/screenshots/wiring.png" alt="A new sketch with a DIP-8 chip, a green LED, a 330 Ω resistor, a 6-pin header, a straight red wire, a blue wire with a bendpoint and a curved yellow wire" width="900">

- **Thousands of parts**: the Fritzing library plus the Adafruit, SparkFun and Seeed Studio
  Fritzing libraries. Arduino boards, ESP8266 and ESP32 boards, Raspberry Pi Pico, sensors,
  displays, motors, LEDs… Search the parts bin and drag a part onto the board. Parts that Fritzing
  doesn't ship are saved inside your `.fzz`, so it still opens in Fritzing.
- **Pins snap into breadboard holes**, and parts plugged into a breadboard move with it.
- **Wires**: drag from any pin or hole. Drag the middle of a wire to add a bendpoint,
  `⌘`/`Ctrl`-drag to curve it, double-click a bendpoint to remove it. Fritzing's 13 wire colours,
  or any colour with the colour picker or a hex value.
- **Bendable legs** on LEDs, resistors and capacitors: drag a leg's end into another hole.
- **Live connections**: green marks connected pins and holes, red marks a loose wire end.
- **Select, move, rotate, flip, copy, paste, duplicate, lock**, bring to front or send to back,
  undo and redo. Right-click for all of it.

### Part properties, like Fritzing's inspector
- Set a resistor to any value (`330`, `4k7`, `1M`) and its colour bands redraw.
- Pick an LED's colour, a part's package, tolerance and so on; Wirebench swaps to the matching
  part in the same family and keeps it where it was.
- Pin headers (male, female, rounded, 1–64 pins), DIP chips (4–64 pins), perfboard and
  stripboard of any size, generated the same way Fritzing does.
- Rename parts, add notes to the sketch.

### Design your own parts
- **Part designer** (**Add part → Design a part…**): fill in a name, the board size and colour,
  and the pin rows with their labels, and watch a live preview on a 0.1 in grid. Wirebench draws the
  breadboard, schematic and PCB views and saves the part to **Mine**, or downloads it as a
  `.fzpz` that also opens in Fritzing.
- **Ask any AI**: say which part you want (for example "ESP32 DevKit V1 30-pin"), copy the
  ready-made prompt into ChatGPT, Claude or Gemini, and paste the answer back. The AI only
  describes the part; Wirebench draws it, so the pins always land 0.1 in apart and plug into a
  breadboard. If the answer has a mistake, Wirebench lists it and gives you a "please fix" message
  to send back. No account or API key needed.
- Parts you design can be opened and edited again; sketches that use them update.

### Your own parts
- **Import custom parts** from `.fzpz` files (the format Adafruit, SparkFun and the Fritzing
  forum share parts in): use **Import part** in the parts bin or drop the file on the page.
- Or **import from a link**: paste a GitHub link to a `.fzpz` (for example any part in
  [Adafruit's Fritzing library](https://github.com/adafruit/Fritzing-Library/tree/master/parts)).
  Many forums don't allow other websites to download their files; for those, download the file
  and drop it on the page.
- They show up under **Mine**, stay in your browser for next time, and are saved inside any
  `.fzz` that uses them, so the sketch opens anywhere, in Wirebench or in Fritzing.

### "Open in Wirebench" links
Link straight to a sketch or a part hosted on GitHub, from a README, a tutorial or a forum post:

```
https://wirebench.elabins.com/?open=<link to a .fzz>
https://wirebench.elabins.com/?part=<link to a .fzpz>
```

For example, [open Fritzing's Button example](https://wirebench.elabins.com/?open=https%3A%2F%2Fgithub.com%2Ffritzing%2Ffritzing-app%2Fblob%2Fdevelop%2Fsketches%2Fcore%2FButton.fzz).
A part link asks before adding the part to My parts. Every part drawing is cleaned of scripts
and external links before it's shown, so opening a link from someone else is safe.

### Export, copy and embed
- **Copy image** (`⇧⌘C`) puts the breadboard on the clipboard, ready to paste into a chat, a doc
  or slides. **Copy SVG code** for the vector version.
- Download the breadboard as **PNG** at **1x, 2x, 3x or 4x** (1x is its size at 100% zoom; the
  menu shows the exact pixel size) or as **SVG**, for documentation, slides and posts.
- **Parts list (BOM)** as a printable HTML page with a shopping list, or as CSV for a spreadsheet.
- **Embed** a breadboard in a blog post, a course page or Notion: **Export → Embed in a web page**
  writes the `<iframe>` code for a sketch hosted online (for example on GitHub). Readers can pan
  and zoom, and open it in Wirebench; nothing can be edited.

```html
<iframe src="https://wirebench.elabins.com/?embed&open=https%3A%2F%2Fgithub.com%2Ffritzing%2Ffritzing-app%2Fblob%2Fdevelop%2Fsketches%2Fcore%2FButton.fzz"
        title="Button breadboard (Wirebench)" width="100%" height="500"
        style="border:1px solid #dde1e8;border-radius:8px" loading="lazy" allow="fullscreen"></iframe>
```

### Comfortable to use
- Light and dark themes, a command palette (`⌘K` / `Ctrl+K`) for examples and actions, and
  keyboard shortcuts for everything.
- Works on phones and tablets.

<p>
  <img src="docs/screenshots/dark.png" alt="Wirebench in dark mode showing the Fritzing Timer example with two DIP chips and two 7-segment displays" width="592">
  <img src="docs/screenshots/phone.png" alt="Wirebench on a phone showing the Fritzing Button example" width="178">
</p>

### Keyboard shortcuts

| Action | Keys |
|---|---|
| Open, save | `⌘O`, `⌘S` |
| Undo, redo | `⌘Z`, `⇧⌘Z` |
| Command palette | `⌘K` |
| Select all | `⌘A` |
| Cut, copy, paste, duplicate | `⌘X`, `⌘C`, `⌘V`, `⌘D` |
| Copy breadboard image | `⇧⌘C` |
| Rotate | `R` (`⇧R` the other way) |
| Flip | `H`, `V` |
| Lock | `⌘L` |
| Bring to front, send to back | `⇧⌘]`, `⇧⌘[` |
| Delete | `Delete` / `Backspace` |
| Nudge | arrow keys (`Shift` for 1 in) |
| Pan | scroll, Space-drag, or middle-drag |
| Zoom | pinch or `⌘`-scroll, `+` / `-`, `0` for 100%, `F` to fit |
| Parts bin, inspector, search parts | `B`, `I`, `/` |
| Show all shortcuts | `?` |

On Windows and Linux use `Ctrl` for `⌘`. Press `?` in the app for the full list.

## FAQ

**Can I open Fritzing files online without installing Fritzing?**
Yes. Open [wirebench.elabins.com](https://wirebench.elabins.com) and drop your `.fzz` file on
the page. It runs in any modern browser on Windows, macOS, Linux, ChromeOS and tablets.

**Will Fritzing still open files saved by Wirebench?**
That is the goal. Wirebench saves the standard `.fzz` format, only rewrites what you changed,
and leaves schematic and PCB data as it was. If you find a file that doesn't round-trip, please
[open an issue](https://github.com/e-labInnovations/wirebench/issues) and attach it.

**Does it have a schematic or PCB view?**
No. Wirebench is focused on the breadboard. Schematic and PCB data in your file is kept, so you
can still lay out the PCB in Fritzing.

**Is it free?**
Yes, free and open source under the MIT licence. There's no account and nothing is uploaded.

**Can I use my own custom parts?**
Yes. Import a `.fzpz` part file with **Import part** in the parts bin (or drop it on the page).
Custom parts inside a `.fzz` you open work too, and sketches you save carry their custom parts
with them.

**Is Wirebench made by the Fritzing team?**
No. It's an independent project that uses Fritzing's open file format and parts library.

## Development

Wirebench is a static site built with TypeScript and [Vite](https://vite.dev), with no framework.

```sh
npm install
npm run fetch:parts     # Fritzing parts library + examples into vendor/ (pinned commits)
npm run index:parts     # builds public/generated/*.json from vendor/
npm run dev             # http://localhost:5173
```

`npm run build:site` makes the deployable site in `dist/`: the app plus only the Fritzing files
it uses (breadboard images, part definitions, examples, about 170 MB). Pushing to `main` deploys
to GitHub Pages through [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml).

The parts library is fetched at a pinned commit and not stored in this repository. To update it,
change the commit refs in [`scripts/fetch-vendor.mjs`](scripts/fetch-vendor.mjs).

## Branding

The logo, app icons (32, 180, 192, 512 px) and a 1280×640 social preview are in
[`branding/`](branding/). The mark is a jumper wire bent into a W between a blue and a red
power rail.

## Credits

Parts, example sketches and part data come from the [Fritzing](https://fritzing.org) project
([fritzing-parts](https://github.com/fritzing/fritzing-parts),
[fritzing-app](https://github.com/fritzing/fritzing-app)) and are licensed under
[CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). They are fetched at build time
and served with the site, not stored in this repository. Wirebench is not affiliated with or
endorsed by the Fritzing project.

Extra parts come from the [Adafruit Fritzing Library](https://github.com/adafruit/Fritzing-Library)
(CC BY-SA 3.0), [SparkFun Fritzing Parts](https://github.com/sparkfun/Fritzing_Parts) and
[Seeed Studio Fritzing parts](https://github.com/Seeed-Studio/fritzing_parts) (both
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)), by their respective authors.
Wirebench isn't affiliated with these companies.

Icons by [Lucide](https://lucide.dev) (ISC). Typeface
[Instrument Sans](https://fonts.google.com/specimen/Instrument+Sans) (OFL).

## License

Wirebench's own code is [MIT](LICENSE).
