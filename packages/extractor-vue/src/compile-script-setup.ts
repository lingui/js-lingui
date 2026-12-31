import {
  compileScript,
  type SFCBlock,
  type SFCDescriptor,
  type SFCScriptCompileOptions,
} from "@vue/compiler-sfc"

export type ScriptTarget = {
  source: string
  map?: unknown
  /**
   * Where `source` starts in the .vue file. Used to report message positions
   * when there is no source map, as Vue doesn't generate one for `<script setup>`
   */
  start?: SFCBlock["loc"]["start"]
  /** `lang` attribute of the block, `undefined` for plain JavaScript */
  lang?: string
}

export function compileScriptSetup(
  descriptor: SFCDescriptor,
  filename: string,
  reactivityTransform: boolean,
): ScriptTarget[] {
  if (!reactivityTransform || !descriptor.scriptSetup) {
    return [
      {
        source: descriptor.script?.content ?? "",
        map: descriptor.script?.map,
        start: descriptor.script?.loc.start,
        lang: descriptor.script?.lang,
      },
      {
        source: descriptor.scriptSetup?.content ?? "",
        map: descriptor.scriptSetup?.map,
        start: descriptor.scriptSetup?.loc.start,
        lang: descriptor.scriptSetup?.lang,
      },
    ]
  }

  try {
    const options: SFCScriptCompileOptions = {
      id: filename,
      sourceMap: true,
      // Vue < 3.4 only: enables the Reactivity Transform. Removed from the
      // types in 3.4, where it is ignored.
      ...({ reactivityTransform } as Partial<SFCScriptCompileOptions>),
    }
    const compiled = compileScript(descriptor, options)

    return [
      {
        source: compiled.content,
        map: compiled.map,
        lang: descriptor.scriptSetup.lang,
      },
    ]
  } catch (e) {
    return [
      {
        source: descriptor.script?.content ?? "",
        map: descriptor.script?.map,
        start: descriptor.script?.loc.start,
        lang: descriptor.script?.lang,
      },
      {
        source: descriptor.scriptSetup.content,
        map: descriptor.scriptSetup.map,
        start: descriptor.scriptSetup.loc.start,
        lang: descriptor.scriptSetup.lang,
      },
    ]
  }
}
