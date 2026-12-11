/**
 * Lowercased kebab-case id. Alphanumerics preserved, everything else
 * collapsed to a single hyphen, leading/trailing hyphens stripped,
 * length-clamped.
 *
 * Adapted from an earlier Nakama prototype. Kept in-tree so Nakama stands on its own, with no extra dependency.
 */
/** Windows opens the device, not a file, for these names (with or without an extension): a slug is never one. */
export const DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
/** What a slug that would be a device name gets appended. */
const DEVICE_SUFFIX = '-1';

export function slugify(
  input: string,
  opts: { maxLength?: number; fallback?: string } = {},
): string {
  const maxLength = opts.maxLength ?? 80;
  const fallback = opts.fallback ?? 'untitled';
  const slug =
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, maxLength) || fallback;
  // A device name (`con`, `nul`, `com1` ...) as a file name opens the device on Windows (knowledge root review 7a).
  return DEVICE_NAME.test(slug) ? `${slug}${DEVICE_SUFFIX}` : slug;
}
