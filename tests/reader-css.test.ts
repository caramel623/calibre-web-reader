import { describe, expect, test } from 'vitest'
import {
  buildBookCss,
  collectVerticalSelectors,
  htmlHasNativeVerticalLayout,
  type ReaderPrefs,
} from '../src/reader'

const base: ReaderPrefs = {
  vertical: true,
  fontFamily: 'Noto Serif TC',
  fontSize: 20,
  theme: 'paper',
  invertVolumeKeys: false,
}

describe('buildBookCss', () => {
  test('vertical mode emits vertical-rl with mixed orientation', () => {
    const css = buildBookCss(base)
    expect(css).toContain('writing-mode: vertical-rl')
    expect(css).toContain('text-orientation: mixed')
  })

  test('horizontal mode emits horizontal-tb', () => {
    expect(buildBookCss({ ...base, vertical: false })).toContain('writing-mode: horizontal-tb')
  })

  test('embeds chosen font family and size, and night theme colors', () => {
    const css = buildBookCss({ ...base, fontFamily: 'LXGW WenKai TC', fontSize: 24, theme: 'night' })
    expect(css).toContain('"LXGW WenKai TC"')
    expect(css).toContain('font-size: 24px')
    expect(css).toContain('background: #1c1a17')
    expect(css).toContain('color: #ddd6c9')
  })

  test('imports Google Fonts in the injected stylesheet (book iframes cannot see host page fonts)', () => {
    const css = buildBookCss(base)
    expect(css.trimStart().startsWith('@import')).toBe(true)
    expect(css).toContain('fonts.googleapis.com/css2')
    expect(css).toContain('Noto+Serif+TC')
    expect(css).toContain('LXGW+WenKai+TC')
  })

  test('vertical mode zeroes paragraph side margins so every column keeps the line grid', () => {
    const css = buildBookCss(base)
    expect(css).toContain('margin: 0 !important; text-indent: 2em;')
    expect(buildBookCss({ ...base, vertical: false })).not.toContain('text-indent: 2em')
  })

  test('native vertical books preserve publisher p rules with a zero-specificity fallback', () => {
    const css = buildBookCss(base, true)
    expect(css).not.toContain('margin: 0 !important; text-indent: 2em;')
    expect(css).toContain(':where(p) { margin: 0; text-indent: 2em; }')
    expect(buildBookCss({ ...base, vertical: false }, true)).not.toContain(':where(p)')
  })

  test('never uses a universal font-family selector (protects embedded-font books)', () => {
    expect(buildBookCss(base)).not.toMatch(/\*\s*\{[^}]*font-family/)
  })
})

const detectNativeVertical = (html: string, ...css: string[]) =>
  htmlHasNativeVerticalLayout(html, css.flatMap(collectVerticalSelectors))

describe('native vertical book detection', () => {
  test('detects authored vertical HTML or body rules and inline styles', () => {
    const body = '<html><body><p>直排</p></body></html>'
    expect(detectNativeVertical(body, 'html { writing-mode: vertical-rl; }')).toBe(true)
    expect(detectNativeVertical(body, 'body { -webkit-writing-mode: vertical-rl; }')).toBe(true)
    expect(
      detectNativeVertical(
        '<html><body class="vrtl"><p>直排</p></body></html>',
        '.vrtl { -epub-writing-mode: vertical-rl; }',
      ),
    ).toBe(true)
    expect(
      detectNativeVertical('<html><body style="writing-mode: vertical-rl"><p>直排</p></body></html>'),
    ).toBe(true)
    expect(
      detectNativeVertical(
        '<html><head><style>body{writing-mode:vertical-rl}</style></head><body><p>直排</p></body></html>',
      ),
    ).toBe(true)
  })

  test('ignores vertical labels in an otherwise horizontal book', () => {
    const body = `<html><body><p>${'正文'.repeat(50)}</p><span class="vlabel">直</span></body></html>`
    expect(detectNativeVertical(body, '.vlabel { writing-mode: vertical-rl; }')).toBe(false)
    expect(detectNativeVertical('<html><body><p>正文</p></body></html>', 'p { color: red; }')).toBe(false)
  })
})
