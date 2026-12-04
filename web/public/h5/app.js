(() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const query = new URLSearchParams(location.search);
  const routeID = location.pathname.match(
    /^\/h5\/campaigns\/([a-f0-9-]{36})\/?$/i,
  )?.[1];
  let activityID = query.get("campaign") || routeID || "";
  let activityOffset = 0;
  let activity,
    user = null,
    config = {},
    status = null,
    busy = false,
    serverOffset = 0,
    recordOffset = 0;
  const pendingKeys = new Map();
  let ready = false;
  let syncPromise = null;
  const request = async (path, options = {}) => {
    const response = await fetch("/api" + path, {
      credentials: "same-origin",
      ...options,
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...options.headers,
      },
    });
    const type = response.headers.get("Content-Type") || "";
    const data = type.includes("application/json")
      ? await response.json()
      : null;
    if (!response.ok)
      throw Object.assign(
        new Error(data?.error?.message || "暂时无法连接活动服务，请稍后再试"),
        { status: response.status, code: data?.error?.code },
      );
    return data;
  };
  const text = (selector, value) =>
    $$(selector).forEach((el) => (el.textContent = String(value)));
  const date = (value) =>
    new Intl.DateTimeFormat("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Hong_Kong",
    }).format(new Date(value));
  const open = (selector) => {
    const dialog = $(selector);
    if (!dialog.open) {
      dialog.showModal();
      if (dialog.id === "login-dialog") {
        $("#login-title").focus({ preventScroll: true });
      }
    }
  };
  const message = (value) => {
    text("[data-error]", value);
    $("[data-error]").classList.toggle("visible", !!value);
  };
  const now = () => Date.now() + serverOffset;
  const phase = () =>
    !activity
      ? "loading"
      : activity.state === "completed" || now() >= Date.parse(activity.ends_at)
        ? "ended"
        : activity.state === "paused"
          ? "paused"
          : now() < Date.parse(activity.starts_at)
            ? "upcoming"
            : "active";
  const safeKey = () => {
    if (globalThis.crypto?.getRandomValues) {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return (
        "h5-" +
        Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
      );
    }
    return (
      "h5-" +
      Date.now().toString(36) +
      "-" +
      Math.random().toString(36).slice(2)
    );
  };
  const keyStorage = () =>
    "shiguang-chatdraw-participation:" + activityID + ":" + user.id;
  const readKey = () => {
    const slot = keyStorage();
    if (pendingKeys.has(slot)) return pendingKeys.get(slot);
    let key;
    try {
      key = sessionStorage.getItem(slot);
    } catch {}
    key = key || safeKey();
    pendingKeys.set(slot, key);
    try {
      sessionStorage.setItem(slot, key);
    } catch {}
    return key;
  };
  const clearKey = () => {
    pendingKeys.delete(keyStorage());
    try {
      sessionStorage.removeItem(keyStorage());
    } catch {}
  };
  function render() {
    text("[data-profile]", user ? "我的账户" : "登录");
    text("[data-account-name]", user?.display_name || "尚未登录");
    text(
      "[data-account-description]",
      "参与记录会保存在当前账号下。退出后可以切换其他账号。",
    );
    text("[data-logout]", "退出当前账号");
    text(
      "[data-auth-mode]",
      user?.provider === "development" ? "本地体验用户" : "微信用户",
    );
    if (!activity) return;
    document.title = activity.name + " · 拾光 ChatDraw";
    text("[data-campaign-name]", activity.name);
    text(
      "[data-date]",
      date(activity.starts_at) + " — " + date(activity.ends_at),
    );
    text(
      "[data-time-label]",
      activity.mode === "scheduled"
        ? "报名时间（北京时间）"
        : "活动时间（北京时间）",
    );
    text(
      "[data-mode]",
      activity.mode === "scheduled" ? "定时开奖" : "即时开奖",
    );

    text("[data-opportunity]", user && status ? status.remaining : "—");
    text("[data-chance-label]", user ? "剩余参与机会" : "登录后查看机会");
    const p = phase();
    text(
      "[data-state]",
      {
        active: "进行中",
        paused: "已暂停",
        upcoming: "未开始",
        ended:
          activity.mode === "scheduled" && activity.state !== "completed"
            ? "待开奖"
            : "已结束",
        loading: "加载中",
      }[p],
    );
    let label = activity.mode === "scheduled" ? "立即报名" : "立即抽奖";
    if (busy) label = "正在提交…";
    else if (p === "upcoming") label = "活动尚未开始";
    else if (p === "paused") label = "活动已暂停";
    else if (p === "ended") label = "查看参与记录";
    else if (user && status?.remaining === 0) label = "查看我的结果";
    else if (!user) label = "登录并参与";
    $$("[data-participate]").forEach((button) => {
      button.textContent = label;
      button.disabled =
        busy || p === "loading" || p === "upcoming" || p === "paused";
    });
    text(
      "[data-rule-limit]",
      activity.mode === "scheduled"
        ? "每人仅可报名一次，每人最多中一个奖项。"
        : "每人最多参与 " +
            activity.per_user_limit +
            " 次，结果以本次服务端抽取为准。",
    );
    text(
      "[data-rule-mode]",
      activity.mode === "scheduled"
        ? "报名截止后统一开奖，可在「我的记录」查看结果。"
        : "按展示的奖项权重随机抽取。奖品售罄后，抽中该奖项视为未中奖。",
    );
    text(
      "[data-description]",
      activity.description ||
        "活动奖品及领取方式以主办方说明为准。中奖后请保留参与记录。",
    );
    text(
      "[data-status-note]",
      activity.mode === "scheduled"
        ? "统一开奖：" + date(activity.draw_at) + "（北京时间）"
        : "参与后立即获得结果，抽奖机会仅在成功提交后扣减。",
    );
    if (user && status?.latest_record?.status === "pending")
      text(
        "[data-status-note]",
        "你已报名，等待 " + date(activity.draw_at) + " 统一开奖。",
      );
    const prizes = $("[data-prizes]");
    prizes.replaceChildren();
    const total = activity.prizes.reduce(
      (n, p) => n + p.weight,
      activity.miss_weight,
    );

    activity.prizes.forEach((p, i) => {
      const row = document.createElement("div");
      row.className = "prize";
      const icon = document.createElement("span");
      icon.className = "prize-symbol";
      icon.textContent = i === 0 ? "礼" : "赏";
      if (p.image_url) {
        const img = document.createElement("img");
        img.alt = "";
        img.loading = "lazy";
        img.referrerPolicy = "no-referrer";
        img.addEventListener("error", () => img.remove(), { once: true });
        img.src = p.image_url;
        icon.append(img);
      }
      row.append(icon);
      const copy = document.createElement("div"),
        name = document.createElement("h3"),
        detail = document.createElement("p");
      name.textContent = p.name;
      detail.textContent =
        activity.mode === "scheduled"
          ? "中奖名额 " + p.stock + " 位"
          : "中奖概率 " +
            (total ? (p.weight / total) * 100 : 0).toFixed(2) +
            "%";
      copy.append(name, detail);
      row.append(copy);
      const balance = document.createElement("span");
      const remaining = activity.inventory[p.id] ?? p.stock;
      balance.textContent = "剩余 " + remaining + " / " + p.stock;
      row.append(balance);
      prizes.append(row);
    });
  }
  async function loadStatus(showChange = false) {
    if (!user || !activity) return;
    const userID = user.id;
    const campaignID = activityID;
    const old = status?.latest_record?.status;
    const data = await request("/v1/campaigns/" + campaignID + "/me");
    if (user?.id !== userID || activityID !== campaignID) return;
    status = data;
    render();
    if (
      showChange &&
      old === "pending" &&
      status.latest_record?.status !== "pending"
    )
      showResult(status.latest_record);
  }
  // Polling, foreground events and rejected submissions share one refresh.
  // Participation waits for an in-flight refresh so an older quota response
  // cannot overwrite a newly submitted result.
  function syncActivity(showChange = true) {
    if (syncPromise) return syncPromise;
    syncPromise = (async () => {
      await loadActivity();
      render();
      try {
        await loadStatus(showChange);
      } catch (error) {
        if (error.status === 401) {
          user = null;
          status = null;
          render();
        }
        throw error;
      }
    })().finally(() => {
      syncPromise = null;
    });
    return syncPromise;
  }
  function syncWhenVisible() {
    if (ready && !document.hidden && !busy) syncActivity().catch(() => {});
  }
  const validID = (value) =>
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
      value,
    );
  async function loadActivity() {
    if (!activityID) {
      let page = await request("/v1/campaigns?status=active&limit=100");
      if (page.server_time)
        serverOffset = Date.parse(page.server_time) - Date.now();
      let items = page.items || [];
      const active = items.filter(
        (c) =>
          now() >= Date.parse(c.starts_at) && now() < Date.parse(c.ends_at),
      );
      let chosen =
        active.find((c) => c.remaining > 0) ||
        active[0] ||
        items.find((c) => now() < Date.parse(c.starts_at));
      if (!chosen) {
        page = await request("/v1/campaigns?limit=1");
        chosen = page.items?.[0];
      }
      if (!chosen) {
        text("[data-campaign-name]", "新的惊喜正在准备");
        message("暂时还没有可参与的活动，请稍后再来。");
        text("[data-state]", "暂无活动");
        text("[data-mode]", "敬请期待");
        text("[data-prizes]", "新的好礼正在准备中。");
        for (const button of $$("[data-participate]")) {
          button.disabled = true;
          button.textContent = "暂无活动";
        }
        return;
      }
      activityID = chosen.id;
    }
    if (!validID(activityID))
      throw new Error("活动链接无效，请从活动中心重新选择。");
    const data = await request("/v1/campaigns/" + activityID);
    if (!data?.id || !Array.isArray(data.prizes))
      throw new Error("暂时无法加载这场活动，请稍后再试。");
    activity = data;
    if (data.server_time)
      serverOffset = Date.parse(data.server_time) - Date.now();
    const target = new URL("/h5/campaigns/" + activityID, location.origin);
    if (query.has("auth_error"))
      target.searchParams.set("auth_error", query.get("auth_error"));
    history.replaceState(null, "", target.pathname + target.search);
  }
  async function showActivities(more = false) {
    if (!more) {
      activityOffset = 0;
      $("[data-activity-list]").replaceChildren();
      text("[data-activity-error]", "");
      open("#activities-dialog");
    }
    $("[data-activity-more]").disabled = true;
    try {
      const page = await request(
        "/v1/campaigns?limit=20&offset=" + activityOffset,
      );
      if (!page.items.length && activityOffset === 0) {
        const p = document.createElement("p");
        p.className = "empty-activities";
        p.textContent = "新的惊喜正在准备，稍后再来看看。";
        $("[data-activity-list]").append(p);
      }
      page.items.forEach((c) => {
        const button = document.createElement("button");
        button.className = "event-select";
        const name = document.createElement("strong"),
          detail = document.createElement("small");
        name.textContent = c.name;
        const state =
          c.state === "completed"
            ? "已结束"
            : now() >= Date.parse(c.ends_at)
              ? c.mode === "scheduled"
                ? "待开奖"
                : "已结束"
              : c.state === "paused"
                ? "已暂停"
                : now() < Date.parse(c.starts_at)
                  ? "未开始"
                  : "进行中";
        detail.textContent =
          state +
          " · " +
          (c.mode === "scheduled" ? "定时开奖" : "即时开奖") +
          " · " +
          date(c.ends_at) +
          " 截止";
        button.append(name, detail);
        button.addEventListener("click", () => {
          location.href = "/h5/campaigns/" + encodeURIComponent(c.id);
        });
        $("[data-activity-list]").append(button);
      });
      activityOffset += page.items.length;
      $("[data-activity-more]").hidden = activityOffset >= page.total;
    } catch (error) {
      text("[data-activity-error]", error.message);
    } finally {
      $("[data-activity-more]").disabled = false;
    }
  }
  async function refresh() {
    message("");
    const results = await Promise.allSettled([
      loadActivity(),
      request("/auth/config").then((data) => (config = data)),
      request("/auth/me")
        .then((data) => (user = data))
        .catch((error) => {
          if (error.status === 401) user = null;
          else throw error;
        }),
    ]);
    render();
    if (results[0].status === "rejected") {
      message(results[0].reason.message);
      $$("[data-participate]").forEach((b) => (b.disabled = true));
      return;
    }
    if (results[1].status === "rejected")
      message("登录服务暂未就绪，请稍后再试。");
    if (user) {
      try {
        await loadStatus();
      } catch (error) {
        message(error.message);
      }
    }
    text(
      "[data-login-mode]",
      config.dev_login_enabled
        ? "当前为本地体验模式，体验账号与微信账号相互独立。"
        : config.wechat_enabled
          ? "登录后即可参与活动，并查看你的参与记录。"
          : "登录服务暂未开放，请稍后再试。",
    );
    $("[data-dev-form]").hidden = !config.dev_login_enabled;
    $("[data-wechat]").hidden = !config.wechat_enabled;
    $("[data-wechat]").disabled = !config.wechat_enabled;
  }
  function showResult(record) {
    if (!record) return;
    text(
      "[data-result-title]",
      record.status === "pending"
        ? "报名成功"
        : record.status === "won"
          ? "这份幸运属于你"
          : "谢谢你的参与",
    );
    text(
      "[data-result-mark]",
      record.status === "won"
        ? "喜"
        : record.status === "pending"
          ? "候"
          : "愿",
    );
    text(
      "[data-result-copy]",
      record.status === "won"
        ? "你抽中了「" + record.prize_name + "」。请按活动说明联系主办方领取。"
        : record.status === "pending"
          ? "报名已保存，可在统一开奖后查看结果。"
          : "本次未中奖。每次结果均独立产生，感谢你认真参与。",
    );
    open("#result-dialog");
  }
  async function participate() {
    if (!activity || busy) return;
    if (syncPromise) await syncPromise.catch(() => {});
    if (busy) return;
    if (!user) {
      open("#login-dialog");
      return;
    }
    if (phase() === "ended" || status?.remaining === 0) {
      if (status?.latest_record) showResult(status.latest_record);
      else await showRecords();
      return;
    }
    if (phase() !== "active") return;
    busy = true;
    if (activity.mode === "instant") document.body.classList.add("drawing");
    message("");
    render();
    try {
      const result = await request(
        "/v1/campaigns/" +
          activityID +
          (activity.mode === "scheduled" ? "/entries" : "/draw"),
        { method: "POST", headers: { "Idempotency-Key": readKey() } },
      );
      clearKey();
      status = {
        used: (status?.used || 0) + 1,
        remaining: Math.max(
          (status?.remaining ?? activity.per_user_limit) - 1,
          0,
        ),
        latest_record: result,
      };
      render();
      showResult(result);
      await syncActivity(false).catch(() => {});
    } catch (error) {
      message(error.message);
      if (error.status === 401) {
        user = null;
        status = null;
        open("#login-dialog");
      }
      if (
        error.code === "campaign_closed" ||
        error.code === "participation_limit"
      )
        await syncActivity(false).catch(() => {});
    } finally {
      busy = false;
      document.body.classList.remove("drawing");
      render();
    }
  }
  async function showRecords(more = false) {
    if (!user) {
      open("#login-dialog");
      return;
    }
    if (!more) {
      recordOffset = 0;
      text("[data-record-error]", "");
      $("[data-record-list]").replaceChildren();
      open("#records-dialog");
    }
    $("[data-record-more]").disabled = true;
    try {
      const page = await request(
        "/v1/me/records?campaign_id=" +
          activityID +
          "&limit=20&offset=" +
          recordOffset,
      );
      if (!page.items.length && recordOffset === 0) {
        const p = document.createElement("p");
        p.className = "dialog-copy";
        p.textContent = "你还没有参与这场活动，准备好迎接一份幸运了吗？";
        $("[data-record-list]").append(p);
      }
      page.items.forEach((record) => {
        const row = document.createElement("div");
        row.className = "record-item";
        const col = document.createElement("div"),
          name = document.createElement("strong"),
          detail = document.createElement("p"),
          state = document.createElement("span");
        name.textContent = record.prize_name || activity.name;
        detail.textContent =
          date(record.created_at) + " · " + record.id.slice(0, 8);
        state.textContent =
          record.status === "pending"
            ? "待开奖"
            : record.status === "won"
              ? record.claimed_at
                ? "已核销"
                : "已中奖"
              : "未中奖";
        col.append(name, detail);
        row.append(col, state);
        $("[data-record-list]").append(row);
      });
      recordOffset += page.items.length;
      $("[data-record-more]").hidden = recordOffset >= page.total;
    } catch (error) {
      text("[data-record-error]", error.message);
    } finally {
      $("[data-record-more]").disabled = false;
    }
  }
  $$("[data-activities]").forEach((b) =>
    b.addEventListener("click", () => showActivities()),
  );
  $("[data-activity-more]").addEventListener("click", () =>
    showActivities(true),
  );
  $$("[data-close]").forEach((b) =>
    b.addEventListener("click", () => b.closest("dialog").close()),
  );
  $$("dialog").forEach((d) =>
    d.addEventListener("click", (e) => {
      if (e.target === d) d.close();
    }),
  );
  $$("[data-participate]").forEach((b) =>
    b.addEventListener("click", participate),
  );
  $$("[data-records]").forEach((b) =>
    b.addEventListener("click", () => showRecords()),
  );
  $("[data-record-more]").addEventListener("click", () => showRecords(true));
  $("[data-profile]").addEventListener("click", () =>
    open(user ? "#account-dialog" : "#login-dialog"),
  );
  $("[data-open-rules]").addEventListener("click", () => open("#rules-dialog"));
  $("[data-dev-form]").addEventListener("submit", async (e) => {
    e.preventDefault();
    const button = $("[data-local-login]");
    button.disabled = true;
    text("[data-login-error]", "");
    try {
      user = await request("/auth/dev-login", {
        method: "POST",
        body: JSON.stringify({ user_id: $("[data-local-id]").value.trim() }),
      });
      $("#login-dialog").close();
      await loadStatus();
      render();
    } catch (error) {
      text("[data-login-error]", error.message);
    } finally {
      button.disabled = false;
    }
  });
  $("[data-wechat]").addEventListener("click", () => {
    location.href =
      "/api/auth/wechat/start?return_to=" +
      encodeURIComponent("/h5/campaigns/" + activityID);
  });
  $("[data-logout]").addEventListener("click", async () => {
    try {
      await request("/auth/logout", { method: "POST" });
      user = null;
      status = null;
      $("#account-dialog").close();
      render();
    } catch (error) {
      message(error.message);
    }
  });
  const authError = query.get("auth_error");
  refresh()
    .then(() => {
      if (authError) message("微信登录未完成，请重新尝试。");
    })
    .catch((error) => message(error.message))
    .finally(() => {
      ready = true;
    });
  document.addEventListener("visibilitychange", syncWhenVisible);
  window.addEventListener("focus", syncWhenVisible);
  window.addEventListener("pageshow", syncWhenVisible);
  setInterval(() => {
    render();
    syncWhenVisible();
  }, 5000);
})();
