import { msg } from '@/shell/i18n/messages'
import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') return new Uint8Array(await blob.arrayBuffer())
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read upload chunk'))
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
    reader.readAsArrayBuffer(blob)
  })
}

// The VM console also runs on HTTP. Bound memory to one chunk even without SubtleCrypto.
export async function computeBlobDigests(file: Blob, chunkSize: number, signal?: AbortSignal) {
  if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0 || !file.size) throw new Error(msg('上传文件或分片大小无效'))
  const hash = sha256.create()
  const parts: string[] = []
  for (let start = 0; start < file.size; start += chunkSize) {
    signal?.throwIfAborted()
    const bytes = await readBlobBytes(file.slice(start, start + chunkSize))
    hash.update(bytes)
    parts.push(bytesToHex(sha256(bytes)))
  }
  return { sha256: bytesToHex(hash.digest()), parts }
}
