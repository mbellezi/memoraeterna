import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import { z } from "zod";

import { parseKpiLines } from "./lines.js";
import type { KpiReport } from "./report.js";

/**
 * Writes and reads the KPI report's JSON (`kpi.ts --json`). The reader checks the envelope and
 * every KPI line (each bar through the one bar parser, each `within` against its value); the
 * database sections are the collector's own output and are returned as written.
 */

const envelope = z
  .object({
    schemaVersion: z.literal(2),
    generatedAt: z.string(),
    kpis: z.array(z.unknown())
  })
  .passthrough();

export async function writeKpiReport(path: string, report: KpiReport): Promise<void> {
  parseKpiLines(report.kpis);
  const target = resolve(path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, `${JSON.stringify(report, null, 2)}\n`);
}

export function parseKpiReport(raw: unknown): KpiReport {
  const checked = envelope.parse(raw);
  return { ...(raw as KpiReport), kpis: parseKpiLines(checked.kpis) };
}

export async function readKpiReport(path: string): Promise<KpiReport> {
  return parseKpiReport(JSON.parse(await readFile(resolve(path), "utf8")));
}
