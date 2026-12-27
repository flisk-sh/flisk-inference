// The lists of the home page. public/home/data.js is a plain browser script, so its constants are read by running it.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const source = readFileSync(join(import.meta.dir, "..", "..", "public", "home", "data.js"), "utf-8");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const homeData: any = new Function(`${source}\nreturn { LOGO, KINDS, DRIFT, ADDRESSES, RECEIPT, APPS, FIVE, JOBS, FREE_DAY, MAKERS, CALLS };`)();
