function spokenText(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_~#>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export class SpeechSegmenter {
  private input = ''
  private text = ''
  private fenced = false
  private inline = false

  push(delta: string, final = false): string[] {
    this.input += delta
    const output: string[] = []
    let index = 0
    while (index < this.input.length) {
      if (this.input[index] === '`') {
        const remaining = this.input.length - index
        if (!final && remaining < 3 && /^`+$/.test(this.input.slice(index))) break
        if (this.input.slice(index, index + 3) === '```') {
          this.fenced = !this.fenced
          this.inline = false
          index += 3
          continue
        }
        if (!this.fenced) this.inline = !this.inline
        index++
        continue
      }
      const character = this.input[index++]
      if (this.fenced || this.inline) continue
      if (/\s/.test(character) && /[.!?]$/.test(this.text)) this.flush(output)
      this.text += character
      if ((/[.!?]/.test(character) && /\s/.test(this.input[index] ?? '')) || character === '\n') {
        this.flush(output)
      } else if (this.text.length >= 240 && /\s/.test(character)) {
        this.flush(output)
      }
    }
    this.input = this.input.slice(index)
    if (final) this.flush(output)
    return output
  }

  flushReady(): string[] {
    const output: string[] = []
    if (/[.!?]\s*$/.test(this.text) || (this.text.length >= 40 && /[,;:]\s*$/.test(this.text))) this.flush(output)
    return output
  }

  private flush(output: string[]) {
    const text = spokenText(this.text)
    if (text) output.push(text)
    this.text = ''
  }
}
