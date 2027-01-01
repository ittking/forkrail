// The JSON request limit is 8192 bytes on both workspace API endpoints.
// 4096 bytes encode to 5464 base64 bytes, leaving room for the 160-character
// path (at most 480 UTF-8 bytes) and the workspace request fields.
export const SPACE_FILE_UPLOAD_BYTES = 4096
export const SPACE_FILE_UPLOAD_PATH_LENGTH = 160

// Downloads are base64 in JSON. Bound response buffering independently of uploads.
export const SPACE_FILE_DOWNLOAD_BYTES = 1024 * 1024
