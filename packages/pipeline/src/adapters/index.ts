import type { Regulator } from "@india-policy-diff/schema";
import { CbdtAdapter } from "./cbdt.js";
import { CbicAdapter } from "./cbic.js";
import { EpfoAdapter } from "./epfo.js";
import { IrdaiAdapter } from "./irdai.js";
import { McaAdapter } from "./mca.js";
import { RbiAdapter } from "./rbi.js";
import { SebiAdapter } from "./sebi.js";
import { TraiAdapter } from "./trai.js";
import type { RegulatorAdapter } from "./types.js";

export * from "./types.js";
export * from "./base.js";
export * from "./rbi.js";
export * from "./epfo.js";
export * from "./cbdt.js";
export * from "./sebi.js";
export * from "./irdai.js";
export * from "./mca.js";
export * from "./cbic.js";
export * from "./trai.js";

export function createDefaultAdapters(): Record<Regulator, RegulatorAdapter> {
  return {
    RBI: new RbiAdapter(),
    EPFO: new EpfoAdapter(),
    CBDT: new CbdtAdapter(),
    SEBI: new SebiAdapter(),
    IRDAI: new IrdaiAdapter(),
    MCA: new McaAdapter(),
    CBIC: new CbicAdapter(),
    TRAI: new TraiAdapter(),
  };
}
