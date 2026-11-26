// The refusal every provisioning step throws (T194b, T194c). Its own module so that
// `provision.ts` and `ranker-revalidation.ts` share it without importing each other.
export class ProvisionError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "ProvisionError";
  }
}
