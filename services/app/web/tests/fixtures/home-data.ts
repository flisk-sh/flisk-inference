// The lists of the home page: public/home/data.js, a browser module without types.
import { join } from "node:path";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const homeData: any = await import(join(import.meta.dir, "..", "..", "public", "home", "data.js"));
