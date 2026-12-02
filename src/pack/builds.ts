/**
 * THE active pack's geometry-worker jobs (engine entry; imported by scene/build/client.ts and the worker).
 * A pack exports `Jobs` (job name -> result type) and `runJob(job, direction)`; the worker runs them off the
 * main thread and transfers the typed arrays back (scene/build/transfer.ts).
 */
export { runJob, type Job, type Jobs } from "../packs/example/builds";
