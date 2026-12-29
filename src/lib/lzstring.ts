/**
 * 分享链接压缩：基于 lz-string 的 URI-safe 编码，把内容压缩后放进 URL hash。
 * 纯本地处理，不上传服务器。
 */
import LZString from 'lz-string'

export function compressToEncodedURIComponent(input: string): string {
  return LZString.compressToEncodedURIComponent(input)
}

export function decompressFromEncodedURIComponent(input: string): string | null {
  return LZString.decompressFromEncodedURIComponent(input)
}
