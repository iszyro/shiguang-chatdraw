/* ChatDraw SDK v1. Published pages pin this URL; breaking changes require v2. */
(() => {
  "use strict";
  const boot = JSON.parse(
    document.getElementById("chatdraw-bootstrap").textContent,
  );
  const options = boot.options || {};
  const fixed = boot.campaign;
  const listeners = new Set();
  let campaign = structuredClone(fixed),
    user = null,
    config = {},
    status = null;
  let busy = false,
    error = "",
    offset = 0,
    syncing = null,
    submitting = null,
    epoch = 0;
  let mockRecords = [];
  const preview = !!options.preview;
  const now = () => Date.now() + offset;
  const phase = () =>
    preview && options.phase
      ? options.phase
      : campaign.state === "completed" || now() >= Date.parse(campaign.ends_at)
        ? "ended"
        : campaign.state === "paused"
          ? "paused"
          : now() < Date.parse(campaign.starts_at)
            ? "upcoming"
            : "active";
  const getState = () =>
    structuredClone({
      campaign,
      user,
      config,
      status,
      busy,
      error,
      phase: phase(),
      preview,
    });
  const emit = () => {
    for (const fn of listeners) {
      try {
        fn(getState());
      } catch (e) {
        console.error(e);
      }
    }
  };
  const fail = (message, code, status = 409) =>
    Object.assign(new Error(message), { code, status });
  const mockStatus = () => ({
    used: mockRecords.length,
    remaining: Math.max(campaign.per_user_limit - mockRecords.length, 0),
    latest_record: mockRecords[0] || null,
  });
  async function mock(path, init) {
    const u = new URL(path, "https://preview.invalid");
    if (u.pathname === "/auth/config")
      return { dev_login_enabled: true, wechat_enabled: true };
    if (u.pathname === "/auth/me") {
      if (!user) throw fail("请先登录", "unauthorized", 401);
      return user;
    }
    if (u.pathname === "/auth/dev-login")
      return {
        id: "preview-user",
        display_name: "模拟用户 " + JSON.parse(init.body).user_id,
        provider: "development",
      };
    if (u.pathname === "/auth/logout") return { ok: true };
    if (u.pathname.endsWith("/draw") || u.pathname.endsWith("/entries")) {
      const result =
        campaign.mode === "scheduled" ? "pending" : options.result || "won";
      const prize = campaign.prizes[0];
      const record = {
        id: "preview-" + (mockRecords.length + 1),
        campaign_id: campaign.id,
        campaign_name: campaign.name,
        user_id: user.id,
        status: result,
        prize_id: result === "won" ? prize.id : null,
        prize_name: result === "won" ? prize.name : null,
        created_at: new Date().toISOString(),
        claimed_at: null,
      };
      mockRecords.unshift(record);
      if (result === "won")
        campaign.inventory[prize.id] = Math.max(
          (campaign.inventory[prize.id] ?? prize.stock) - 1,
          0,
        );
      return record;
    }
    if (u.pathname.endsWith("/me")) return mockStatus();
    if (u.pathname === "/v1/me/records") {
      const start = Number(u.searchParams.get("offset") || 0);
      return {
        items: mockRecords.slice(start, start + 20),
        total: mockRecords.length,
      };
    }
    if (u.pathname === "/v1/campaigns") return { items: [campaign], total: 1 };
    return { ...campaign, server_time: new Date().toISOString() };
  }
  async function request(path, init = {}) {
    if (preview) return mock(path, init);
    const response = await fetch("/api" + path, {
      credentials: "same-origin",
      ...init,
      headers: {
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
    });
    const data = (response.headers.get("Content-Type") || "").includes(
      "application/json",
    )
      ? await response.json()
      : null;
    if (!response.ok)
      throw fail(
        data?.error?.message || "暂时无法连接活动服务，请稍后再试",
        data?.error?.code,
        response.status,
      );
    return data;
  }
  campaign.inventory = preview
    ? Object.fromEntries(campaign.prizes.map((p) => [p.id, p.stock]))
    : {};
  if (preview && options.phase === "paused") campaign.state = "paused";
  if (preview && options.phase === "ended") campaign.state = "completed";
  const apply = (data) => {
    // Fixed campaign content always comes from the published snapshot.
    for (const key of [
      "state",
      "inventory",
      "entries",
      "winners",
      "remaining",
      "server_time",
    ]) {
      if (data[key] !== undefined) campaign[key] = data[key];
    }
    if (data.server_time) offset = Date.parse(data.server_time) - Date.now();
  };
  function refresh() {
    if (syncing) return syncing;
    const generation = epoch;
    syncing = (async () => {
      apply(await request("/v1/campaigns/" + campaign.id));
      if (user) {
        try {
          const next = await request("/v1/campaigns/" + campaign.id + "/me");
          if (generation === epoch) status = next;
        } catch (e) {
          if (e.status === 401 && generation === epoch) {
            user = null;
            status = null;
          }
          throw e;
        }
      }
      error = "";
    })()
      .catch((e) => {
        error = e.message;
        throw e;
      })
      .finally(() => {
        syncing = null;
        emit();
      });
    return syncing;
  }
  const storageSlot = () =>
    "shiguang-chatdraw-participation:" + campaign.id + ":" + user.id;
  const pending = new Map();
  function key() {
    const slot = storageSlot();
    if (pending.has(slot)) return pending.get(slot);
    let value;
    try {
      value = sessionStorage.getItem(slot);
    } catch {}
    if (!value) {
      const bytes = new Uint8Array(16);
      if (globalThis.crypto?.getRandomValues) {
        crypto.getRandomValues(bytes);
        value =
          "h5-" +
          Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      } else
        value =
          "h5-" + Date.now().toString(36) + Math.random().toString(36).slice(2);
    }
    pending.set(slot, value);
    try {
      sessionStorage.setItem(slot, value);
    } catch {}
    return value;
  }
  async function login(id = "preview") {
    await ready;
    if (submitting) await submitting.catch(() => {});
    const next = await request("/auth/dev-login", {
      method: "POST",
      body: JSON.stringify({ user_id: id }),
    });
    epoch++;
    user = next;
    status = null;
    await refresh();
    emit();
    return structuredClone(user);
  }
  async function logout() {
    if (submitting) await submitting.catch(() => {});
    await request("/auth/logout", { method: "POST" });
    epoch++;
    user = null;
    status = null;
    error = "";
    emit();
  }
  function loginWithWechat() {
    if (preview) return login("微信体验");
    location.href =
      "/api/auth/wechat/start?return_to=" +
      encodeURIComponent("/h5/campaigns/" + campaign.id);
  }
  async function doParticipate() {
    await ready;
    if (syncing) await syncing.catch(() => {});
    if (!user) throw fail("请先登录后参与活动", "unauthorized", 401);
    if (phase() !== "active")
      throw fail("活动尚未开始、已暂停或已结束", "campaign_closed");
    if (status?.remaining === 0)
      throw fail("已达到本活动的参与次数上限", "participation_limit");
    const slot = storageSlot();
    busy = true;
    error = "";
    emit();
    try {
      const result = await request(
        "/v1/campaigns/" +
          campaign.id +
          (campaign.mode === "scheduled" ? "/entries" : "/draw"),
        { method: "POST", headers: { "Idempotency-Key": key() } },
      );
      pending.delete(slot);
      try {
        sessionStorage.removeItem(slot);
      } catch {}
      status = {
        used: (status?.used || 0) + 1,
        remaining: Math.max(
          (status?.remaining ?? campaign.per_user_limit) - 1,
          0,
        ),
        latest_record: result,
      };
      emit();
      await refresh().catch(() => {});
      return result;
    } catch (e) {
      error = e.message;
      if (e.status === 401) {
        epoch++;
        user = null;
        status = null;
      }
      if (["campaign_closed", "participation_limit"].includes(e.code))
        await refresh().catch(() => {});
      throw e;
    } finally {
      busy = false;
      emit();
    }
  }
  function participate() {
    if (submitting) return submitting;
    submitting = doParticipate().finally(() => {
      submitting = null;
    });
    return submitting;
  }
  const records = (offset = 0) =>
    request(
      "/v1/me/records?campaign_id=" +
        campaign.id +
        "&limit=20&offset=" +
        offset,
    );
  const campaigns = (offset = 0) =>
    request("/v1/campaigns?limit=20&offset=" + offset);
  const ready = (async () => {
    const results = await Promise.allSettled([
      request("/auth/config").then((v) => {
        config = v;
      }),
      request("/auth/me")
        .then((v) => {
          user = v;
        })
        .catch((e) => {
          if (e.status !== 401) throw e;
        }),
    ]);
    await refresh();
    if (results.some((r) => r.status === "rejected")) {
      error = "登录服务暂未就绪，请稍后再试。";
      emit();
    }
    return getState();
  })();
  // Keep rejected initialization observable to callers without an unhandled rejection.
  ready.catch(() => {});
  const syncVisible = () => {
    if (!document.hidden && !busy) ready.then(refresh).catch(() => {});
  };
  document.addEventListener("visibilitychange", syncVisible);
  for (const event of ["focus", "pageshow"])
    window.addEventListener(event, syncVisible);
  setInterval(() => {
    emit();
    syncVisible();
  }, 5000);
  window.ChatDraw = Object.freeze({
    version: 1,
    ready,
    getState,
    refresh: () =>
      submitting ? submitting.catch(() => {}).then(refresh) : refresh(),
    login,
    loginWithWechat,
    logout,
    participate,
    records,
    campaigns,
    subscribe(fn) {
      listeners.add(fn);
      fn(getState());
      return () => listeners.delete(fn);
    },
  });
})();
