// The part designer window: a form, the raw JSON, and an "Ask an AI" helper, all editing one
// PartSpec, with a live preview on a 0.1 in grid.
import { aiPrompt, blankSpec, normalize, parseSpecText, validate, type PartSpec, type PinRow, type Side } from './spec'
import { breadboardSvg, pcbSvg, pinsOf, schematicSvg } from './generate'
import { PartPreview } from './preview'
import type { CodeEditor } from './code'
import { icon } from '../ui/icons'

export interface DesignerHooks {
  /** Save the part to My parts (and replace an earlier version with the same id). */
  save: (spec: PartSpec) => Promise<void>
  /** Download the part as a .fzpz. */
  download: (spec: PartSpec) => Promise<void>
}

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...kids: (Node | string)[]) => {
  const el = document.createElement(tag)
  const { class: cls, ...rest } = props
  if (cls) el.className = cls
  Object.assign(el, rest)
  el.append(...kids)
  return el
}

/** Keep spell checkers and writing assistants (Grammarly) out of code fields. */
function noAssist(el: HTMLElement) {
  el.spellcheck = false
  el.setAttribute('autocorrect', 'off')
  el.setAttribute('autocapitalize', 'off')
  el.setAttribute('data-gramm', 'false')
  el.setAttribute('data-gramm_editor', 'false')
  el.setAttribute('data-enable-grammarly', 'false')
}

export class Designer {
  private dialog: HTMLDialogElement
  private spec: PartSpec = blankSpec()
  private body: HTMLElement
  private preview: PartPreview
  private meta: HTMLElement
  private problems: HTMLElement
  private code: CodeEditor | null = null
  private saveBtn: HTMLButtonElement
  private dlBtn: HTMLButtonElement
  private hooks: DesignerHooks
  private aiWhat = ''
  private aiAnswer = ''

  constructor(hooks: DesignerHooks) {
    this.hooks = hooks
    this.dialog = h('dialog', { class: 'designer' })
    this.dialog.setAttribute('aria-labelledby', 'designer-title')
    const tabs = h('div', { class: 'designer-tabs', role: 'tablist' } as never)
    for (const [id, label] of [['form', 'Form'], ['json', 'JSON'], ['ai', 'Ask an AI']] as const) {
      const b = h('button', { type: 'button', textContent: label })
      b.dataset.tab = id
      b.setAttribute('role', 'tab')
      b.addEventListener('click', () => this.show(id))
      tabs.append(b)
    }
    const close = h('button', { type: 'button', class: 'icon-btn', title: 'Close' })
    close.append(icon('close'))
    close.addEventListener('click', () => this.dialog.close())
    const head = h('header', { class: 'designer-head' }, h('h2', { id: 'designer-title', textContent: 'Part designer' }), tabs, close)

    this.body = h('div', { class: 'designer-body' })
    this.preview = new PartPreview()
    this.preview.onView = () => this.refresh()
    this.meta = h('p', { class: 'muted designer-meta' })
    this.problems = h('ul', { class: 'designer-problems' })
    const side = h('div', { class: 'designer-side' }, this.preview.el, this.meta, this.problems)

    this.dlBtn = h('button', { type: 'button', class: 'btn' })
    this.dlBtn.append(icon('save'), ' Download .fzpz')
    this.dlBtn.addEventListener('click', () => this.hooks.download(this.spec))
    this.saveBtn = h('button', { type: 'button', class: 'btn primary' })
    this.saveBtn.append(icon('plus'), ' Save to My parts')
    this.saveBtn.addEventListener('click', async () => {
      this.saveBtn.disabled = true
      try {
        await this.hooks.save(this.spec)
        this.dialog.close()
      } finally {
        this.saveBtn.disabled = false
      }
    })
    const foot = h('footer', { class: 'designer-foot' }, h('p', { class: 'muted', textContent: 'Pins are placed 0.1 in apart, so the part plugs into a breadboard. It opens in Fritzing too.' }), this.dlBtn, this.saveBtn)

    this.dialog.append(head, h('div', { class: 'designer-main' }, this.body, side), foot)
    document.body.append(this.dialog)
  }

