const path = window.location.pathname;

if (path === "/h5" || path.startsWith("/h5/")) {
  const target = new URL("/h5/index.html", window.location.origin);
  target.search = window.location.search;
  const campaign = path.match(
    /^\/h5\/campaigns\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\/?$/i,
  );
  if (campaign) target.searchParams.set("campaign", campaign[1]);
  window.location.replace(target.pathname + target.search);
} else {
  void import("./main");
}
