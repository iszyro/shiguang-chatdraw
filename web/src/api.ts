export type Mode = "instant" | "scheduled";
export type State = "draft" | "active" | "paused" | "completed";
export type Phase =
  "draft" | "upcoming" | "ongoing" | "paused" | "awaiting_draw" | "ended";
export type ClaimField = {
  id: string;
  label: string;
  type: "text" | "textarea" | "phone" | "email" | "address";
  hint?: string;
  required: boolean;
};
export type Delivery = {
  carrier?: string;
  tracking_number?: string;
  content?: string;
};
export type Fulfillment = {
  revision: number;
  values?: Record<string, string>;
  submitted_at?: string;
  return_reason?: string;
  delivery?: Delivery;
  history?: {
    action: string;
    actor: string;
    at: string;
    reason?: string;
    delivery?: Delivery;
  }[];
};
export const fulfillmentNames: Record<string, string> = {
  awaiting_submission: "待提交资料",
  needs_correction: "待补充资料",
  awaiting_delivery: "待交付",
  completed: "已完成",
};
export const deliveryNames: Record<string, string> = {
  shipping: "快递",
  online: "线上交付",
  onsite: "现场领取",
};
export type Prize = {
  delivery_method?: "shipping" | "online" | "onsite";
  claim_fields?: ClaimField[];
  claim_instructions?: string;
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
  fulfillment?: Fulfillment;
  fulfillment_status?: string;
  fulfillment_prize?: Prize;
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
export function fulfillmentLabel(record: DrawRecord): string {
  if (record.status !== "won") return "—";
  const method = record.fulfillment_prize?.delivery_method || "onsite";
  if (record.claimed_at || record.fulfillment_status === "completed")
    return method === "onsite" ? "已领取" : "已完成";
  if (record.fulfillment_status === "awaiting_delivery")
    return method === "shipping"
      ? "待发货"
      : method === "onsite"
        ? "待领取"
        : "待交付";
  return fulfillmentNames[record.fulfillment_status || ""] || "待交付";
}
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
    public code?: string,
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
      data.error?.code,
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
export type DesignMessage = { role: "user" | "assistant"; content: string };
export type DesignEvent = {
  type: "ready" | "tip" | "progress" | "reply" | "result" | "error";
  step?: string;
  message?: string;
  html?: string;
  characters?: number;
  task_id?: string;
};

export async function streamDesign(
  input: {
    task_id?: string;
    provider: string;
    model: string;
    prompt: string;
    campaign: unknown;
    history: DesignMessage[];
  },
  signal: AbortSignal,
  onEvent: (event: DesignEvent) => void,
): Promise<void> {
  const response = await adminFetch("/templates/design", {
    method: "POST",
    body: JSON.stringify(input),
    signal,
    headers: { Accept: "text/event-stream" },
  });
  if (
    !response.headers.get("Content-Type")?.includes("text/event-stream") ||
    !response.body
  )
    throw new Error("未能建立生成连接，请重试");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let end: number;
      while ((end = buffer.indexOf("\n\n")) >= 0) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const data = frame
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        if (!data) continue;
        const event = JSON.parse(data) as DesignEvent;
        if (event.type === "error")
          throw new Error(event.message || "生成失败，请重试");
        if (event.type === "result") {
          if (!event.html || !event.message)
            throw new Error("生成结果不完整，请重试");
        }
        if (event.type === "reply" && !event.message?.trim())
          throw new Error("回复内容为空，请重试");
        onEvent(event);
        if (event.type === "result" || event.type === "reply") return;
      }
      if (done) break;
    }
    throw new Error("生成连接已中断，请重试");
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
