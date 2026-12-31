// The Worker's entry: the public site (worker.ts) and the entrypoints only another Worker of this account can bind.
import { WorkerEntrypoint } from "cloudflare:workers";
import worker from "./worker";
import { appHomework, type AppHomeworkEnv } from "./app-homework";
import { appRelay } from "./app-relay";
import { appDraw, appJudge, type AppAiEnv } from "./app-ai";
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

/** Drawing a photo for Flisk's own apps (`entrypoint = "Draw"`). */
export class Draw extends WorkerEntrypoint<AppAiEnv> {
  fetch(req: Request): Promise<Response> {
    return appDraw(req, this.env);
  }
}

/** Judging a short text for Flisk's own apps (`entrypoint = "Judge"`). */
export class Judge extends WorkerEntrypoint<AppAiEnv> {
  fetch(req: Request): Promise<Response> {
    return appJudge(req, this.env);
  }
}

/** Reading photos of homework for Flisk's own apps (`entrypoint = "Homework"`). */
export class Homework extends WorkerEntrypoint<AppHomeworkEnv> {
  fetch(req: Request): Promise<Response> {
    return appHomework(req, this.env);
  }
}

/** Chat calls of Flisk's own apps to a provider they hold a key for (`entrypoint = "Relay"`). */
export class Relay extends WorkerEntrypoint {
  fetch(req: Request): Promise<Response> {
    return appRelay(req);
  }
}
