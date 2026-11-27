// Types for the vendored smol-toml bundle (mirrors smol-toml's own dist/index.d.ts surface
// that this plugin uses). Regenerate by hand if `npm run vendor` starts exporting more.
export type TomlValue =
  | string
  | number
  | boolean
  | Date
  | TomlTable
  | TomlValue[]
export type TomlTable = { [key: string]: TomlValue }

/** Parses a TOML document; throws a `TOMLParseError` (an `Error`) on invalid input. */
export declare function parse(text: string): TomlTable