  /** Open with a new blank part, an existing part's spec, or a part described by an AI. */
  open(spec?: PartSpec, tab: 'form' | 'json' | 'ai' = 'form') {
    this.spec = spec ? normalize(spec) : blankSpec()
    this.show(tab)
    this.dialog.showModal()
  }

  private show(tab: 'form' | 'json' | 'ai') {
    for (const b of this.dialog.querySelectorAll<HTMLElement>('[data-tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === tab))
    this.body.replaceChildren(tab === 'form' ? this.form() : tab === 'json' ? this.json() : this.ai())
    this.refresh()
  }

  private update(fn: (s: PartSpec) => void) {
    fn(this.spec)
    this.refresh()
  }

  /** Re-check the spec and redraw the preview. */
  private refresh() {
    const errors = validate(this.spec)
    this.problems.replaceChildren(...errors.map((e) => h('li', { textContent: e })))
    this.saveBtn.disabled = this.dlBtn.disabled = errors.length > 0
    if (errors.length) return
    const pins = pinsOf(this.spec)
    const view = this.preview.view
    const svg = view === 'schematic' ? schematicSvg(this.spec) : view === 'pcb' ? pcbSvg(this.spec) : breadboardSvg(this.spec)
    // Drawing size in inches, from the SVG's own width/height.
    const size = /width="([\d.]+)in" height="([\d.]+)in"/.exec(svg)
    this.preview.render(svg, Number(size?.[1] ?? 1), Number(size?.[2] ?? 1), pins)
    const { width: w, height: hh } = this.spec.board
    this.meta.textContent = `${pins.length} pins · board ${w.toFixed(2)} × ${hh.toFixed(2)} in (${(w * 25.4).toFixed(1)} × ${(hh * 25.4).toFixed(1)} mm) · hover a pin for its name`
  }

  // ---------- Form ----------
  private form(): HTMLElement {
    const s = this.spec
    const wrap = h('div', { class: 'designer-form' })
    const field = (label: string, input: HTMLElement, hint?: string) =>
      h('label', { class: 'dz-field' }, h('span', { textContent: label }), input, ...(hint ? [h('small', { class: 'muted', textContent: hint })] : []))
    const text = (value: string, on: (v: string) => void, placeholder = '') => {
      const i = h('input', { class: 'prop-input', value, placeholder })
      i.addEventListener('input', () => this.update(() => on(i.value)))
      return i
    }
    const number = (value: number | undefined, on: (v: number | undefined) => void, step = 0.05, placeholder = '') => {
      const i = h('input', { class: 'prop-input', type: 'number', step: String(step), min: '0', value: value == null ? '' : String(Math.round(value * 1000) / 1000), placeholder })
      i.addEventListener('input', () => this.update(() => on(i.value === '' ? undefined : Number(i.value))))
      return i
    }

    wrap.append(
      h('h3', { textContent: 'Part' }),
      field('Name', text(s.title, (v) => (s.title = v), 'HC-SR04 Ultrasonic Sensor')),
      h('div', { class: 'dz-row' },
        field('Label prefix', text(s.label, (v) => (s.label = v), 'U'), 'U1, U2…'),
        field('Family', text(s.family, (v) => (s.family = v), 'Sensor')),
      ),
      field('Description', text(s.description ?? '', (v) => (s.description = v), 'Optional')),
      h('h3', { textContent: 'Board' }),
    )

    const color = h('input', { type: 'color', class: 'color-input', value: s.board.color })
    color.addEventListener('input', () => this.update(() => (s.board.color = color.value)))
    wrap.append(
      h('div', { class: 'dz-row three' },
        field('Width (in)', number(s.board.width, (v) => (s.board.width = v ?? 0))),
        field('Height (in)', number(s.board.height, (v) => (s.board.height = v ?? 0))),
        field('Colour', color),
      ),
    )

    const type = h('div', { class: 'seg' })
    for (const t of ['male', 'female'] as const) {
      const b = h('button', { type: 'button', textContent: t === 'male' ? 'Male pins (plug into a breadboard)' : 'Female sockets' })
      b.setAttribute('aria-pressed', String(s.pinType === t))
      b.addEventListener('click', () => {
        this.update(() => (s.pinType = t))
        for (const o of type.children) o.setAttribute('aria-pressed', String(o === b))
      })
      type.append(b)
    }
    const labels = h('input', { type: 'checkbox', checked: s.showPinLabels !== false })
    labels.addEventListener('change', () => this.update(() => (s.showPinLabels = labels.checked)))
    wrap.append(h('h3', { textContent: 'Pins' }), type, h('label', { class: 'switch' }, labels, h('span', { textContent: 'Print pin names on the board' })))

    const rows = h('div', { class: 'dz-rows' })
    const drawRows = () => {
      rows.replaceChildren(
        ...s.pins.map((r, i) => {
          const sideSel = h('select', { class: 'prop-input' })
          for (const sd of ['top', 'bottom', 'left', 'right'] as Side[]) sideSel.append(new Option(`${sd[0].toUpperCase()}${sd.slice(1)} edge`, sd, false, r.side === sd))
          sideSel.addEventListener('change', () => this.update(() => (r.side = sideSel.value as Side)))
          const names = h('textarea', { class: 'prop-input dz-names', rows: 2, value: r.names.join(', '), placeholder: 'VCC, GND, SDA, SCL' })
          noAssist(names)
          names.addEventListener('input', () =>
            this.update(() => (r.names = names.value.split(/[,\n]/).map((x) => x.trim()).filter(Boolean))),
          )
          const remove = h('button', { type: 'button', class: 'icon-btn', title: 'Remove this row' })
          remove.append(icon('trash'))
          remove.addEventListener('click', () => {
            s.pins.splice(i, 1)
            drawRows()
            this.refresh()
          })
          return h('div', { class: 'dz-pinrow' },
            h('div', { class: 'dz-row' }, field('Edge', sideSel), remove),
            field(`Pin names (${r.names.length})`, names, 'In order: left to right, or top to bottom. Comma or new line between names.'),
            h('div', { class: 'dz-row' },
              field('First pin from edge (in)', number(r.start, (v) => (r.start = v), 0.05, 'centred')),
              field('Row inset (in)', number(r.inset, (v) => (r.inset = v), 0.01, '0.05')),
            ),
          )
        }),
      )
    }
    drawRows()
    const add = h('button', { type: 'button', class: 'btn' })
    add.append(icon('plus'), ' Add a pin row')
    add.addEventListener('click', () => {
      const used = new Set(s.pins.map((r) => r.side))
      const side: Side = (['bottom', 'top', 'left', 'right'] as Side[]).find((x) => !used.has(x)) ?? 'bottom'
      s.pins.push({ side, names: ['1', '2', '3'] } as PinRow)
      drawRows()
      this.refresh()
    })
    wrap.append(rows, add)

    const n = s.features?.length ?? 0
    if (n) {
      const clear = h('button', { type: 'button', class: 'link-btn', textContent: 'Remove them' })
      clear.addEventListener('click', () => {
        s.features = []
        this.show('form')
      })
      wrap.append(h('p', { class: 'muted dz-note' }, `This part has ${n} drawing details (chips, sensors, text) from the JSON or an AI. Edit them in the JSON tab. `, clear))
    } else {
      wrap.append(h('p', { class: 'muted dz-note', textContent: 'Want chips, sensors or text drawn on the board? Use “Ask an AI”, or add them in the JSON tab.' }))
    }
    return wrap
  }

  // ---------- JSON ----------
  private json(): HTMLElement {
    const host = h('div', { class: 'dz-code' })
    const err = h('p', { class: 'prop-error', hidden: true })
    const fmt = h('button', { type: 'button', class: 'btn' })
    fmt.append(icon('code'), ' Format')
    const copy = h('button', { type: 'button', class: 'btn' })
    copy.append(icon('copy'), ' Copy')
    let t = 0
    const apply = (text: string) => {
      clearTimeout(t)
      t = window.setTimeout(() => {
        try {
          this.spec = parseSpecText(text)
          err.hidden = true
          this.refresh()
        } catch (e) {
          err.textContent = (e as Error).message
          err.hidden = false
        }
      }, 300)
    }
    // The editor is loaded on first use, so the app itself stays small.
    import('./code').then(({ jsonEditor }) => {
      this.code = jsonEditor(host, JSON.stringify(this.spec, null, 2), apply)
      fmt.addEventListener('click', () => {
        if (!this.code?.format()) {
          err.textContent = 'Fix the JSON first: it can only be formatted when it’s valid.'
          err.hidden = false
        }
      })
      copy.addEventListener('click', () => this.code && navigator.clipboard.writeText(this.code.value))
    })
    return h('div', { class: 'designer-json' },
      h('div', { class: 'dz-json-bar' }, h('p', { class: 'muted', textContent: 'Sizes in inches from the top-left corner; pins 0.1 in apart. Errors are underlined.' }), fmt, copy),
      host,
      err,
    )
  }

  // ---------- Ask an AI ----------
  private ai(): HTMLElement {
    const what = h('input', { class: 'prop-input', value: this.aiWhat, placeholder: 'HC-SR04 ultrasonic sensor, ESP32 DevKit V1 30-pin, SG90 servo…' })
    const prompt = h('textarea', { class: 'dz-prompt', readOnly: true, rows: 6, value: aiPrompt(this.aiWhat) })
    noAssist(prompt)
    what.addEventListener('input', () => {
      this.aiWhat = what.value
      prompt.value = aiPrompt(what.value)
    })
    const copy = h('button', { type: 'button', class: 'btn primary' })
    copy.append(icon('copy'), ' Copy prompt')
    copy.addEventListener('click', () => {
      navigator.clipboard.writeText(prompt.value).then(
        () => (copy.lastChild!.textContent = ' Copied'),
        () => prompt.select(),
      )
    })
    const answer = h('textarea', { class: 'dz-answer', rows: 8, value: this.aiAnswer, placeholder: 'Paste the AI’s whole answer here', spellcheck: false })
    noAssist(answer)
    answer.addEventListener('input', () => (this.aiAnswer = answer.value))
    const err = h('div', { class: 'prop-error', hidden: true })
    const use = h('button', { type: 'button', class: 'btn primary' })
    use.append(icon('check'), ' Use this answer')
    use.addEventListener('click', () => {
      try {
        const spec = parseSpecText(answer.value)
        const problems = validate(spec)
        this.spec = spec
        if (problems.length) {
          // Offer the problems back to the AI.
          const fix = `Your JSON for the Wirebench part has these problems. Fix them and reply with the corrected JSON only:\n- ${problems.join('\n- ')}`
          const btn = h('button', { type: 'button', class: 'btn' })
          btn.append(icon('copy'), ' Copy a “please fix” message for the AI')
          btn.addEventListener('click', () => navigator.clipboard.writeText(fix))
          err.replaceChildren(h('p', { textContent: 'Almost: the answer has problems (listed on the right).' }), btn)
          err.hidden = false
          this.refresh()
          return
        }
        this.show('form')
      } catch (e) {
        err.replaceChildren(h('p', { textContent: (e as Error).message }))
        err.hidden = false
      }
    })
    return h('div', { class: 'designer-ai' },
      h('p', { textContent: 'Use ChatGPT, Claude, Gemini or any AI: no account or key needed here.' }),
      h('ol', { class: 'dz-steps' },
        h('li', {}, h('span', { textContent: 'Say which part you want.' }), what),
        h('li', {}, h('span', { textContent: 'Copy this prompt into the AI chat.' }), prompt, copy),
        h('li', {}, h('span', { textContent: 'Paste the AI’s answer here, then check it in the Form tab.' }), answer, use, err),
      ),
    )
  }
}
