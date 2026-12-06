export type Mode = "instant" | "scheduled";
export type State = "draft" | "active" | "paused" | "completed";
export type Phase =
  "draft" | "upcoming" | "ongoing" | "paused" | "awaiting_draw" | "ended";
export type Prize = {
  id: string;
  name: string;
  image_url?: string;
  weight: number;
  stock: number;
};
export type Campaign = {
  id: string;
  name: string;
  description: string;
  template_html?: string;
  mode: Mode;
  state: State;
  phase?: Phase;
  server_time?: string;
  starts_at: string;
  ends_at: string;
  draw_at: string | null;
  per_user_limit: number;
  miss_weight: number;
  prizes: Prize[];
  created_at: string;
  entries: number;
  winners: number;
  remaining: number;
  inventory: Record<string, number>;
};
export type DrawRecord = {
  id: string;
  campaign_id: string;
  campaign_name: string;
  user_id: string;
  idempotency_key: string;
  status: "pending" | "won" | "lost";
  prize_id: string | null;
  prize_name: string | null;
  created_at: string;
  decided_at: string | null;
  claimed_at: string | null;
};
export type Audit = {
  id: number;
  actor: string;
  action: string;
  target: string;
  created_at: string;
};
export type Overview = {
  campaigns: number;
  active: number;
  entries: number;
  winners: number;
  unclaimed: number;
  days: { date: string; entries: number; winners: number }[];
};
export type Page<T> = { items: T[]; total: number };
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
let token = sessionStorage.getItem("shiguang-chatdraw-admin-key") || "";
export const ADMIN_AUTH_EXPIRED = "shiguang-chatdraw-admin-auth-expired";
export function setToken(value: string) {
  token = value;
  if (value) sessionStorage.setItem("shiguang-chatdraw-admin-key", value);
  else sessionStorage.removeItem("shiguang-chatdraw-admin-key");
}
export function hasToken() {
  return !!token;
}
async function adminFetch(
  path: string,
  options: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(options.headers);
  const requestToken = token;
  headers.set("Authorization", `Bearer ${requestToken}`);
  if (options.body) headers.set("Content-Type", "application/json");
  const response = await fetch(`/api/admin${path}`, { ...options, headers });
  if (response.status === 401 && requestToken === token) {
    setToken("");
    window.dispatchEvent(new Event(ADMIN_AUTH_EXPIRED));
  }
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new ApiError(
      data.error?.message || "请求失败，请重试",
      response.status,
    );
  }
  return response;
}
export async function api<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  return (await adminFetch(path, options)).json() as Promise<T>;
}
export const num = (n: number) => new Intl.NumberFormat("zh-CN").format(n);
export const date = (value?: string | null) =>
  value
    ? new Intl.DateTimeFormat("zh-CN", {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Asia/Hong_Kong",
      }).format(new Date(value))
    : "—";

export function campaignPhase(c: Campaign): Phase {
  if (c.phase) return c.phase;
  if (c.state === "draft") return "draft";
  if (c.state === "completed") return "ended";
  const now = Date.parse(c.server_time || "") || Date.now();
  if (now >= Date.parse(c.ends_at))
    return c.mode === "scheduled" ? "awaiting_draw" : "ended";
  if (c.state === "paused") return "paused";
  return now < Date.parse(c.starts_at) ? "upcoming" : "ongoing";
}

export type DesignProvider = {
  base_url: string;
  models: string[];
  enabled: boolean;
  has_api_key: boolean;
  id: string;
  name: string;
  model: string;
  available: boolean;
};
