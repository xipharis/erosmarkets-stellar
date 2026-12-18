// The browser build of the Stellar SDK's @exodus/bytes constructs a Latin-1
// decoder for its ASCII fast path at import time. Javy 8 supports UTF-8 only.
// Never apply this fallback to non-ASCII data or to the feed's UTF-8 decoder.
const Decoder = globalThis.TextDecoder
try {
  new Decoder('latin1')
} catch {
  globalThis.TextDecoder = class extends Decoder {
    private readonly ascii: boolean
    constructor(label?: string, options?: TextDecoderOptions) {
      super(label === 'latin1' ? 'utf-8' : label, options)
      this.ascii = label === 'latin1'
    }
    override decode(input?: AllowSharedBufferSource, options?: TextDecodeOptions) {
      if (this.ascii && input) {
        const view = ArrayBuffer.isView(input)
          ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
          : new Uint8Array(input)
        if (view.some((byte) => byte >= 128)) throw Error('Non-ASCII byte on ASCII fast path')
      }
      return super.decode(input, options)
    }
  }
}
