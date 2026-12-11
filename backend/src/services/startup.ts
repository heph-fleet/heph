/**
 * Runs a startup step until it succeeds. Giving up would leave the server running with
 * sessions refused and payments on hold until someone restarts it.
 */
export async function retryUntilDone(
  task: string,
  run: () => Promise<unknown>,
  delayMs = 5_000,
): Promise<void> {
  for (;;) {
    try {
      await run();
      return;
    } catch (error) {
      console.error(`Could not ${task}; retrying:`, error instanceof Error ? error.message : error);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}
