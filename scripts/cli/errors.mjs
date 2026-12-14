/** Bad command line: exit code 2. */
export class UsageError extends Error {}

/** A problem with the data or the file system: exit code 1. */
export class CliError extends Error {}
