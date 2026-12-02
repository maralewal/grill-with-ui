// Small helpers shared by every command.
import fs from "node:fs";

/** Parsed command line: `--flag value` pairs, bare `--flag` as true, the rest positional. */
export interface Args {
  positional: string[];
  flags: Record<string, string | true | undefined>;
}

export function parseArgs(argv: string[]): Args {
  const o: Args = { positional: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("--")) { o.positional.push(a); continue; }
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) o.flags[a.slice(2)] = true; else { o.flags[a.slice(2)] = v; i++; }
  }
  return o;
}
/** The flag's value when it was given one; undefined when absent or bare. */
export const flagValue = (o: Args, name: string): string | undefined => {
  const v = o.flags[name];
  return typeof v === "string" ? v : undefined;
};

export const print = (obj: unknown): void => { process.stdout.write(JSON.stringify(obj) + "\n"); };
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
export function die(msg: string, code = 2): never {
  process.stderr.write(`grill: ${msg}\n`);
  process.exit(code);
}
// Atomic: a temp file in the same folder, then rename, so a reader never sees half a file.
export function writeText(file: string, text: string): number {
  const tmp = `${file}.${process.pid}.tmp`;
  try { fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
  return Buffer.byteLength(text);
}
export const writeJson = (file: string, obj: unknown): number => writeText(file, JSON.stringify(obj, null, 2) + "\n");

export const oneLine = (s: unknown): string => String(s).replace(/\s+/g, " ").trim();
/** An error's message or code, on one line, for a one-line report. */
export const errText = (e: unknown): string => {
  const x = e as { code?: string; message?: string } | null;
  return x?.code || oneLine(x?.message ?? e);
};
/** JSON of a shape not yet checked: read from disk or sent by the agent. */
export type Obj = Record<string, any>;
export const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
