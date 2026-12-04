(() => {
  const list = document.querySelector("[data-activity-list]");
  const more = document.querySelector("[data-more]");
  let offset = 0;
  const query = new URLSearchParams(location.search);
  const id = query.get("campaign");
  if (
    id &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)
  ) {
    location.replace("/h5/campaigns/" + id);
    return;
  }
  async function load(first = false) {
    more.disabled = true;
    try {
      const response = await fetch(
        "/api/v1/campaigns?limit=20&offset=" + offset,
      );
      if (!response.ok) throw new Error("暂时无法加载活动，请稍后再试。");
      const page = await response.json();
      const now = Date.parse(page.server_time || "") || Date.now();
      const current = page.items.find(
        (c) =>
          c.state === "active" &&
          now >= Date.parse(c.starts_at) &&
          now < Date.parse(c.ends_at),
      );
      if (first && current) {
        location.replace("/h5/campaigns/" + current.id);
        return;
      }
      document.querySelector("[data-campaign-name]").textContent =
        page.items.length || offset ? "选择一场活动" : "新的惊喜正在准备";
      for (const c of page.items) {
        const link = document.createElement("a");
        link.className = "dialog-button";
        link.href = "/h5/campaigns/" + c.id;
        link.textContent = c.name;
        list.append(link);
      }
      offset += page.items.length;
      more.hidden = offset >= page.total;
    } catch (e) {
      document.querySelector("[data-error]").textContent = e.message;
    } finally {
      more.disabled = false;
    }
  }
  more.addEventListener("click", () => load());
  load(true);
})();
