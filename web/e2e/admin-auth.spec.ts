import { expect, test } from "@playwright/test";

const storageKey = "shiguang-chatdraw-admin-key";
const overview = {
  campaigns: 0,
  active: 0,
  entries: 0,
  winners: 0,
  unclaimed: 0,
  days: [],
};

for (const savedKey of ["", "expired-key"]) {
  test(`returns to the homepage with ${savedKey ? "an invalid" : "no"} admin key`, async ({
    page,
  }) => {
    if (savedKey) {
      await page.addInitScript(
        ({ storageKey, savedKey }) => {
          sessionStorage.setItem(storageKey, savedKey);
        },
        { storageKey, savedKey },
      );
    }
    await page.route("**/api/admin/**", (route) =>
      route.fulfill({
        status: 401,
        json: { error: { message: "请输入有效的管理密钥" } },
      }),
    );
    await page.goto("/#settings");
    await expect(page.getByLabel("管理密钥")).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
    expect(
      await page.evaluate((key) => sessionStorage.getItem(key), storageKey),
    ).toBeNull();
  });
}

test("an expired session returns to login and accepts a replacement key", async ({
  page,
}) => {
  let expired = false;
  await page.route("**/api/admin/**", (route) => {
    const authorized =
      !expired ||
      route.request().headers().authorization === "Bearer replacement-key";
    return route.fulfill(
      authorized
        ? {
            json: route.request().url().endsWith("/overview")
              ? overview
              : { items: [], total: 0 },
          }
        : { status: 401, json: { error: { message: "请输入有效的管理密钥" } } },
    );
  });
  await page.goto("/");
  await page.getByLabel("管理密钥").fill("initial-key");
  await page.getByRole("button", { name: "进入管理台" }).click();
  await expect(
    page.getByRole("heading", { name: "工作台概览." }),
  ).toBeVisible();
  expired = true;
  await page.getByRole("button", { name: "开奖记录", exact: true }).click();
  await expect(page.getByLabel("管理密钥")).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  expect(
    await page.evaluate((key) => sessionStorage.getItem(key), storageKey),
  ).toBeNull();
  await page.getByLabel("管理密钥").fill("replacement-key");
  await page.getByRole("button", { name: "进入管理台" }).click();
  await expect(
    page.getByRole("heading", { name: "工作台概览." }),
  ).toBeVisible();
});
