/** SHA-256 of a file as 64 lower-case hex digits, computed in the browser (design 4.4, R-15.3 AC2). */

export type Sha256Hex = (data: Blob) => Promise<string>;

async function bytesOf(data: Blob): Promise<ArrayBuffer> {
  // `Blob.arrayBuffer` is missing from some older engines; `Response` reads any Blob.
  if (typeof data.arrayBuffer === 'function') return data.arrayBuffer();
  return new Response(data).arrayBuffer();
}

export const sha256Hex: Sha256Hex = async (data) => {
  const digest = await crypto.subtle.digest('SHA-256', await bytesOf(data));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
};
