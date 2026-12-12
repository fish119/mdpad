import { describe, expect, it } from 'vitest'
import {
  detectSourceFormat,
  normalizeLineEndings,
  restoreSourceFormat,
} from './markdownGuard'

describe('行尾风格还原', () => {
  it('CRLF 且以换行结尾的文件，保存后风格不变', () => {
    const format = detectSourceFormat('# A\r\n\r\nAAA\r\n')
    expect(format).toEqual({ lineEnding: '\r\n', trailingNewline: true })
    expect(restoreSourceFormat('# A\n\nAAA!', format)).toBe('# A\r\n\r\nAAA!\r\n')
  })

  it('LF 且不以换行结尾的文件，保存后风格不变', () => {
    const format = detectSourceFormat('# A\n\nAAA')
    expect(restoreSourceFormat('# A\n\nAAA!\n', format)).toBe('# A\n\nAAA!')
  })

  it('仅行尾风格不同的两份内容视为相同', () => {
    expect(normalizeLineEndings('a\r\nb\r\n')).toBe('a\nb\n')
  })
})
