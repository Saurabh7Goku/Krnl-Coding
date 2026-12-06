/**
 * LSP base protocol framing: `Content-Length: N\r\n\r\n<N bytes of UTF-8 JSON>`.
 * Lengths are in bytes, so everything here works on bytes, never on string lengths.
 */

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const SEPARATOR = encoder.encode("\r\n\r\n")

export function encodeMessage(message: object): Uint8Array {
  const body = encoder.encode(JSON.stringify(message))
  const header = encoder.encode(`Content-Length: ${body.byteLength}\r\n\r\n`)
  const out = new Uint8Array(header.byteLength + body.byteLength)
  out.set(header, 0)
  out.set(body, header.byteLength)

  return out
}

function indexOf(haystack: Uint8Array, needle: Uint8Array, from: number) {
  outer: for (let i = from; i <= haystack.byteLength - needle.byteLength; i++) {
    for (let j = 0; j < needle.byteLength; j++) if (haystack[i + j] !== needle[j]) continue outer

    return i
  }

  return -1
}

/** Feeds raw stdout chunks in, gets whole JSON messages out, however the chunks were split. */
export function createDecoder(onMessage: (message: unknown) => void, onError: (error: Error) => void = () => {}) {
  let buffer = new Uint8Array(0)

  return (chunk: Uint8Array) => {
    const joined = new Uint8Array(buffer.byteLength + chunk.byteLength)
    joined.set(buffer, 0)
    joined.set(chunk, buffer.byteLength)
    buffer = joined

    while (true) {
      const end = indexOf(buffer, SEPARATOR, 0)

      if (end < 0) return
      const header = decoder.decode(buffer.subarray(0, end))
      const match = /content-length:\s*(\d+)/i.exec(header)

      if (!match) {
        // Not a frame we understand: drop the header and resynchronise on the next one.
        buffer = buffer.slice(end + SEPARATOR.byteLength)
        onError(new Error(`LSP frame without Content-Length: ${header.slice(0, 80)}`))
        continue
      }

      const start = end + SEPARATOR.byteLength
      const length = Number(match[1])

      if (buffer.byteLength < start + length) return
      const body = decoder.decode(buffer.subarray(start, start + length))
      buffer = buffer.slice(start + length)

      try {
        onMessage(JSON.parse(body))
      } catch (error) {
        onError(error instanceof Error ? error : new Error(String(error)))
      }
    }
  }
}
