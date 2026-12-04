<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="branding/logo-dark.svg">
    <img src="branding/logo-light.svg" alt="Wirebench" height="64">
  </picture>
</p>

<p align="center">
  Fritzing-compatible electronics design in your browser.<br>
  Open <code>.fzz</code> sketches, browse the Fritzing parts library, and (soon) edit and save them back.
</p>

> Wirebench is a breadboard editor. It opens and saves Fritzing `.fzz` files, but has no
> schematic or PCB view: that data is kept in the file untouched, for Fritzing to use.

## What works

- **New sketch** with a half-size breadboard, or open a `.fzz` / `.fz` (file picker, drag and
  drop, or one of the 44 example sketches that ship with Fritzing).
- **Place parts** by dragging them from the parts bin (or "Add to board" in the inspector).
  Pins snap into breadboard holes; elsewhere parts snap to the 0.1 in grid.
- **Move** parts; parts plugged into a breadboard move with it, and wires attached to anything
  you move follow along.
- **Wire** by dragging from any pin or breadboard hole. Wire ends snap onto connectors; drag an
  end to reconnect it, pick a colour in the inspector.
- **Bend wires** the Fritzing way: drag the middle of a wire to add a bendpoint, drag a
  bendpoint to move it, double-click to add or remove one. `⌘`/`Ctrl`-drag curves a wire instead
  ("Curvy wires" swaps the two). `Alt`-drag moves a wire segment. Bendpoints are saved as wire
  pieces joined end to end and curves as `<bezier>`, exactly as Fritzing stores them, and a
  bendpoint over a breadboard hole doesn't plug into it.
- **Select** with a click, Shift-click, or by dragging a box on empty canvas; `⌘A` selects all.
  Drag any selected item to move the group.
- **Rotate** (`R`, `Shift+R`), **flip** (`H`, `V`, where the part allows it), bring to front or
  send to back, **lock** in place (`⌘L`), **cut/copy/paste/duplicate** (`⌘X/C/V/D`), delete,
  nudge with arrow keys, **undo/redo**. Right-click for all of these.
- Scroll or two-finger drag pans; pinch or `⌘`-scroll zooms; Space-drag or middle-drag pans.
- **Part properties** as in Fritzing's inspector: pick a colour, package, tolerance and so on.
  Values from Fritzing's `properties.xml` are stored on the part (an LED is repainted in its new
  colour); other choices swap to the matching part in the same family, keeping position,
  rotation and label. Resistors take any value (`4k7`, `1M`) and their colour bands follow.
- **Bendable legs** on LEDs, resistors and the like: drag a leg's end to stretch it into
  another hole, drag its middle to add a bend, double-click a bend to remove it.
- **Labels and notes**: rename any part in the inspector; add notes from the right-click menu,
  edit their text in the inspector, drag the corner to resize. Saved as Fritzing notes.
- **Generated parts** that Fritzing builds in code: male, female and rounded pin headers
  (1–64 pins), DIP chips (4–64 pins, 300/400/600 mil), perfboard and stripboard (any size). Change
  pins, form or size in the inspector. Pin positions match Fritzing's, so they sit on the same
  holes in both.
- **Connections** are detected like Fritzing does: green marks connected pins and holes, red marks
  a loose wire end.
- **Save** as `.fzz`. Only what you changed is rewritten; schematic and PCB views, traces, code
  and bundled parts are carried over untouched. All 44 Fritzing examples save back with
  identical parts, geometry and connections.
- **Export** the breadboard as PNG (150 or 300 dpi) or SVG, and the parts list as a printable
  HTML page (with a shopping list) or CSV.
- Parts bin with search, inspector, command palette (⌘K / Ctrl+K), light and dark themes,
  works on phones.
- Custom parts bundled inside a `.fzz` are used before the library, as in Fritzing.

Keyboard: `⌘O` open, `⌘S` save, `⌘Z` / `⇧⌘Z` undo/redo, `⌘K` palette, `⌘A` select all,
`⌘X` / `⌘C` / `⌘V` / `⌘D` cut, copy, paste, duplicate, `R` / `⇧R` rotate, `H` / `V` flip,
`⌘L` lock, `⇧⌘]` / `⇧⌘[` front / back, `Delete` remove, arrows nudge (`Shift` for 1 in),
`F` fit, `+` / `-` zoom, `0` 100%, `B` parts bin, `I` inspector, `/` search parts,
`Esc` clear selection.

## Not yet

- A few generated parts are still skipped: double-row and shrouded headers, SIP chips, the
  mystery part, screw terminals. The inspector lists anything that was not drawn, and it is saved
  back unchanged. Stripboard strip cuts are kept but not shown or editable.
- Schematic and PCB views are out of scope. New parts get a position in those views (the
  breadboard one) so Fritzing can open the file; lay them out in Fritzing if you need them.
- Curved legs, rich text in notes, PDF export, netlist and SPICE export.
- Production build: the parts library is only served by the dev server so far.

## Development

```sh
npm install
npm run fetch:parts     # clones fritzing-parts + Fritzing example sketches into vendor/
npm run index:parts     # builds public/generated/parts.json and examples.json
npm run dev
```

`npm run check:sketches` reports how many breadboard parts in the example sketches resolve
to an SVG in the library (98.8% at the moment; the rest are generated parts and notes).

## Branding

Logo, app icons (32, 180, 192, 512 px) and a 1280×640 social preview live in
[`branding/`](branding/). The mark is a jumper wire bent into a W between a blue and a red
power rail. Earlier concepts are in `branding/concepts/`.

## Credits

Wirebench reads files made by [Fritzing](https://fritzing.org) and uses the
[Fritzing parts library](https://github.com/fritzing/fritzing-parts), which is licensed
under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). The parts library is
fetched at build time and not stored in this repository. Wirebench is not affiliated with
the Fritzing project.

## License

Wirebench's own code is [MIT](LICENSE).
