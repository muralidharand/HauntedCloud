/** Exit codes (cli-and-pr-bot.md): 0 ok, 1 fail condition met, 2 usage or input error. Nothing else. */
export const EXIT_OK = 0;
export const EXIT_FAIL = 1;
export const EXIT_USAGE = 2;

/** A bad flag, an unreadable file or an invalid plan: the run ends with exit code 2. */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

/** The binary name, prefixed to usage errors and progress lines. */
export const PROGRAM = 'haunted';
