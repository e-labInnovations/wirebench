// A JSON code editor (CodeMirror) for the designer's JSON tab: syntax colours, line numbers,
// bracket matching, folding, auto-indent and inline errors. Loaded only when the tab opens.
import { basicSetup } from 'codemirror'
import { EditorView, keymap } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { indentWithTab } from '@codemirror/commands'
import { json, jsonParseLinter } from '@codemirror/lang-json'
import { linter, lintGutter } from '@codemirror/lint'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'

/** Colours come from CSS variables, so the editor follows the light and dark themes. */
const theme = EditorView.theme({
  '&': {
    color: 'var(--ink)',
    backgroundColor: 'var(--sunken)',
    border: '1px solid var(--line-strong)',
    borderRadius: '6px',
    fontSize: '12.5px',
    height: '100%',
  },
  '&.cm-focused': { outline: '2px solid var(--blue)', outlineOffset: '-1px' },
  '.cm-scroller': { fontFamily: "ui-monospace, 'SF Mono', Menlo, monospace", lineHeight: '1.5' },
  '.cm-content': { caretColor: 'var(--ink)', padding: '8px 0' },
  '.cm-cursor': { borderLeftColor: 'var(--ink)' },
  '.cm-gutters': { backgroundColor: 'var(--sunken)', color: 'var(--muted)', border: 'none', borderRight: '1px solid var(--line)' },
  '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--blue) 7%, transparent)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--ink)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'color-mix(in srgb, var(--blue) 28%, transparent) !important' },
  '.cm-matchingBracket': { backgroundColor: 'color-mix(in srgb, var(--blue) 22%, transparent)', outline: 'none' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--surface)', border: '1px solid var(--line)', color: 'var(--muted)' },
  '.cm-tooltip': { backgroundColor: 'var(--raised)', border: '1px solid var(--line)', color: 'var(--ink)' },
  '.cm-diagnostic-error': { borderLeftColor: 'var(--red)' },
  '.cm-searchMatch': { backgroundColor: 'color-mix(in srgb, #f5c400 35%, transparent)' },
  '.cm-panels': { backgroundColor: 'var(--surface)', color: 'var(--ink)' },
})

const colours = HighlightStyle.define([
  { tag: t.propertyName, color: 'var(--code-key)' },
  { tag: t.string, color: 'var(--code-string)' },
  { tag: t.number, color: 'var(--code-number)' },
  { tag: [t.bool, t.null], color: 'var(--code-keyword)' },
  { tag: [t.brace, t.squareBracket, t.separator, t.punctuation], color: 'var(--muted)' },
])

export interface CodeEditor {
  get value(): string
  set value(v: string)
  /** Re-indent the JSON neatly (when it parses). */
  format(): boolean
  focus(): void
}

export function jsonEditor(parent: HTMLElement, value: string, onChange: (text: string) => void): CodeEditor {
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: value,
      extensions: [
        basicSetup,
        keymap.of([indentWithTab]),
        json(),
        linter(jsonParseLinter(), { delay: 250 }),
        lintGutter(),
        theme,
        syntaxHighlighting(colours),
        EditorState.tabSize.of(2),
        EditorView.contentAttributes.of({
          'aria-label': 'Part as JSON',
          spellcheck: 'false',
          autocorrect: 'off',
          autocapitalize: 'off',
          // Keep writing assistants (Grammarly and the like) out of code.
          'data-gramm': 'false',
          'data-gramm_editor': 'false',
          'data-enable-grammarly': 'false',
        }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) onChange(u.state.doc.toString())
        }),
      ],
    }),
  })
  return {
    get value() {
      return view.state.doc.toString()
    },
    set value(v: string) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: v } })
    },
    format() {
      try {
        const pretty = JSON.stringify(JSON.parse(view.state.doc.toString()), null, 2)
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: pretty } })
        return true
      } catch {
        return false
      }
    },
    focus: () => view.focus(),
  }
}
