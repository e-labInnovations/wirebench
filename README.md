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

> **Early prototype.** Today Wirebench opens Fritzing sketches and draws the breadboard view.
> Editing, schematic and PCB views come next.

## What works

- Open a `.fzz` (or bare `.fz`) by file picker or drag and drop, or pick one of the
  44 example sketches that ship with Fritzing.
- Breadboard view: parts at their saved position and rotation, bendable LED/resistor legs,
  straight and curved wires, notes. Pan with drag, zoom with the wheel or the zoom controls.
- Click anything on the board to see its details in the inspector.
- Parts bin: search and preview the breadboard artwork of the whole Fritzing library.
- Command palette (⌘K / Ctrl+K) for examples and actions, light and dark themes,
  works on phones.
- Custom parts bundled inside a `.fzz` are used before the library, as in Fritzing.

Keyboard: `⌘O` open, `⌘K` palette, `F` fit, `+` / `-` zoom, `0` 100%, `B` parts bin,
`I` inspector, `/` search parts, `Esc` clear selection.

## Not yet

- Generated parts (pin headers, DIP ICs, stripboard, perfboard, mystery part) are built by
  Fritzing's C++ code rather than stored as SVG, so they are skipped for now. The inspector
  lists anything that was not drawn.
- Editing and saving, schematic view, PCB view.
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
