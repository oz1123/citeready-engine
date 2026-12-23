import { Actor } from "apify";
import { createSafeNodeFetch } from "../../shared/node-safe-fetch.js";
import { runApifyAudit, type ApifyAuditInput } from "./runner.js";

await Actor.init();

try {
  const input = (await Actor.getInput<ApifyAuditInput>()) ?? { urls: [] };
  if (!Array.isArray(input.urls) || input.urls.length === 0) {
    await Actor.fail("Input 'urls' must be a non-empty array of public http/https URLs.");
  } else {
    const summary = await runApifyAudit(input, {
      fetchImpl: createSafeNodeFetch(),
      pushData: async (item) => {
        await Actor.pushData(item);
      },
      charge: async ({ eventName, count }) => {
        return Actor.charge({ eventName, count });
      },
    });

    await Actor.setValue("RUN_SUMMARY", summary);
    console.log("CiteReady Apify run complete:", JSON.stringify(summary));
    await Actor.exit();
  }
} catch (err) {
  await Actor.fail(err instanceof Error ? err.message : String(err));
}
