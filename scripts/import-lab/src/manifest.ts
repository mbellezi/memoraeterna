import { z } from "zod";

/** An HTTPS address; the lab never fetches plain HTTP. */
const httpsUrl = z
  .string()
  .url()
  .refine((value) => new URL(value).protocol === "https:", "must be an https:// address");

export const labEntrySchema = z
  .object({
    /** Lower-case slug; the corpus file is `<id>.<format>`. */
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/, "lower-case letters, digits and dashes"),
    kind: z.enum(["paper", "book"]),
    format: z.enum(["pdf", "epub"]),
    area: z.string().trim().min(1),
    /** BCP 47 tag of the main language (en, pt-BR, de...). */
    language: z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/),
    title: z.string().trim().min(1),
    authors: z.array(z.string().trim().min(1)),
    year: z.number().int().min(1000).max(2100).nullable(),
    /** SPDX id or a short statement ("public domain"). */
    license: z.string().trim().min(1),
    licenseEvidenceUrl: httpsUrl,
    landingUrl: httpsUrl,
    url: httpsUrl,
    /** Filled by `lab.mjs pin` from the fetch report; a download that differs is refused. */
    sha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    bytes: z.number().int().positive().optional(),
    pages: z.number().int().positive().nullable().optional(),
    traits: z.array(z.string().trim().min(1)),
    notes: z.string().optional()
  })
  .strict();

export const labManifestSchema = z
  .object({ entries: z.array(labEntrySchema) })
  .strict()
  .superRefine((manifest, context) => {
    const seen = new Set<string>();
    manifest.entries.forEach((entry, index) => {
      if (seen.has(entry.id))
        context.addIssue({
          code: "custom",
          message: `duplicate id ${entry.id}`,
          path: ["entries", index, "id"]
        });
      seen.add(entry.id);
    });
  });

export type LabEntry = z.infer<typeof labEntrySchema>;
export type LabManifest = z.infer<typeof labManifestSchema>;

/** The corpus file name of an entry. */
export function corpusFileName(entry: Pick<LabEntry, "id" | "format">): string {
  return `${entry.id}.${entry.format}`;
}

/** The manifest, or a readable list of what is wrong with it. */
export function parseLabManifest(raw: unknown): LabManifest {
  const parsed = labManifestSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const lines = parsed.error.issues.map((issue) => `  ${issue.path.join(".")}: ${issue.message}`);
  throw new Error(`Invalid import lab manifest:\n${lines.join("\n")}`);
}
