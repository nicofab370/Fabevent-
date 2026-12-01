/** types de map.mjs (conversion Rentman → FabEvent), pour l'import depuis l'application */
export interface MappedFile { fileId: number | string; url?: string; name: string; type: string; size: number; createdAt?: string; projectId?: string; personId?: string; photoOf?: string }
export function mapRentman(rm: Record<string, unknown[]>, now?: string): {
  data: Record<string, ({ id: string } & Record<string, unknown>)[]>;
  files: MappedFile[];
  report: { counts: Record<string, number>; warnings: string[] };
};
export function refId(v: unknown): number | null;
