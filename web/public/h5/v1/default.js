(() => {
  const sdk = window.ChatDraw;
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  let activity,
    user = null,
    config = {},
    status = null,
    busy = false;
  let activityOffset = 0,
    recordOffset = 0,
    currentPhase = "loading",
    previousRecord,
    displayedResult;
  const phase = () => currentPhase;
  const now = () => Date.parse(activity?.server_time || "") || Date.now();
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
    $$("[data-inventory]").forEach((el) => {
      const stock = Number(el.dataset.stock);
      el.textContent =
        "剩余 " +
        (activity.inventory[el.dataset.inventory] ?? "—") +
        " / " +
        stock;
    });
  }
  function showResult(record) {
    if (!record) return;
    displayedResult = record;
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
        ? "你抽中了「" +
            record.prize_name +
            "」。" +
            sdk.claimStatus(record) +
            "，可查看领奖详情。"
        : record.status === "pending"
          ? "报名已保存，可在统一开奖后查看结果。"
          : "本次未中奖。每次结果均独立产生，感谢你认真参与。",
    );
    const previous = $("[data-result-claim]");
    if (previous) previous.remove();
    if (record.status === "won") {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.resultClaim = "";
      button.className = "dialog-button";
      button.textContent = "查看领奖详情";
      button.addEventListener("click", () => sdk.showClaim(record));
      $("#result-dialog").insertBefore(
        button,
        $("#result-dialog .dialog-button[data-close]"),
      );
    }
    open("#result-dialog");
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
      const page = await sdk.records(recordOffset);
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
              ? sdk.claimStatus(record)
              : "未中奖";
        col.append(name, detail);
        row.append(col, state);
        if (record.status === "won") {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = "领奖详情";
          button.className = "record-claim";
          button.addEventListener("click", () => sdk.showClaim(record));
          row.append(button);
        }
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
  const updateClaimRecord = (event) => {
    if ($("#records-dialog").open) showRecords();
    if ($("#result-dialog").open && displayedResult?.id === event.detail.id)
      showResult(event.detail);
  };
  document.addEventListener("chatdraw:claim-updated", updateClaimRecord);
  document.addEventListener("chatdraw:record-updated", updateClaimRecord);
  async function showActivities(more = false) {
    if (!more) {
      activityOffset = 0;
      $("[data-activity-list]").replaceChildren();
      text("[data-activity-error]", "");
      open("#activities-dialog");
    }
    $("[data-activity-more]").disabled = true;
    try {
      const page = await sdk.campaigns(activityOffset);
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

  sdk.subscribe((state) => {
    activity = state.campaign;
    user = state.user;
    config = state.config;
    status = state.status;
    busy = state.busy;
    currentPhase = state.phase;
    document.body.classList.toggle(
      "drawing",
      busy && activity.mode === "instant",
    );
    message(state.error);
    render();
    $("[data-dev-form]").hidden = !config.dev_login_enabled;
    $("[data-wechat]").hidden = !config.wechat_enabled;
    $("[data-wechat]").disabled = !config.wechat_enabled;
    text(
      "[data-login-mode]",
      state.preview
        ? "模拟预览，不产生真实参与记录。"
        : config.dev_login_enabled
          ? "当前为本地体验模式，体验账号与微信账号相互独立。"
          : config.wechat_enabled
            ? "登录后即可参与活动，并查看你的参与记录。"
            : "登录服务暂未开放，请稍后再试。",
    );
    const latest = status?.latest_record;
    if (
      previousRecord?.id === latest?.id &&
      previousRecord?.status === "pending" &&
      latest.status !== "pending"
    )
      showResult(latest);
    previousRecord = latest;
  });
  // Static images retain their fallback symbol when loading fails.
  $$(".prize-symbol img").forEach((img) => {
    img.addEventListener("error", () => img.remove(), { once: true });
    if (img.complete && !img.naturalWidth) img.remove();
  });
  $$("[data-close]").forEach((b) =>
    b.addEventListener("click", () => b.closest("dialog").close()),
  );
  $$("dialog").forEach((d) =>
    d.addEventListener("click", (e) => {
      if (e.target === d) d.close();
    }),
  );
  $$("[data-activities]").forEach((b) =>
    b.addEventListener("click", () => showActivities()),
  );
  $("[data-activity-more]").addEventListener("click", () =>
    showActivities(true),
  );
  $$("[data-records]").forEach((b) =>
    b.addEventListener("click", () => showRecords()),
  );
  $("[data-record-more]").addEventListener("click", () => showRecords(true));
  $("[data-profile]").addEventListener("click", () =>
    open(user ? "#account-dialog" : "#login-dialog"),
  );
  $("[data-open-rules]").addEventListener("click", () => open("#rules-dialog"));
  $$("[data-participate]").forEach((b) =>
    b.addEventListener("click", async () => {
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
      try {
        showResult(await sdk.participate());
      } catch (e) {
        message(e.message);
        if (e.status === 401) open("#login-dialog");
      }
    }),
  );
  $("[data-dev-form]").addEventListener("submit", async (e) => {
    e.preventDefault();
    const button = $("[data-local-login]");
    button.disabled = true;
    text("[data-login-error]", "");
    try {
      await sdk.login($("[data-local-id]").value.trim());
      $("#login-dialog").close();
    } catch (e) {
      text("[data-login-error]", e.message);
    } finally {
      button.disabled = false;
    }
  });
  $("[data-wechat]").addEventListener("click", async () => {
    try {
      await sdk.loginWithWechat();
      if (sdk.getState().preview) $("#login-dialog").close();
    } catch (e) {
      text("[data-login-error]", e.message);
    }
  });
  $("[data-logout]").addEventListener("click", async () => {
    try {
      await sdk.logout();
      $("#account-dialog").close();
    } catch (e) {
      message(e.message);
    }
  });
  sdk.ready
    .then(() => {
      if (new URLSearchParams(location.search).has("auth_error"))
        message("微信登录未完成，请重新尝试。");
    })
    .catch((e) => message(e.message));
})();
