export const MAX_STATEMENT_BYTES = 5 * 1024 * 1024;
type PickedAsset = { uri: string; name: string; size?: number };
type PickerDeps = {
  pick: () => Promise<{ canceled: boolean; assets?: PickedAsset[] | null }>;
  file: (uri: string) => { size: number; bytes: () => Promise<Uint8Array>; delete: () => void | Promise<void> };
};
const windows1252 = '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178';

export function decodeStatement(bytes: Uint8Array): string {
  let value: string;
  try { value = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { value = Array.from(bytes, byte => byte >= 0x80 && byte <= 0x9f ? windows1252[byte - 0x80] : String.fromCharCode(byte)).join(''); }
  return value.replace(/^\uFEFF/, '');
}

export async function pickStatementFile(deps?: PickerDeps): Promise<{ format: 'csv' | 'ofx' | 'qfx'; text: string; name: string } | null> {
  const implementation = deps ?? {
    pick: async () => (await import('expo-document-picker')).getDocumentAsync({ copyToCacheDirectory: true, multiple: false }),
    file: (uri: string) => { throw new Error(`File adapter not loaded: ${uri}`); },
  };
  if (!deps) {
    const { File } = await import('expo-file-system');
    implementation.file = (uri: string) => new File(uri);
  }
  let asset: PickedAsset | undefined;
  try {
    const result = await implementation.pick();
    asset = result.assets?.[0];
    if (result.canceled || !asset) return null;
    const file = implementation.file(asset.uri);
    if ((asset.size != null && asset.size > MAX_STATEMENT_BYTES) || file.size > MAX_STATEMENT_BYTES) throw new Error('File exceeds 5 MB');
    const bytes = await file.bytes();
    if (bytes.byteLength > MAX_STATEMENT_BYTES) throw new Error('File exceeds 5 MB');
    const text = decodeStatement(bytes);
    const extension = /\.(csv|ofx|qfx)$/i.exec(asset.name)?.[1].toLowerCase();
    const format = extension === 'csv' || extension === 'ofx' || extension === 'qfx' ? extension : /OFXHEADER|<OFX\b/i.test(text) ? 'ofx' : null;
    if (!format) throw new Error('Unsupported statement file');
    return { format, text, name: asset.name };
  } finally {
    if (asset?.uri) await implementation.file(asset.uri).delete();
  }
}
