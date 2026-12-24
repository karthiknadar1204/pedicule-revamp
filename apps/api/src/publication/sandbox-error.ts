export class PreviewError extends Error {
  constructor(
    readonly code: string,
    readonly diagnostics = "",
  ) {
    super(code);
  }
}
