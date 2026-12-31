// The one thing used from Cloudflare's runtime module (entry.ts).
declare module "cloudflare:workers" {
  export class WorkerEntrypoint<Env = unknown> {
    protected env: Env;
  }
}
