import { Actor } from "apify";
import { runApifyAudit, type ApifyAuditInput } from "./runner.js";

await Actor.init();

try {
  const input = (await Actor.getInput<ApifyAuditInput>()) ?? { urls: [] };
  if (!Array.isArray(input.urls) || input.urls.length === 0) {
    throw new Error("Input 'urls' must be a non-empty array of public http/https URLs.");
  }

  const summary = await runApifyAudit(input, {
    pushData: async (item) => {
      await Actor.pushData(item);
    },
    charge: async ({ eventName, count }) => {
      await Actor.charge({ eventName, count });
    },
  });

  await Actor.setValue("RUN_SUMMARY", summary);
  console.log("CiteReady Apify run complete:", JSON.stringify(summary));
} finally {
  await Actor.exit();
}
