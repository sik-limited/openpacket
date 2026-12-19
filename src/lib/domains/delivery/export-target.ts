/** What the export dialog exports, decided by the editor's current selection. */
export type ExportTarget = {
  /** Slides in the order they are exported. */
  pageIds: string[]
  /** The submission whose text overrides and numbering apply, including for a selection. */
  compositionId?: string
  /** True when a whole group or composition is exported rather than picked slides. */
  group?: boolean
  /** Shown at the top of the dialog. */
  label: string
  /** File name without extension. */
  name: string
}
