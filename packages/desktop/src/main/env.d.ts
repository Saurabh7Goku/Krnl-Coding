interface ImportMetaEnv {
  readonly KRNL_CHANNEL: string
  readonly KRNL_VERSION?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
