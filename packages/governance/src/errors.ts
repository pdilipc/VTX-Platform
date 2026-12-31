/** Refusal with an HTTP status. The API returns { error: code, message }. */
export class GovernanceError extends Error {
  constructor(readonly statusCode: number, readonly code: string, message: string) {
    super(message);
    this.name = "GovernanceError";
  }
}
