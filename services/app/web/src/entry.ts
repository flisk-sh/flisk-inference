// The Worker's entry: the public site (worker.ts) and the entrypoints only another Worker of this account can bind.
import { WorkerEntrypoint } from "cloudflare:workers";
import worker from "./worker";
import { appSee, type AppSeeEnv } from "./app-see";
import { appSpeech, type AppSpeechEnv } from "./app-speech";

export default worker;

/** Speech to text for Flisk's own apps (chat). No key: only a Worker that binds `entrypoint = "Speech"` reaches it. */
export class Speech extends WorkerEntrypoint<AppSpeechEnv> {
  fetch(req: Request): Promise<Response> {
    return appSpeech(req, this.env);
  }
}

/** Reading a picture for Flisk's own apps, bound the same way (`entrypoint = "See"`). */
export class See extends WorkerEntrypoint<AppSeeEnv> {
  fetch(req: Request): Promise<Response> {
    return appSee(req, this.env);
  }
}
