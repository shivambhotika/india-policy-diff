import type { Regulator } from "@india-policy-diff/schema";
import { CbdtAdapter } from "./cbdt.js";
import { EpfoAdapter } from "./epfo.js";
import { RbiAdapter } from "./rbi.js";
import { SebiAdapter } from "./sebi.js";
import type { RegulatorAdapter } from "./types.js";

export * from "./types.js";
export * from "./base.js";
export * from "./rbi.js";
export * from "./epfo.js";
export * from "./cbdt.js";
export * from "./sebi.js";

export function createDefaultAdapters(): Record<Regulator, RegulatorAdapter> {
  return {
    RBI: new RbiAdapter(),
    EPFO: new EpfoAdapter(),
    CBDT: new CbdtAdapter(),
    SEBI: new SebiAdapter(),
  };
}
