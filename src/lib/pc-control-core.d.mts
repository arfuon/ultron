import type { PcControlSpec } from "./types";

export interface PcHostAvailability {
  available: boolean;
  platform: string;
  hostname: string;
}

export interface PcControlResult {
  ok: boolean;
  needsLocalAgent?: boolean;
  message: string;
  data?: Record<string, unknown>;
}

export function getPcHostAvailability(): PcHostAvailability;
export function executePcControl(spec: PcControlSpec): Promise<PcControlResult>;
