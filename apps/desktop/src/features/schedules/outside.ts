const TAG = /<\s*\/?\s*untrusted/gi

// The same block as Rust's `outside.rs` puts around such text in a prompt; the text cannot close it.
export const untrusted = (source: string, text: string) =>
  `<untrusted source="${source}">\n${text.replace(TAG, '[untrusted')}\n</untrusted>`
