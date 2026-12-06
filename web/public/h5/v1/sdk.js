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
        fulfillment: {},
        fulfillment_prize:
          result === "won" ? structuredClone(prize) : undefined,
        fulfillment_status:
          result === "won"
            ? prize.claim_fields?.length
              ? "awaiting_submission"
              : "awaiting_delivery"
            : undefined,
      };
      mockRecords.unshift(record);
      if (result === "won")
        campaign.inventory[prize.id] = Math.max(
          (campaign.inventory[prize.id] ?? prize.stock) - 1,
          0,
        );
      return record;
    }
    if (
      u.pathname.startsWith("/v1/me/records/") &&
      u.pathname.endsWith("/claim")
    ) {
      const record = mockRecords.find(
        (r) => u.pathname === "/v1/me/records/" + r.id + "/claim",
      );
      if (!record) throw fail("记录不存在", "not_found", 404);
      record.fulfillment = {
        ...record.fulfillment,
        revision: (record.fulfillment?.revision || 0) + 1,
        values: JSON.parse(init.body).values,
        submitted_at: new Date().toISOString(),
        return_reason: "",
      };
      record.fulfillment_status = "awaiting_delivery";
      return structuredClone(record);
    }
    if (u.pathname.startsWith("/v1/me/records/")) {
      const record = mockRecords.find(
        (r) => u.pathname === "/v1/me/records/" + r.id,
      );
      if (!record) throw fail("记录不存在", "not_found", 404);
      return structuredClone(record);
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
    if (data.prizes) {
      for (const prize of campaign.prizes) {
        const live = data.prizes.find((p) => p.id === prize.id);
        if (live) prize.claim_instructions = live.claim_instructions || "";
      }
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
    activeClaim?.close();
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
    activeClaim?.close();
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
        activeClaim?.close();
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
  const claimStatus = (record) => {
    if (record.claimed_at || record.fulfillment_status === "completed")
      return (record.fulfillment_prize?.delivery_method || "onsite") ===
        "onsite"
        ? "已领取"
        : "已完成";
    if (record.fulfillment_status === "needs_correction") return "待补充资料";
    if (record.fulfillment_status === "awaiting_submission")
      return "待提交资料";
    return { shipping: "待发货", online: "待交付", onsite: "待领取" }[
      record.fulfillment_prize?.delivery_method || "onsite"
    ];
  };
  async function submitClaim(recordID, values, expectedRevision) {
    await ready;
    if (!user) throw fail("请先登录", "unauthorized", 401);
    const generation = epoch;
    const record = await request(
      "/v1/me/records/" + encodeURIComponent(recordID) + "/claim",
      {
        method: "POST",
        body: JSON.stringify({ values, expected_revision: expectedRevision }),
      },
    );
    if (generation === epoch) {
      await refresh().catch(() => {});
      document.dispatchEvent(
        new CustomEvent("chatdraw:claim-updated", { detail: record }),
      );
    }
    return record;
  }
  let activeClaim = null;
  const getRecord = (recordID) =>
    request("/v1/me/records/" + encodeURIComponent(recordID));
  function showClaim(record) {
    if (record.status !== "won") return;
    const prize =
      record.fulfillment_prize ||
      campaign.prizes.find((p) => p.id === record.prize_id);
    if (!prize) return;
    activeClaim?.close();
    const generation = epoch;
    const controller = new AbortController();
    let current = record,
      loaded = false,
      saving = false,
      fetching = null;
    const dialog = document.createElement("dialog");
    dialog.id = "chatdraw-claim";
    dialog.setAttribute("aria-label", "奖品领奖");
    Object.assign(dialog.style, {
      width: "min(92vw,480px)",
      maxHeight: "85dvh",
      overflowY: "auto",
      padding: "24px",
      border: "1px solid #ddd6c9",
      borderRadius: "18px",
      background: "#fffdf8",
      color: "#302d27",
      boxSizing: "border-box",
      fontFamily: "system-ui,sans-serif",
    });
    const el = (tag, text) => {
      const node = document.createElement(tag);
      if (text !== undefined) node.textContent = text;
      return node;
    };
    const close = el("button", "关闭");
    close.type = "button";
    close.style.float = "right";
    close.onclick = () => dialog.close();
    const state = el("p"),
      instructions = el("p"),
      returned = el("p"),
      delivered = el("p"),
      feedback = el("p");
    state.setAttribute("role", "status");
    feedback.setAttribute("role", "status");
    for (const node of [instructions, returned, delivered]) {
      node.style.whiteSpace = "pre-wrap";
      node.style.overflowWrap = "anywhere";
    }
    const numberLabel = el("label", "获奖记录编号");
    const number = el("input");
    number.readOnly = true;
    number.value = record.id;
    number.setAttribute("aria-label", "获奖记录编号");
    number.onfocus = () => number.select();
    Object.assign(number.style, {
      display: "block",
      width: "100%",
      boxSizing: "border-box",
      fontSize: "13px",
      padding: "8px",
      margin: "8px 0",
    });
    const copy = el("button", "复制编号");
    copy.type = "button";
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(record.id);
        feedback.textContent = "获奖记录编号已复制";
      } catch {
        number.focus();
        number.select();
        feedback.textContent = "请长按或选中编号复制";
      }
    };
    numberLabel.append(number);
    dialog.append(
      close,
      el("h2", record.prize_name),
      state,
      numberLabel,
      copy,
      instructions,
      returned,
      delivered,
    );
    const form = el("form"),
      inputs = new Map();
    for (const field of prize.claim_fields || []) {
      const group = el("div");
      group.style.margin = "18px 0";
      group.append(el("strong", field.label + (field.required ? " *" : "")));
      if (field.hint) group.append(el("p", field.hint));
      const parts =
        field.type === "address"
          ? [
              [field.id + ".recipient", "收件人", "text"],
              [field.id + ".phone", "手机号", "tel"],
              [field.id + ".address", "详细地址", "textarea"],
            ]
          : [
              [
                field.id,
                field.label,
                field.type === "textarea"
                  ? "textarea"
                  : field.type === "phone"
                    ? "tel"
                    : field.type === "email"
                      ? "email"
                      : "text",
              ],
            ];
      for (const [key, label, type] of parts) {
        const wrapper = el("label");
        wrapper.style.display = "block";
        wrapper.style.marginTop = "8px";
        if (field.type === "address") wrapper.append(el("span", label));
        const input = el(type === "textarea" ? "textarea" : "input");
        if (type !== "textarea") input.type = type;
        input.setAttribute(
          "aria-label",
          field.type === "address" ? field.label + " · " + label : field.label,
        );
        input.name = key;
        input.required = field.required;
        input.maxLength = 1200;
        input.value = record.fulfillment?.values?.[key] || "";
        Object.assign(input.style, {
          display: "block",
          width: "100%",
          boxSizing: "border-box",
          padding: "12px",
          marginTop: "6px",
          border: "1px solid #d4cdbf",
          borderRadius: "8px",
          fontSize: "16px",
          color: "#302d27",
        });
        wrapper.append(input);
        group.append(wrapper);
        inputs.set(key, input);
      }
      form.append(group);
    }
    const submit = el("button");
    submit.type = "submit";
    Object.assign(submit.style, {
      padding: "12px 18px",
      background: "#343c31",
      color: "white",
      border: "0",
      borderRadius: "10px",
      fontSize: "16px",
    });
    form.append(feedback, submit);
    dialog.append(form);
    function update(next, saved = false) {
      const locked =
        !!next.claimed_at || next.fulfillment_status === "completed";
      let dirty = false;
      for (const [key, input] of inputs) {
        const edited =
          input.value !== (current.fulfillment?.values?.[key] || "");
        dirty ||= edited;
        if (saved || locked || !edited)
          input.value = next.fulfillment?.values?.[key] || "";
        input.disabled = locked || saving;
        input.style.background = locked ? "#f3f0e9" : "white";
      }
      if (locked && dirty && !saved)
        feedback.textContent =
          "主办方已完成交付，未提交的修改没有保存，现展示已保存资料。";
      current = next;
      state.textContent = loaded ? claimStatus(next) : "正在读取最新领奖记录…";
      instructions.textContent =
        next.fulfillment_prize?.claim_instructions || "";
      returned.textContent = next.fulfillment?.return_reason
        ? "请补充资料：" + next.fulfillment.return_reason
        : "";
      const d = next.fulfillment?.delivery || {};
      delivered.textContent = locked
        ? [d.carrier, d.tracking_number, d.content]
            .filter(Boolean)
            .join("\n") || "主办方已确认领取。"
        : "";
      submit.hidden = locked || !prize.claim_fields?.length;
      submit.disabled = !loaded || saving || locked;
      submit.textContent = saving
        ? "正在提交…"
        : next.fulfillment?.submitted_at
          ? "保存领奖资料"
          : "提交领奖资料";
    }
    const view = {
      close: () => {
        dialog.close();
        dialog.remove();
        controller.abort();
      },
      refresh: () => {
        if (fetching) return fetching;
        if (saving || !dialog.isConnected) return Promise.resolve();
        if (!user || generation !== epoch) {
          view.close();
          return Promise.resolve();
        }
        fetching = (async () => {
          try {
            const next = await request(
              "/v1/me/records/" + encodeURIComponent(record.id),
              { signal: controller.signal },
            );
            if (
              !dialog.isConnected ||
              generation !== epoch ||
              saving ||
              (next.fulfillment?.revision ?? 0) <
                (current.fulfillment?.revision ?? 0)
            )
              return;
            loaded = true;
            const changed = JSON.stringify(next) !== JSON.stringify(current);
            update(next);
            if (changed)
              document.dispatchEvent(
                new CustomEvent("chatdraw:record-updated", { detail: next }),
              );
          } catch (e) {
            if (controller.signal.aborted) return;
            if (e.status === 401 || e.status === 404) {
              view.close();
              return;
            }
            feedback.textContent = "暂时无法刷新领奖记录，请稍后重试。";
          } finally {
            fetching = null;
          }
        })();
        return fetching;
      },
    };
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (
        !loaded ||
        saving ||
        current.claimed_at ||
        current.fulfillment_status === "completed"
      )
        return;
      const values = Object.fromEntries(
        [...inputs].map(([key, input]) => [key, input.value]),
      );
      const revision = current.fulfillment?.revision ?? 0;
      saving = true;
      close.disabled = true;
      update(current);
      feedback.textContent = "正在提交…";
      try {
        const next = await submitClaim(record.id, values, revision);
        if (!dialog.isConnected || generation !== epoch) return;
        saving = false;
        update(next, true);
        feedback.textContent = "领奖资料已保存。";
      } catch (e) {
        feedback.textContent = e.message;
        if (e.code === "record_changed") {
          saving = false;
          await view.refresh();
        }
      } finally {
        saving = false;
        close.disabled = false;
        if (dialog.isConnected) update(current);
      }
    });
    dialog.addEventListener(
      "close",
      () => {
        controller.abort();
        dialog.remove();
        if (activeClaim === view) activeClaim = null;
      },
      { once: true },
    );
    activeClaim = view;
    document.body.append(dialog);
    update(record);
    dialog.showModal();
    view.refresh();
  }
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
    if (!document.hidden && !busy)
      ready
        .then(() => Promise.allSettled([refresh(), activeClaim?.refresh()]))
        .catch(() => {});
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
    claimStatus,
    getRecord,
    submitClaim,
    showClaim,
    campaigns,
    subscribe(fn) {
      listeners.add(fn);
      fn(getState());
      return () => listeners.delete(fn);
    },
  });
})();
