/**
 * Build-time only (the Vite config imports it; no entry of the extension does): the manifest the
 * unpacked folder ships is `manifest.json` with the version of `package.json` injected.
 */

/** What `package.json` says until the extension is first released. */
export const unreleasedPackageVersion = "0.0.0";

/** Chrome's manifest version for an unreleased build (a version of all zeros is not one to rely on). */
export const developmentManifestVersion = "0.1.0";

/** One to four dot-separated integers, each 0-65535, as Chrome reads `version`. */
export function isChromeVersion(value: string): boolean {
  return (
    /^\d+(\.\d+){0,3}$/.test(value) &&
    value.split(".").every((part) => Number(part) <= 65_535 && String(Number(part)) === part)
  );
}

export function manifestVersion(packageVersion: string): string {
  const version =
    packageVersion === unreleasedPackageVersion ? developmentManifestVersion : packageVersion;
  if (!isChromeVersion(version))
    throw new Error(`The package version "${packageVersion}" is not a Chrome extension version.`);
  return version;
}

export function buildManifest(
  template: Record<string, unknown>,
  packageVersion: string
): Record<string, unknown> {
  return { ...template, version: manifestVersion(packageVersion) };
}
