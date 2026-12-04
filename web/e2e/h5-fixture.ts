import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";

// API mocks now supply only live fields. The document itself is a published snapshot.
export async function installCampaignPage(page: Page, campaign: object) {
  const html = execFileSync("python3", ["../scripts/render_h5_fixture.py"], {
    input: JSON.stringify(campaign),
    encoding: "utf8",
    maxBuffer: 4 << 20,
  });
  const id = (campaign as { id: string }).id;
  await page.route(`**/h5/campaigns/${id}*`, (route) =>
    route.fulfill({ contentType: "text/html", body: html }),
  );
}
