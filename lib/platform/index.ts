/**
 * What the engine asks of the machine it runs on: its files, fonts, hashes
 * and environment. Common code imports it from here and nowhere else.
 */
import "./default.js";

export { FontFetchError, installPlatform, platform } from "./platform.js";
export type { FontFaceInfo, FontSource, Platform } from "./platform.js";
export { FileTooLargeError } from "./project-files.js";
export type { FileEntry, FileKind, FileStat, ProjectFiles, WriteOptions } from "./project-files.js";
