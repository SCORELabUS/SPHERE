/** The server's answer once the user has used up the hour's messages; it says when to write again. */
export const HOURLY_LIMIT_REACHED = /reached the limit of \d+ messages per hour/;

/** ORBIT could not answer; `modelFailed` when it was one of the user's own AI models that did not. */
export class OrbitRequestError extends Error {
  readonly modelFailed: boolean;

  constructor(message: string, code?: string) {
    super(message);
    this.modelFailed = code === 'AI_MODEL_FAILED';
  }
}
