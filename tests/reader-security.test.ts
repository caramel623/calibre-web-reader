import { describe, expect, test } from 'vitest'
import { sanitizeBookHtml } from '../src/reader'

const XHTML = 'application/xhtml+xml'

describe('sanitizeBookHtml', () => {
  test('strips scripts, inline handlers and javascript: URLs from XHTML but keeps text', () => {
    const xhtml =
      '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:xlink="http://www.w3.org/1999/xlink">' +
      '<head><title>t</title><script>alert(1)</script></head>' +
      '<body><p onclick="alert(2)" ONLOAD="x()">文字</p>' +
      '<a href=" javascript:alert(3)">l</a>' +
      '<a xlink:href="JaVaScRiPt:alert(4)">m</a>' +
      '<iframe src="a"></iframe><object></object><embed/></body></html>'
    const out = sanitizeBookHtml(xhtml, XHTML)
    expect(out).not.toContain('alert')
    expect(out).not.toMatch(/on(click|load)/i)
    expect(out).not.toContain('iframe')
    expect(out).not.toContain('object')
    expect(out).not.toContain('embed')
    expect(out).toContain('文字')
    // remaining href/xlink:href attributes (if kept) carry no javascript: scheme
    for (const m of out.matchAll(/(?:xlink:)?href="([^"]*)"/g))
      expect(m[1].trim().toLowerCase()).not.toMatch(/^javascript:/)
  })

  test('catches javascript: schemes hidden by control characters and scrubs form action', () => {
    const xhtml =
      '<html xmlns="http://www.w3.org/1999/xhtml">' +
      '<head><title>t</title></head><body>' +
      '<a href="java&#10;script:alert(1)">x</a>' +
      '<a href="https://example.com/">keep</a>' +
      '<form action="javascript:submit()"><input/></form>' +
      '</body></html>'
    const out = sanitizeBookHtml(xhtml, XHTML)
    // the newline-split javascript: URL and the form action are gone...
    expect(out).not.toContain('alert')
    expect(out).not.toMatch(/action=/i)
    // ...while the normal https link survives
    expect(out).toContain('https://example.com/')
  })

  test('keeps a normal XHTML paragraph intact', () => {
    const out = sanitizeBookHtml(
      '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>t</title></head><body><p>文字</p></body></html>',
      XHTML,
    )
    expect(out).toContain('<p>文字</p>')
  })

  test('treats svg media types as XML', () => {
    const out = sanitizeBookHtml('<svg onload="a()"><script>x</script></svg>', 'image/svg+xml')
    expect(out).not.toContain('onload')
    expect(out).not.toContain('script')
  })

  test('scrubs text/html documents too', () => {
    const out = sanitizeBookHtml('<p onclick="a()">hi</p><script>alert(1)</script>', 'text/html')
    expect(out).toContain('hi')
    expect(out).not.toContain('alert')
    expect(out).not.toMatch(/onclick/i)
  })

  test('malformed XHTML returns empty instead of echoing unsafe input', () => {
    expect(sanitizeBookHtml('<p>unclosed<script>alert(1)</script>', XHTML)).toBe('')
  })
})
