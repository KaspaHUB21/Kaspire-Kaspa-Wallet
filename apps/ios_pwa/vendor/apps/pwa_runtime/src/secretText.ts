/** Textual secrets are exact UTF-8, not documents with an optional BOM.
 * Preserve U+FEFF, whitespace and normalization form. The caller owns/wipes bytes.
 * Reject damaged UTF-8 instead of silently replacing it with another secret. */
export function decodeSecretUtf8(bytes:Uint8Array):string{
 return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
}
