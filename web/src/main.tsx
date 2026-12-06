import {
  FulfillmentFilter,
  FulfillmentBadge,
} from "./components/RecordControls";
import {
  PrizeClaimEditor,
  FulfillmentPanel,
  PrizeInstructions,
} from "./components/Fulfillment";
import { fulfillmentLabel } from "./api";
import React, {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  BarChart3,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  ClipboardList,
  Copy,
  Code2,
  Download,
  ExternalLink,
  Gift,
  LayoutDashboard,
  LogOut,
  Menu,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Ticket,
  Trash2,
  Trophy,
  Users,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import {
  api,
  ADMIN_AUTH_EXPIRED,
  hasToken,
  setToken,
  num,
  date,
  type Campaign,
  type Prize,
  type DrawRecord,
  type Audit,
  type Overview,
  type Page,
} from "./api";
import { campaignPhase, type Phase } from "./api";
import "./styles.css";
import { DesignProviderSettings } from "./components/DesignProviderSettings";
import {
  TemplateWorkspace,
  blankTemplate,
} from "./components/TemplateWorkspace";

type Nav = "overview" | "campaigns" | "records" | "audits" | "settings";
const navigation: { id: Nav; label: string; icon: LucideIcon }[] = [
  { id: "overview", label: "工作台概览", icon: LayoutDashboard },
  { id: "campaigns", label: "抽奖活动", icon: Ticket },
  { id: "records", label: "开奖记录", icon: ClipboardList },
  { id: "audits", label: "操作日志", icon: ShieldCheck },
];
const stateNames: Record<Phase, string> = {
  draft: "草稿",
  upcoming: "未开始",
  ongoing: "进行中",
  paused: "已暂停",
  awaiting_draw: "待开奖",
  ended: "已结束",
};
const modeNames = { instant: "即时开奖", scheduled: "定时开奖" };
const errorText = (e: unknown) =>
  e instanceof Error ? e.message : "操作失败，请重试";
function useResource<T>(
  load: (signal: AbortSignal) => Promise<T>,
  dependencies: unknown[],
) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    load(controller.signal)
      .then(setData)
      .catch((e) => {
        if (!controller.signal.aborted) setError(errorText(e));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, dependencies);
  return { data, error, loading };
}
function Button({
  children,
  variant = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string }) {
  return (
    <button {...props} className={`btn ${variant} ${props.className || ""}`}>
      {children}
    </button>
  );
}
function IconButton({
  label,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      {...props}
      className={`icon-button ${props.className || ""}`}
      aria-label={label}
      title={label}
    >
      {children}
    </button>
  );
}
function Badge({ campaign }: { campaign: Campaign }) {
  const state = campaignPhase(campaign);
  const style = {
    ongoing: "active",
    upcoming: "draft",
    awaiting_draw: "pending",
    ended: "completed",
    draft: "draft",
    paused: "paused",
  }[state];
  return (
    <span className={`badge ${style}`}>
      <span />
      {stateNames[state]}
    </span>
  );
}
function Status({ record }: { record: DrawRecord }) {
  return (
    <span
      className={`badge ${record.status === "won" ? "winner" : record.status === "pending" ? "pending" : "draft"}`}
    >
      {record.status === "won"
        ? "已中奖"
        : record.status === "pending"
          ? "待开奖"
          : "未中奖"}
    </span>
  );
}
function Empty({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Gift size={28} />
      </span>
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}
function ErrorBox({ message }: { message: string }) {
  return (
    <div role="alert" className="error-box">
      {message}
    </div>
  );
}
function Loading() {
  return (
    <div className="loading" role="status">
      <span className="spinner" />
      正在加载数据…
    </div>
  );
}
function Modal({
  title,
  subtitle,
  onClose,
  children,
  wide = false,
  className = "",
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal ${wide ? "wide" : ""} ${className}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      aria-label={title}
    >
      <div className="modal-header">
        <div>
          <h2>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <IconButton label="关闭" onClick={onClose}>
          <X size={20} />
        </IconButton>
      </div>
      {children}
    </dialog>
  );
}
function Pagination({
  page,
  total,
  onChange,
}: {
  page: number;
  total: number;
  onChange: (page: number) => void;
}) {
  return (
    <div className="pagination">
      <span>共 {num(total)} 条记录 · 每页 10 条</span>
      <div>
        <IconButton
          label="上一页"
          disabled={page === 0}
          onClick={() => onChange(page - 1)}
        >
          <ChevronLeft size={16} />
        </IconButton>
        <span>
          {page + 1} / {Math.max(1, Math.ceil(total / 10))}
        </span>
        <IconButton
          label="下一页"
          disabled={(page + 1) * 10 >= total}
          onClick={() => onChange(page + 1)}
        >
          <ChevronRight size={16} />
        </IconButton>
      </div>
    </div>
  );
}
function Login({ onLogin }: { onLogin: () => void }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setToken(value.trim());
    try {
      await api("/overview");
      onLogin();
    } catch (e) {
      setError(errorText(e));
      setToken("");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="login">
      <div className="login-art">
        <Brand />
        <div className="login-message">
          <span className="eyebrow">MAKE EVERY MOMENT COUNT</span>
          <h1>
            把期待，
            <br />
            变成一份幸运。
          </h1>
          <p>
            从活动发布到奖品核销，
            <br />
            让每一次抽奖都井然有序。
          </p>
          <div className="ticket-art">
            <div className="art-ticket back">
              <Sparkles />
            </div>
            <div className="art-ticket front">
              <Gift size={60} strokeWidth={1.2} />
              <div>
                <small>A LITTLE LUCK</small>
                <strong>幸运正在发生</strong>
              </div>
              <span className="ticket-dashes" />
            </div>
            <span className="art-spark one">✦</span>
            <span className="art-spark two">✦</span>
          </div>
        </div>
        <small className="login-foot">拾光 ChatDraw · 运营管理平台</small>
      </div>
      <main className="login-main">
        <form onSubmit={submit}>
          <span className="login-mark">
            <ShieldCheck size={28} />
          </span>
          <h2>欢迎回到拾光</h2>
          <p>连接管理服务，开启今天的幸运。</p>
          <label htmlFor="admin-key">管理密钥</label>
          <input
            id="admin-key"
            type="password"
            autoComplete="current-password"
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="输入 ADMIN_API_KEY"
            required
          />
          {error && <ErrorBox message={error} />}
          <Button type="submit" variant="primary full" disabled={busy}>
            {busy ? (
              <>
                <span className="spinner" />
                正在连接
              </>
            ) : (
              "进入管理台"
            )}
          </Button>
          <div className="login-note">
            <ShieldCheck size={16} />
            <span>密钥仅保存在当前浏览器会话，退出后清除。</span>
          </div>
        </form>
        <span className="login-bottom">简洁运营 · 公平抽取 · 结果可追溯</span>
      </main>
    </div>
  );
}
function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark">
        <Gift size={24} />
      </span>
      <div>
        拾光<span>ChatDraw Console</span>
      </div>
    </div>
  );
}
function TrendChart({ days }: { days: Overview["days"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(...days.map((d) => d.entries), 1);
  const width = 700,
    height = 175,
    left = 45,
    top = 15;
  const x = (i: number) =>
    left + (i * (width - left - 15)) / Math.max(days.length - 1, 1);
  const y = (n: number) => top + (height - top) * (1 - n / max);
  const line = (key: "entries" | "winners") =>
    days.map((d, i) => `${i ? "L" : "M"}${x(i)},${y(d[key])}`).join(" ");
  return (
    <div className="chart-wrap">
      <svg viewBox="0 0 720 215" role="img" aria-label="最近七天参与及中奖趋势">
        <defs>
          <linearGradient id="area" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#fb775b" stopOpacity=".15" />
            <stop offset="100%" stopColor="#fb775b" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 0.5, 1].map((t) => (
          <g key={t}>
            <line
              x1={left}
              x2={width}
              y1={y(max * t)}
              y2={y(max * t)}
              stroke="#edf0f3"
              strokeDasharray="4 5"
            />
            <text x="0" y={y(max * t) + 4} className="chart-label">
              {num(Math.round(max * t))}
            </text>
          </g>
        ))}
        {days.length > 0 && (
          <>
            <path
              d={`${line("entries")} L${x(days.length - 1)},${height} L${left},${height} Z`}
              fill="url(#area)"
            />
            <path
              d={line("entries")}
              fill="none"
              stroke="#f07659"
              strokeWidth="2.5"
              strokeLinejoin="round"
            />
            <path
              d={line("winners")}
              fill="none"
              stroke="#40a793"
              strokeWidth="2.5"
              strokeLinejoin="round"
            />
          </>
        )}
        {days.map((d, i) => (
          <g
            key={d.date}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
          >
            <text x={x(i)} y="205" textAnchor="middle" className="chart-label">
              {d.date.slice(5).replace("-", "/")}
            </text>
            <rect
              x={x(i) - 30}
              y={top}
              width="60"
              height={height - top}
              fill="transparent"
            >
              <title>
                {d.date}：参与 {d.entries}，中奖 {d.winners}
              </title>
            </rect>
            {hover === i && (
              <>
                <line
                  x1={x(i)}
                  x2={x(i)}
                  y1={top}
                  y2={height}
                  stroke="#cbd5e1"
                  strokeDasharray="3 3"
                />
                <circle cx={x(i)} cy={y(d.entries)} r="4" fill="#f07659" />
              </>
            )}
          </g>
        ))}
      </svg>
      {hover !== null && days[hover] && (
        <div className="chart-tooltip">
          {days[hover].date} · 参与 {num(days[hover].entries)} · 中奖{" "}
          {num(days[hover].winners)}
        </div>
      )}
    </div>
  );
}
function CampaignName({ c, index = 0 }: { c: Campaign; index?: number }) {
  return (
    <div className="campaign-name">
      <span className={`campaign-icon tone-${index % 4}`}>
        {c.mode === "instant" ? <Zap size={21} /> : <CalendarDays size={21} />}
      </span>
      <div>
        <strong>{c.name}</strong>
        <small>{c.description || "每一份期待，都值得被认真对待"}</small>
      </div>
    </div>
  );
}
function CampaignTable({
  items,
  onOpen,
}: {
  items: Campaign[];
  onOpen: (c: Campaign) => void;
}) {
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>活动名称</th>
            <th>开奖方式</th>
            <th>状态</th>
            <th className="numeric">参与人次</th>
            <th>
              活动时间 <span className="muted">UTC+8</span>
            </th>
            <th />
          </tr>
        </thead>
        <tbody>
          {items.map((c, i) => (
            <tr key={c.id}>
              <td>
                <button className="name-button" onClick={() => onOpen(c)}>
                  <CampaignName c={c} index={i} />
                </button>
              </td>
              <td>
                <span className="mode-label">
                  {c.mode === "instant" ? (
                    <Zap size={14} />
                  ) : (
                    <CalendarDays size={14} />
                  )}{" "}
                  {modeNames[c.mode]}
                </span>
              </td>
              <td>
                <Badge campaign={c} />
              </td>
              <td className="numeric tabular">{num(c.entries)}</td>
              <td className="date-cell">
                {date(c.starts_at)}
                <br />
                <span>{date(c.ends_at)}</span>
              </td>
              <td>
                <IconButton label={`查看 ${c.name}`} onClick={() => onOpen(c)}>
                  <MoreHorizontal size={20} />
                </IconButton>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function OverviewPage({
  revision,
  onCreate,
  onOpen,
  onNavigate,
}: {
  revision: number;
  onCreate: () => void;
  onOpen: (c: Campaign) => void;
  onNavigate: (nav: Nav) => void;
}) {
  const resource = useResource(
    (signal) =>
      Promise.all([
        api<Overview>("/overview", { signal }),
        api<Page<Campaign>>("/campaigns?limit=5", { signal }),
      ]),
    [revision],
  );
  if (resource.loading && !resource.data) return <Loading />;
  if (resource.error) return <ErrorBox message={resource.error} />;
  if (!resource.data) return null;
  const [stats, campaigns] = resource.data;
  const cards = [
    {
      label: "累计参与人次",
      value: stats.entries,
      icon: Users,
      sub: "每一份参与，都有记录",
      tone: "coral",
    },
    {
      label: "正在进行",
      value: stats.active,
      icon: Activity,
      sub: `共 ${num(stats.campaigns)} 场抽奖活动`,
      tone: "blue",
    },
    {
      label: "已送出幸运",
      value: stats.winners,
      icon: Gift,
      sub: "累计中奖份数",
      tone: "green",
    },
    {
      label: "待核销奖品",
      value: stats.unclaimed,
      icon: Trophy,
      sub: "及时核销，让幸运落地",
      tone: "amber",
    },
  ];
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">YOUR LUCKY WORKSPACE</div>
          <h1>
            工作台概览<span className="heading-dot">.</span>
          </h1>
          <p>让每一份幸运，有迹可循。</p>
        </div>
        <Button variant="primary" onClick={onCreate}>
          <Plus size={17} />
          创建抽奖活动
        </Button>
      </div>
      <div className="stats-grid">
        {cards.map((c) => (
          <div className="stat-card" key={c.label}>
            <div className="stat-top">
              <span>{c.label}</span>
              <span className={`stat-icon ${c.tone}`}>
                <c.icon size={18} />
              </span>
            </div>
            <strong className="stat-value tabular">{num(c.value)}</strong>
            <div className="stat-sub">{c.sub}</div>
          </div>
        ))}
      </div>
      <div className="overview-middle">
        <section className="panel trend-panel">
          <div className="section-heading">
            <div>
              <h2>参与趋势</h2>
              <p>每一份期待，都在这里汇聚</p>
            </div>
            <span className="soft-label">
              <CalendarDays size={14} />
              最近 7 天
            </span>
          </div>
          <div className="chart-legend">
            <span>
              <i className="coral-dot" />
              参与人次
            </span>
            <span>
              <i className="green-dot" />
              中奖人次
            </span>
          </div>
          <TrendChart days={stats.days} />
        </section>
        <section className="panel todo-panel">
          <div className="section-heading">
            <h2>运营待办</h2>
            <span className="soft-label">TODAY</span>
          </div>
          <button className="todo-item" onClick={() => onNavigate("records")}>
            <span className="todo-icon">
              <Gift size={19} />
            </span>
            <div>
              <strong>中奖奖品待核销</strong>
              <small>查看中奖记录，完成奖品交付</small>
            </div>
            <b>{num(stats.unclaimed)}</b>
            <ChevronRight size={15} />
          </button>
          <button className="todo-item" onClick={() => onNavigate("campaigns")}>
            <span className="todo-icon mint">
              <Activity size={19} />
            </span>
            <div>
              <strong>进行中的活动</strong>
              <small>关注参与情况与奖品库存</small>
            </div>
            <b>{num(stats.active)}</b>
            <ChevronRight size={15} />
          </button>
          <div className="tip-note">
            <Sparkles size={19} />
            <div>
              <strong>把规则说清楚，幸运更有温度</strong>
              <p>发布前检查活动时间、奖品库存和参与次数。发布后规则将锁定。</p>
            </div>
          </div>
        </section>
      </div>
      <section className="panel">
        <div className="section-heading table-heading">
          <div>
            <h2>
              最近的抽奖活动{" "}
              <span className="count-pill">{num(campaigns.total)}</span>
            </h2>
            <p>从一个好点子，到一场值得期待的活动</p>
          </div>
          <Button variant="text" onClick={() => onNavigate("campaigns")}>
            查看全部
            <ChevronRight size={15} />
          </Button>
        </div>
        {campaigns.items.length ? (
          <CampaignTable items={campaigns.items} onOpen={onOpen} />
        ) : (
          <Empty
            title="让第一份幸运从这里开始"
            description="创建活动、设置奖品，准备好与用户分享惊喜。"
            action={
              <Button onClick={onCreate}>
                <Plus size={16} />
                创建活动
              </Button>
            }
          />
        )}
      </section>
    </>
  );
}
function CampaignsPage({
  revision,
  onCreate,
  onOpen,
}: {
  revision: number;
  onCreate: () => void;
  onOpen: (c: Campaign) => void;
}) {
  const [state, setState] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(search);
      setPage(0);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);
  const resource = useResource(
    (signal) =>
      api<Page<Campaign>>(
        `/campaigns?limit=10&offset=${page * 10}&status=${state}&search=${encodeURIComponent(query)}`,
        { signal },
      ),
    [revision, page, state, query],
  );
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">CAMPAIGNS</div>
          <h1>
            抽奖活动<span className="heading-dot">.</span>
          </h1>
          <p>把好点子，变成一场值得期待的活动。</p>
        </div>
        <Button variant="primary" onClick={onCreate}>
          <Plus size={17} />
          创建抽奖活动
        </Button>
      </div>
      <section className="panel">
        <div className="filter-bar">
          <div className="tabs" role="tablist" aria-label="活动状态">
            {[
              ["", "全部活动"],
              ["upcoming", "未开始"],
              ["ongoing", "进行中"],
              ["awaiting_draw", "待开奖"],
              ["draft", "草稿"],
              ["paused", "已暂停"],
              ["ended", "已结束"],
            ].map(([id, label]) => (
              <button
                key={id}
                role="tab"
                aria-selected={state === id}
                className={state === id ? "selected" : ""}
                onClick={() => {
                  setState(id);
                  setPage(0);
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="search-box">
            <Search size={16} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索活动名称"
              aria-label="搜索活动名称"
            />
          </div>
        </div>
        {resource.error ? (
          <ErrorBox message={resource.error} />
        ) : resource.loading ? (
          <Loading />
        ) : resource.data?.items.length ? (
          <CampaignTable items={resource.data.items} onOpen={onOpen} />
        ) : (
          <Empty
            title="暂无匹配的活动"
            description="试试其他搜索条件，或创建一场新的抽奖活动。"
          />
        )}
        <Pagination
          page={page}
          total={resource.data?.total || 0}
          onChange={setPage}
        />
      </section>
    </>
  );
}
const localInput = (value: string) => {
  const d = new Date(value);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
};
let nextPrizeRowID = 0;

// These keys identify draft form rows only. Persisted prize IDs are generated
// by the backend, so this must also work on ordinary HTTP LAN origins.
function createPrizeRow(stock: number, weight: number): Prize {
  return {
    id: `draft-prize-${++nextPrizeRowID}`,
    name: "",
    stock,
    weight,
    delivery_method: "onsite",
    claim_fields: [],
  };
}

function PrizeCoverPreview({ url, name }: { url: string; name: string }) {
  const [failed, setFailed] = useState(false);
  let valid = false;
  try {
    const parsed = new URL(url);
    valid = ["http:", "https:"].includes(parsed.protocol) && !!parsed.hostname;
  } catch {
    /* Keep an empty cover slot while the URL is being entered. */
  }
  return (
    <div className="prize-cover-preview">
      {!valid ? (
        <Gift size={23} aria-hidden="true" />
      ) : failed ? (
        <span role="status">图片加载失败</span>
      ) : (
        <img
          src={url}
          alt={`${name}首图预览`}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      )}
    </div>
  );
}

function CampaignEditor({
  campaign,
  onClose,
  onSaved,
}: {
  campaign?: Campaign;
  onClose: () => void;
  onSaved: () => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [section, setSection] = useState<"settings" | "prizes" | "template">(
    "settings",
  );
  const [previousTemplate, setPreviousTemplate] = useState<string | null>(null);
  const [previewStatus, setPreviewStatus] = useState("编写 HTML 后自动预览");
  const [previewPending, setPreviewPending] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [name, setName] = useState(campaign?.name || "");
  const [description, setDescription] = useState(campaign?.description || "");
  const [mode, setMode] = useState(campaign?.mode || "instant");
  const [start, setStart] = useState(
    localInput(
      campaign?.starts_at || new Date(Date.now() + 5 * 60000).toISOString(),
    ),
  );
  const [end, setEnd] = useState(
    localInput(
      campaign?.ends_at || new Date(Date.now() + 7 * 86400000).toISOString(),
    ),
  );
  const [drawAt, setDrawAt] = useState(
    localInput(
      campaign?.draw_at || new Date(Date.now() + 7 * 86400000).toISOString(),
    ),
  );
  const [limit, setLimit] = useState(campaign?.per_user_limit || 1);
  const [miss, setMiss] = useState(campaign?.miss_weight ?? 70);
  const [prizes, setPrizes] = useState<Prize[]>(
    () => campaign?.prizes || [createPrizeRow(100, 30)],
  );
  const [templateHTML, setTemplateHTML] = useState(
    campaign?.template_html || "",
  );
  const [templateBusy, setTemplateBusy] = useState(false);
  const [previewHTML, setPreviewHTML] = useState("");
  const [previewRevision, setPreviewRevision] = useState(0);
  const [previewPhase, setPreviewPhase] = useState("active");
  const [previewResult, setPreviewResult] = useState("won");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const total = prizes.reduce((a, p) => a + p.weight, miss);
  const stock = prizes.reduce((a, p) => a + p.stock, 0);
  function changePrize(
    index: number,
    key: "name" | "image_url" | "weight" | "stock",
    value: string,
  ) {
    setPrizes((p) =>
      p.map((item, i) =>
        i === index
          ? {
              ...item,
              [key]:
                key === "name" || key === "image_url" ? value : Number(value),
            }
          : item,
      ),
    );
  }
  function fingerprint(source = templateHTML) {
    return JSON.stringify({
      name,
      description,
      mode,
      start,
      end,
      drawAt,
      limit,
      miss,
      prizes,
      source,
      previewPhase,
      previewResult,
    });
  }
  function input(source = templateHTML) {
    return {
      name,
      description,
      template_html: source,
      mode,
      starts_at: new Date(start).toISOString(),
      ends_at: new Date(end).toISOString(),
      draw_at: mode === "scheduled" ? new Date(drawAt).toISOString() : null,
      per_user_limit: mode === "scheduled" ? 1 : limit,
      miss_weight: mode === "instant" ? miss : 0,
      prizes: prizes.map(
        ({
          id,
          name,
          image_url,
          weight,
          stock,
          delivery_method,
          claim_fields,
          claim_instructions,
        }) => ({
          delivery_method: delivery_method || "onsite",
          claim_fields,
          claim_instructions,
          id,
          image_url: image_url?.trim() || "",
          name,
          weight: mode === "instant" ? weight : 0,
          stock,
        }),
      ),
    };
  }
  function previewInput() {
    // Incomplete draft fields use example values only in the isolated preview.
    // Saving continues to use input() and the real form validation.
    const number = (
      value: number,
      fallback: number,
      min: number,
      max: number,
    ) =>
      Number.isFinite(value)
        ? Math.min(max, Math.max(min, Math.trunc(value)))
        : fallback;
    const starts = Number.isFinite(Date.parse(start))
      ? Date.parse(start)
      : Date.now();
    const ends =
      Number.isFinite(Date.parse(end)) && Date.parse(end) > starts
        ? Date.parse(end)
        : starts + 86400000;
    const draw =
      Number.isFinite(Date.parse(drawAt)) && Date.parse(drawAt) >= ends
        ? Date.parse(drawAt)
        : ends;
    const preview = {
      name: name.trim() || "预览活动",
      description,
      template_html: templateHTML,
      mode,
      starts_at: new Date(starts).toISOString(),
      ends_at: new Date(ends).toISOString(),
      draw_at: mode === "scheduled" ? new Date(draw).toISOString() : null,
      per_user_limit: mode === "scheduled" ? 1 : number(limit, 1, 1, 100),
      miss_weight: mode === "instant" ? number(miss, 0, 0, 1e9) : 0,
      prizes: prizes.map((p, i) => {
        let image = "";
        try {
          const url = new URL(p.image_url || "");
          if (
            ["http:", "https:"].includes(url.protocol) &&
            !url.username &&
            !url.password &&
            !/\s/.test(p.image_url || "")
          )
            image = p.image_url || "";
        } catch {
          /* Partial image URLs must not block editing HTML. */
        }
        return {
          ...p,
          name: p.name.trim() || `示例奖品 ${i + 1}`,
          image_url: image,
          stock: number(p.stock, 1, 1, 1e9),
          weight: mode === "instant" ? number(p.weight, 1, 0, 1e9) : 0,
        };
      }),
    };
    if (
      mode === "instant" &&
      preview.miss_weight === 0 &&
      preview.prizes.every((p) => p.weight === 0)
    )
      preview.miss_weight = 1;
    if (
      mode === "scheduled" &&
      preview.prizes.reduce((sum, p) => sum + p.stock, 0) > 100000
    )
      preview.prizes.forEach((p) => {
        p.stock = 1;
      });
    return preview;
  }
  function validateForm() {
    const invalid = formRef.current?.querySelector<
      HTMLInputElement | HTMLTextAreaElement
    >(":invalid");
    if (invalid) {
      const target = invalid.closest<HTMLElement>("[data-editor-section]")
        ?.dataset.editorSection;
      if (target === "settings" || target === "prizes") setSection(target);
      requestAnimationFrame(() => {
        invalid.focus();
        invalid.reportValidity();
      });
      return false;
    }
    if (new Date(end) <= new Date(start)) {
      setSection("settings");
      setError("结束时间必须晚于开始时间");
      return false;
    }
    if (mode === "scheduled" && new Date(drawAt) < new Date(end)) {
      setSection("settings");
      setError("开奖时间不能早于报名结束时间");
      return false;
    }
    return true;
  }
  const previewKey = fingerprint();
  useEffect(() => {
    setPreviewError("");
    setPreviewPending(false);
    if (!templateHTML.trim()) {
      setPreviewHTML("");
      setPreviewStatus("编写 HTML 后自动预览");
      return;
    }
    const controller = new AbortController();
    setPreviewPending(true);
    setPreviewStatus("正在实时渲染…");
    void (async () => {
      try {
        const result = await api<{ html: string }>("/templates/preview", {
          method: "POST",
          signal: controller.signal,
          body: JSON.stringify({
            campaign: previewInput(),
            phase: previewPhase,
            result: previewResult,
          }),
        });
        if (controller.signal.aborted) return;
        setPreviewHTML(result.html);
        setPreviewRevision((v) => v + 1);
        setPreviewStatus("已自动更新");
      } catch (e) {
        if (controller.signal.aborted) return;
        setPreviewStatus("预览暂未更新");
        setPreviewError(errorText(e));
      } finally {
        if (!controller.signal.aborted) setPreviewPending(false);
      }
    })();
    return () => controller.abort();
  }, [previewKey]);
  async function fillDefault() {
    setTemplateBusy(true);
    setError("");
    try {
      const result = await api<{ html: string }>("/templates/default");
      setPreviousTemplate(templateHTML);
      setTemplateHTML(result.html);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setTemplateBusy(false);
    }
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (!validateForm()) return;
    setBusy(true);
    try {
      await api(campaign ? `/campaigns/${campaign.id}` : "/campaigns", {
        method: campaign ? "PUT" : "POST",
        body: JSON.stringify(input()),
      });
      onSaved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const sections = [
    { id: "settings", label: "活动设置", icon: Settings2 },
    { id: "prizes", label: "奖品配置", icon: Gift },
    { id: "template", label: "页面模板", icon: Code2 },
  ] as const;
  return (
    <section
      className="campaign-editor"
      aria-label={campaign ? "编辑活动" : "创建抽奖活动"}
    >
      <header className="editor-page-header">
        <div className="editor-page-context">
          <IconButton label="返回活动列表" onClick={onClose} disabled={busy}>
            <ChevronLeft size={20} />
          </IconButton>
          <div>
            <div className="editor-page-title">
              <h1>{campaign ? "编辑活动" : "创建抽奖活动"}</h1>
              <span>草稿</span>
            </div>
            <p>{name || "未命名活动"}</p>
          </div>
        </div>
        <div className="editor-page-actions">
          <span>
            <ShieldCheck size={14} />
            发布前可自由编辑
          </span>
          <Button
            form="campaign-editor-form"
            type="submit"
            variant="primary"
            disabled={busy || templateBusy}
          >
            {busy ? "正在保存…" : "保存为草稿"}
          </Button>
        </div>
      </header>
      <form
        id="campaign-editor-form"
        ref={formRef}
        className="campaign-editor-form"
        data-active-section={section}
        noValidate
        onSubmit={submit}
      >
        <div className="editor-task-tabs" role="tablist" aria-label="活动配置">
          {sections.map(({ id, label, icon: Icon }, i) => (
            <button
              type="button"
              id={`editor-tab-${id}`}
              role="tab"
              aria-controls={`editor-panel-${id}`}
              aria-selected={section === id}
              tabIndex={section === id ? 0 : -1}
              key={id}
              onClick={() => setSection(id)}
              onKeyDown={(e) => {
                let next = i;
                if (e.key === "ArrowRight") next = (i + 1) % sections.length;
                else if (e.key === "ArrowLeft")
                  next = (i + sections.length - 1) % sections.length;
                else if (e.key === "Home") next = 0;
                else if (e.key === "End") next = sections.length - 1;
                else return;
                e.preventDefault();
                setSection(sections[next].id);
                document
                  .getElementById(`editor-tab-${sections[next].id}`)
                  ?.focus();
              }}
            >
              <Icon size={17} />
              {label}
            </button>
          ))}
        </div>
        {error && (
          <div className="editor-error">
            <ErrorBox message={error} />
          </div>
        )}
        <div className="editor-panels">
          <section
            id="editor-panel-settings"
            className="editor-panel editor-settings-panel"
            role="tabpanel"
            aria-labelledby="editor-tab-settings"
            data-editor-section="settings"
            hidden={section !== "settings"}
          >
            <div className="form-section-label">
              <Ticket size={17} />
              基本信息
            </div>
            <label>
              活动名称
              <input
                required
                maxLength={60}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：冬日暖心好礼"
              />
            </label>
            <label>
              活动说明
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={1000}
                placeholder="向用户介绍活动内容和领奖方式"
                rows={2}
              />
            </label>
            <label>开奖方式</label>
            <div className="mode-choices">
              {(["instant", "scheduled"] as const).map((m) => (
                <button
                  type="button"
                  key={m}
                  className={mode === m ? "choice selected" : "choice"}
                  onClick={() => setMode(m)}
                  aria-pressed={mode === m}
                >
                  {m === "instant" ? (
                    <Zap size={20} />
                  ) : (
                    <CalendarDays size={20} />
                  )}
                  <div>
                    <strong>{modeNames[m]}</strong>
                    <small>
                      {m === "instant"
                        ? "参与后立即获得抽奖结果"
                        : "先报名，到指定时间统一抽取"}
                    </small>
                  </div>
                  {mode === m && <Check size={16} />}
                </button>
              ))}
            </div>
            <div className="form-grid">
              <label>
                {mode === "scheduled" ? "报名开始时间" : "活动开始时间"}
                <input
                  type="datetime-local"
                  required
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                />
              </label>
              <label>
                {mode === "scheduled" ? "报名结束时间" : "活动结束时间"}
                <input
                  type="datetime-local"
                  required
                  value={end}
                  onChange={(e) => setEnd(e.target.value)}
                />
              </label>
            </div>
            <p className="field-hint">
              时间按当前设备时区输入（
              {Intl.DateTimeFormat().resolvedOptions().timeZone}
              ），列表统一显示北京时间。
            </p>
            {mode === "scheduled" ? (
              <label>
                统一开奖时间
                <input
                  type="datetime-local"
                  required
                  value={drawAt}
                  onChange={(e) => setDrawAt(e.target.value)}
                />
              </label>
            ) : (
              <label>
                每人可抽次数
                <input
                  type="number"
                  min={1}
                  max={100}
                  step={1}
                  required
                  value={limit}
                  onChange={(e) => setLimit(Number(e.target.value))}
                />
              </label>
            )}
          </section>
          <section
            id="editor-panel-prizes"
            className="editor-panel editor-settings-panel"
            role="tabpanel"
            aria-labelledby="editor-tab-prizes"
            data-editor-section="prizes"
            hidden={section !== "prizes"}
          >
            <div className="form-section-label prize-section">
              <Gift size={17} />
              奖品设置
              <span>
                {num(stock)} {mode === "scheduled" ? "个中奖名额" : "份奖品"}
              </span>
            </div>
            <div className="prize-editor">
              <div className={`prize-row header ${mode}`}>
                <span>奖品名称</span>
                <span>{mode === "scheduled" ? "中奖名额" : "库存"}</span>
                {mode === "instant" && <span>权重</span>}
                <span />
              </div>
              {prizes.map((p, i) => (
                <div className="prize-item" key={p.id}>
                  <PrizeCoverPreview
                    key={p.image_url?.trim() || ""}
                    url={p.image_url?.trim() || ""}
                    name={p.name || `奖品 ${i + 1}`}
                  />
                  <div className={`prize-row ${mode}`}>
                    <div className="prize-info-fields">
                      <input
                        aria-label={`奖品 ${i + 1} 名称`}
                        required
                        maxLength={60}
                        placeholder={`奖品 ${i + 1}`}
                        value={p.name}
                        onChange={(e) => changePrize(i, "name", e.target.value)}
                      />
                      <input
                        aria-label={`奖品 ${i + 1} 首图 URL`}
                        type="url"
                        pattern="https?://.+"
                        maxLength={2048}
                        placeholder="首图 URL（选填，HTTP / HTTPS）"
                        value={p.image_url || ""}
                        onChange={(e) =>
                          changePrize(i, "image_url", e.target.value)
                        }
                      />
                    </div>
                    <label className="prize-number-field">
                      <span>{mode === "scheduled" ? "中奖名额" : "库存"}</span>
                      <input
                        aria-label={`奖品 ${i + 1} 库存`}
                        required
                        type="number"
                        min={1}
                        max={mode === "scheduled" ? 100000 : 1000000000}
                        step={1}
                        value={p.stock}
                        onChange={(e) =>
                          changePrize(i, "stock", e.target.value)
                        }
                      />
                    </label>
                    {mode === "instant" && (
                      <label className="prize-number-field">
                        <span>权重</span>
                        <input
                          aria-label={`奖品 ${i + 1} 权重`}
                          required
                          type="number"
                          min={0}
                          max={1000000000}
                          step={1}
                          value={p.weight}
                          onChange={(e) =>
                            changePrize(i, "weight", e.target.value)
                          }
                        />
                      </label>
                    )}
                    <IconButton
                      type="button"
                      label={`删除奖品 ${i + 1}`}
                      disabled={prizes.length === 1}
                      onClick={() =>
                        setPrizes(prizes.filter((_, j) => j !== i))
                      }
                    >
                      <Trash2 size={16} />
                    </IconButton>
                  </div>
                  <PrizeClaimEditor
                    prize={p}
                    onChange={(next) =>
                      setPrizes((items) =>
                        items.map((item, index) => (index === i ? next : item)),
                      )
                    }
                  />
                </div>
              ))}
              <Button
                type="button"
                variant="text"
                disabled={prizes.length >= 50}
                onClick={() => setPrizes([...prizes, createPrizeRow(10, 1)])}
              >
                <Plus size={16} />
                添加奖品
              </Button>
            </div>
            {mode === "instant" ? (
              <>
                <label className="miss-field">
                  未中奖权重
                  <input
                    required
                    type="number"
                    min={0}
                    max={1000000000}
                    step={1}
                    value={miss}
                    onChange={(e) => setMiss(Number(e.target.value))}
                  />
                </label>
                <div className="probability">
                  <span>概率预览</span>
                  <div className="probability-bar">
                    {prizes.map((p, i) => (
                      <span
                        key={p.id}
                        style={{
                          width: `${total ? (p.weight / total) * 100 : 0}%`,
                          background: [
                            "#f07b61",
                            "#51a994",
                            "#8e9cdd",
                            "#dab66c",
                          ][i % 4],
                        }}
                      />
                    ))}
                  </div>
                  <div className="probability-legend">
                    {prizes.map((p, i) => (
                      <span key={p.id}>
                        <i
                          style={{
                            background: [
                              "#f07b61",
                              "#51a994",
                              "#8e9cdd",
                              "#dab66c",
                            ][i % 4],
                          }}
                        />
                        {p.name || `奖品 ${i + 1}`}{" "}
                        {total ? ((p.weight / total) * 100).toFixed(2) : "0.00"}
                        %
                      </span>
                    ))}
                    <span>
                      <i />
                      未中奖{" "}
                      {total ? ((miss / total) * 100).toFixed(2) : "0.00"}%
                    </span>
                  </div>
                </div>
                <p className="field-hint">
                  奖品售罄后，抽中该奖项计为未中奖，其他奖项概率保持不变。
                </p>
              </>
            ) : (
              <p className="info-note">
                <CircleHelp size={17} />
                每人报名一次；按奖品名额等概率抽取，每人最多中一个奖项。暂停活动不取消已报名用户的开奖。
              </p>
            )}
          </section>
          <section
            id="editor-panel-template"
            className="editor-panel editor-template-panel"
            role="tabpanel"
            aria-labelledby="editor-tab-template"
            data-editor-section="template"
            hidden={section !== "template"}
          >
            <TemplateWorkspace
              getCampaign={input}
              getPreviewCampaign={previewInput}
              onDesignApply={(source) => {
                setPreviousTemplate(templateHTML);
                setTemplateHTML(source);
                setError("");
              }}
              source={templateHTML}
              onSource={setTemplateHTML}
              onBlank={() => {
                setPreviousTemplate(templateHTML);
                setTemplateHTML(blankTemplate);
                setError("");
              }}
              onDefault={() => void fillDefault()}
              onUndo={() => {
                if (previousTemplate !== null) {
                  setTemplateHTML(previousTemplate);
                  setPreviousTemplate(null);
                }
              }}
              canUndo={previousTemplate !== null}
              loading={templateBusy}
              disabled={busy}
              html={previewHTML}
              revision={previewRevision}
              previewStatus={previewStatus}
              previewPending={previewPending}
              previewError={previewError}
              phase={previewPhase}
              onPhase={setPreviewPhase}
              result={previewResult}
              onResult={setPreviewResult}
              scheduled={mode === "scheduled"}
            />
          </section>
        </div>
        <div className="editor-footer">
          <span>
            <ShieldCheck size={15} />
            保存草稿后可编辑，发布后规则与页面将锁定。
          </span>
          <div>
            {section !== "settings" && (
              <Button
                type="button"
                onClick={() =>
                  setSection(section === "template" ? "prizes" : "settings")
                }
              >
                上一步
              </Button>
            )}
            <Button type="button" onClick={onClose} disabled={busy}>
              取消
            </Button>
            {section !== "template" && (
              <Button
                type="button"
                onClick={() =>
                  setSection(section === "settings" ? "prizes" : "template")
                }
              >
                下一步
              </Button>
            )}
          </div>
        </div>
      </form>
    </section>
  );
}
function CampaignDetail({
  campaign,
  onClose,
  onEdit,
  onChanged,
  onRecords,
  notify,
}: {
  campaign: Campaign;
  onClose: () => void;
  onEdit: () => void;
  onChanged: () => void;
  onRecords: () => void;
  notify: (s: string) => void;
}) {
  const c = campaign;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [action, setAction] = useState("");
  const total = c.prizes.reduce((a, p) => a + p.weight, c.miss_weight);
  const labels: Record<string, string> = {
    publish: "发布活动",
    pause: "暂停活动",
    resume: "恢复活动",
    close: "结束活动",
  };
  async function transition() {
    setBusy(true);
    setError("");
    try {
      await api(`/campaigns/${c.id}/${action}`, { method: "POST" });
      notify(`${labels[action]}成功`);
      onChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      setAction("");
    }
  }
  return (
    <Modal
      title={c.name}
      subtitle={c.description || "活动详情与奖品库存"}
      onClose={() => {
        if (!busy) onClose();
      }}
      wide
    >
      <div className="modal-body">
        <div className="detail-tags">
          <Badge campaign={c} />
          <span className="soft-label">{modeNames[c.mode]}</span>
          <span className="soft-label">每人 {c.per_user_limit} 次</span>
        </div>
        <div className="detail-metrics">
          <div>
            <span>参与人次</span>
            <strong>{num(c.entries)}</strong>
          </div>
          <div>
            <span>中奖份数</span>
            <strong>{num(c.winners)}</strong>
          </div>
          <div>
            <span>剩余库存</span>
            <strong>{num(c.remaining)}</strong>
          </div>
        </div>
        <div className="detail-dates">
          <div>
            <span>活动时间（北京时间）</span>
            <strong>
              {date(c.starts_at)} — {date(c.ends_at)}
            </strong>
          </div>
          {c.mode === "scheduled" && (
            <div>
              <span>统一开奖</span>
              <strong>{date(c.draw_at)}</strong>
            </div>
          )}
        </div>
        <div className="form-section-label">
          <Gift size={17} />
          奖品与库存
        </div>
        <table className="prize-detail">
          <thead>
            <tr>
              <th>奖品</th>
              <th>{c.mode === "instant" ? "中奖概率" : "中奖名额"}</th>
              <th>剩余 / 总量</th>
            </tr>
          </thead>
          <tbody>
            {c.prizes.map((p) => (
              <tr key={p.id}>
                <td>
                  <div className="prize-name-cell">
                    {p.image_url && (
                      <img
                        className="prize-thumbnail"
                        src={p.image_url}
                        alt=""
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          e.currentTarget.style.display = "none";
                        }}
                      />
                    )}
                    <strong>{p.name}</strong>
                  </div>
                  <PrizeInstructions
                    campaignId={c.id}
                    prize={p}
                    onChanged={onChanged}
                  />
                </td>
                <td>
                  {c.mode === "instant"
                    ? `${total ? ((p.weight / total) * 100).toFixed(2) : 0}%`
                    : num(p.stock)}
                </td>
                <td>
                  <div className="stock-cell">
                    <span>
                      {num(c.inventory[p.id] ?? p.stock)} / {num(p.stock)}
                    </span>
                    <progress
                      value={c.inventory[p.id] ?? p.stock}
                      max={p.stock}
                    />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="activity-id">
          <span>活动 ID</span>
          <code>{c.id}</code>
          <IconButton
            label="复制活动 ID"
            onClick={() => {
              navigator.clipboard
                .writeText(c.id)
                .then(() => notify("已复制活动 ID"))
                .catch(() => notify("复制失败，请手动选择活动 ID"));
            }}
          >
            <Copy size={15} />
          </IconButton>
        </div>
        {action && (
          <div className="confirm-box">
            <strong>确认{labels[action]}？</strong>
            <p>
              {action === "publish"
                ? "发布时生成 H5 页面，奖品、概率、活动时间和模板将锁定，不能再编辑。"
                : action === "pause"
                  ? "暂停后不再接收参与请求；定时活动的已报名用户仍按原计划开奖。"
                  : action === "close"
                    ? "结束后不再接收新的抽奖请求，已有结果不受影响。"
                    : "恢复后，在活动时间范围内可继续参与。"}
            </p>
            <div>
              <Button disabled={busy} onClick={() => setAction("")}>
                返回
              </Button>
              <Button variant="primary" disabled={busy} onClick={transition}>
                {busy ? "正在处理…" : "确认"}
              </Button>
            </div>
          </div>
        )}
        {error && <ErrorBox message={error} />}
      </div>
      <div className="modal-footer">
        <Button onClick={onRecords}>
          <ClipboardList size={16} />
          查看记录
        </Button>
        {c.state !== "draft" && (
          <Button
            onClick={() => {
              window.open(
                `/h5/campaigns/${c.id}`,
                "_blank",
                "noopener,noreferrer",
              );
            }}
          >
            <ExternalLink size={16} />
            H5参与页
          </Button>
        )}
        {c.state !== "draft" && (
          <Button
            onClick={() =>
              window.open(
                `/h5/campaigns/${c.id}?download=1`,
                "_blank",
                "noopener,noreferrer",
              )
            }
          >
            <Download size={16} />
            下载 HTML
          </Button>
        )}
        <span className="spacer" />
        {c.state === "draft" && (
          <Button onClick={onEdit} disabled={busy}>
            编辑草稿
          </Button>
        )}
        {c.state === "draft" && (
          <Button
            variant="primary"
            onClick={() => setAction("publish")}
            disabled={busy}
          >
            <Play size={15} />
            发布活动
          </Button>
        )}
        {c.state === "active" &&
          ["upcoming", "ongoing"].includes(campaignPhase(c)) && (
            <Button onClick={() => setAction("pause")} disabled={busy}>
              <Pause size={15} />
              暂停活动
            </Button>
          )}
        {c.state === "paused" && campaignPhase(c) === "paused" && (
          <Button
            variant="primary"
            onClick={() => setAction("resume")}
            disabled={busy}
          >
            <Play size={15} />
            恢复活动
          </Button>
        )}
        {c.mode === "instant" &&
          (c.state === "active" || c.state === "paused") &&
          campaignPhase(c) !== "ended" && (
            <Button
              variant="danger"
              onClick={() => setAction("close")}
              disabled={busy}
            >
              结束活动
            </Button>
          )}
      </div>
    </Modal>
  );
}
function downloadCSV(rows: DrawRecord[]) {
  const safe = (value: string) => {
    let s = value;
    if (/^[=+\-@\t\r\n]/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  const csv = [
    [
      "记录ID",
      "活动",
      "用户ID",
      "结果",
      "奖品",
      "参与时间(UTC+8)",
      "完成时间(UTC+8)",
      "领奖状态",
    ],
    ...rows.map((r) => [
      r.id,
      r.campaign_name,
      r.user_id,
      r.status === "won" ? "中奖" : r.status === "lost" ? "未中奖" : "待开奖",
      r.prize_name || "",
      date(r.created_at),
      r.claimed_at ? date(r.claimed_at) : "",
      fulfillmentLabel(r),
    ]),
  ]
    .map((row) => row.map(safe).join(","))
    .join("\r\n");
  const url = URL.createObjectURL(
    new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "抽奖记录-本页.csv";
  a.click();
  URL.revokeObjectURL(url);
}
function RecordsPage({
  revision,
  campaignId,
  setCampaignId,
  onChanged,
  notify,
}: {
  revision: number;
  campaignId: string;
  setCampaignId: (id: string) => void;
  onChanged: () => void;
  notify: (s: string) => void;
}) {
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [claim, setClaim] = useState<DrawRecord | null>(null);
  const [fulfillmentStatus, setFulfillmentStatus] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(search);
      setPage(0);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);
  const resource = useResource(
    (signal) =>
      api<Page<DrawRecord>>(
        `/records?limit=10&offset=${page * 10}&status=${status}&campaign_id=${campaignId}&search=${encodeURIComponent(query)}&fulfillment_status=${fulfillmentStatus}`,
        { signal },
      ),
    [revision, page, status, campaignId, query, fulfillmentStatus],
  );
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">DRAW RECORDS</div>
          <h1>
            开奖记录<span className="heading-dot">.</span>
          </h1>
          <p>记录每一次参与，也认真交付每一份幸运。</p>
        </div>
        <Button
          disabled={!resource.data?.items.length}
          onClick={() => downloadCSV(resource.data?.items || [])}
        >
          <Download size={16} />
          导出本页
        </Button>
      </div>
      <section className="panel records-panel">
        <div className="filter-bar">
          <div className="tabs" role="tablist" aria-label="开奖结果">
            {[
              ["", "全部记录"],
              ["won", "已中奖"],
              ["pending", "待开奖"],
              ["lost", "未中奖"],
            ].map(([id, label]) => (
              <button
                role="tab"
                aria-selected={status === id}
                key={id}
                className={status === id ? "selected" : ""}
                onClick={() => {
                  setStatus(id);
                  setPage(0);
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <FulfillmentFilter
            value={fulfillmentStatus}
            onChange={(value) => {
              setFulfillmentStatus(value);
              setPage(0);
            }}
          />
          <div className="search-box">
            <Search size={16} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索用户 ID 或完整获奖记录编号"
              aria-label="搜索用户 ID 或获奖记录编号"
            />
          </div>
        </div>
        {campaignId && (
          <div className="active-filter">
            当前活动：<code>{campaignId}</code>
            <button
              onClick={() => {
                setCampaignId("");
                setPage(0);
              }}
              aria-label="清除活动筛选"
            >
              <X size={14} />
            </button>
          </div>
        )}
        {resource.error ? (
          <ErrorBox message={resource.error} />
        ) : resource.loading ? (
          <Loading />
        ) : resource.data?.items.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>用户 / 记录</th>
                  <th>抽奖活动</th>
                  <th>开奖结果</th>
                  <th>奖品</th>
                  <th>
                    参与时间 <span className="muted">UTC+8</span>
                  </th>
                  <th>领奖状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {resource.data.items.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <div className="record-user">
                        <span className="user-avatar">
                          {r.user_id.slice(0, 1).toUpperCase()}
                        </span>
                        <div>
                          <strong>{r.user_id}</strong>
                          <small title={r.id}>{r.id.slice(0, 8)}</small>
                        </div>
                      </div>
                    </td>
                    <td className="record-campaign">{r.campaign_name}</td>
                    <td>
                      <Status record={r} />
                    </td>
                    <td>{r.prize_name || "—"}</td>
                    <td className="date-cell">{date(r.created_at)}</td>
                    <td>
                      <FulfillmentBadge record={r} />
                    </td>
                    <td>
                      {r.status === "won" ? (
                        <button
                          type="button"
                          className="record-detail-action"
                          onClick={() => {
                            setClaim(r);
                          }}
                        >
                          查看与处理{" "}
                          <ChevronRight size={13} aria-hidden="true" />
                        </button>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            title="还没有开奖记录"
            description="用户参与活动后，参与情况和开奖结果会出现在这里。"
          />
        )}
        <Pagination
          page={page}
          total={resource.data?.total || 0}
          onChange={setPage}
        />
      </section>
      {claim && (
        <Modal
          className="fulfillment-modal"
          title="领奖与交付"
          subtitle="查看领奖资料并记录奖品交付情况。"
          onClose={() => {
            if (!busy) setClaim(null);
          }}
        >
          <div className="modal-body">
            <FulfillmentPanel
              key={claim.id}
              record={claim}
              onBusy={setBusy}
              onChanged={() => {
                setClaim(null);
                onChanged();
                notify("领奖记录已更新");
              }}
            />
          </div>
        </Modal>
      )}
    </>
  );
}
const actionNames: Record<string, string> = {
  "design_provider.update": "更新 AI 供应商配置",
  "campaign.create": "创建活动",
  "campaign.update": "编辑草稿",
  "campaign.publish": "发布活动",
  "campaign.pause": "暂停活动",
  "campaign.resume": "恢复活动",
  "campaign.close": "结束活动",
  "campaign.settle": "定时开奖",
  "campaign.expire": "到期自动结束",
  "record.claim": "核销奖品",
  "record.submit": "提交领奖资料",
  "record.return": "退回补充资料",
  "record.complete": "完成交付",
  "record.correct": "更正交付信息",
  "prize.instructions": "修改领奖说明",
};
function AuditsPage({ revision }: { revision: number }) {
  const [page, setPage] = useState(0);
  const r = useResource(
    (signal) =>
      api<Page<Audit>>(`/audits?limit=10&offset=${page * 10}`, { signal }),
    [page, revision],
  );
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">AUDIT LOG</div>
          <h1>
            操作日志<span className="heading-dot">.</span>
          </h1>
          <p>关键操作留痕，方便核对与追溯。</p>
        </div>
        <span className="soft-label">
          <ShieldCheck size={15} />
          仅供查询
        </span>
      </div>
      <section className="panel">
        {r.error ? (
          <ErrorBox message={r.error} />
        ) : r.loading ? (
          <Loading />
        ) : r.data?.items.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>操作类型</th>
                  <th>操作者</th>
                  <th>操作对象</th>
                  <th>时间（北京时间）</th>
                </tr>
              </thead>
              <tbody>
                {r.data.items.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <span className="audit-action">
                        <ShieldCheck size={16} />
                        {actionNames[a.action] || a.action}
                      </span>
                    </td>
                    <td>{a.actor}</td>
                    <td>
                      <code className="muted">{a.target}</code>
                    </td>
                    <td className="date-cell">{date(a.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            title="暂无操作日志"
            description="创建、发布、暂停活动以及核销奖品等操作会被记录。"
          />
        )}
        <Pagination page={page} total={r.data?.total || 0} onChange={setPage} />
      </section>
    </>
  );
}
function SettingsPage() {
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">SETTINGS</div>
          <h1>
            设置<span className="heading-dot">.</span>
          </h1>
          <p>管理 AI 供应商与模型，查看登录认证和抽奖接口。</p>
        </div>
      </div>
      <section className="panel ai-provider-panel">
        <h2>AI 供应商与模型</h2>
        <p>配置 Chat Design 使用的供应商、接口地址和模型，保存后立即生效。</p>
        <DesignProviderSettings />
      </section>
      <div className="settings-grid">
        <section className="panel settings-card">
          <ShieldCheck size={24} />
          <h2>用户身份</h2>
          <p>
            用户通过微信登录后，接口使用 HttpOnly 会话 Cookie
            识别当前用户。本地测试可开启开发体验登录。
          </p>
          <pre>Idempotency-Key: unique-request-id</pre>
          <p>管理接口使用独立的 Bearer 密钥，操作人统一记录为 admin。</p>
        </section>
        <section className="panel settings-card">
          <Zap size={24} />
          <h2>即时开奖</h2>
          <p>
            调用一次产生一个结果。超时或服务繁忙时，使用原来的幂等键重试；新的抽奖请求使用新的幂等键。
          </p>
          <pre>POST /api/v1/campaigns/&#123;id&#125;/draw</pre>
          <p>库存耗尽不重分配概率；并发争用返回可重试错误，不消耗参与次数。</p>
        </section>
        <section className="panel settings-card">
          <CalendarDays size={24} />
          <h2>定时开奖</h2>
          <p>
            每人报名一次，截止后由后台任务等概率抽取。每位用户最多获得一个奖项，结果保存后可随时查询。
          </p>
          <pre>
            POST /api/v1/campaigns/&#123;id&#125;/entries
            <br />
            GET /api/v1/me/records
          </pre>
          <p>
            定时活动暂停只影响新增报名；已报名用户仍按原计划开奖。服务恢复后会继续处理到期任务。
          </p>
        </section>
        <section className="panel settings-card">
          <BarChart3 size={24} />
          <h2>统计口径</h2>
          <p>
            参与人次包含即时抽奖和定时报名。中奖份数以已产生的中奖记录为准，待核销奖品为尚未核销的中奖记录。
          </p>
          <p>
            趋势按北京时间统计最近七天，中奖数据归入参与日期。每次切换页面或点击刷新，都会重新获取数据。
          </p>
          <div className="info-note">
            <CircleHelp size={17} />
            发布后活动配置不可修改；需要调整规则时，请新建活动。
          </div>
        </section>
      </div>
    </>
  );
}
function App() {
  const [authenticated, setAuthenticated] = useState(hasToken);
  const initial = location.hash.slice(1);
  const [nav, setNav] = useState<Nav>(
    ["overview", "campaigns", "records", "audits", "settings"].includes(initial)
      ? (initial as Nav)
      : "overview",
  );
  const [revision, setRevision] = useState(0);
  const [editor, setEditor] = useState<Campaign | "new" | null>(null);
  const [detail, setDetail] = useState<Campaign | null>(null);
  const [campaignId, setCampaignId] = useState("");
  const [toast, setToast] = useState("");
  const [sidebar, setSidebar] = useState(false);
  const [sidebarPreference, setSidebarPreference] = useState<boolean | null>(
    () => {
      try {
        const saved = localStorage.getItem(
          "shiguang-chatdraw-sidebar-collapsed",
        );
        return saved === "true" ? true : saved === "false" ? false : null;
      } catch {
        return null;
      }
    },
  );
  const sidebarCollapsed = sidebarPreference ?? !!editor;
  function toggleSidebar() {
    const next = !sidebarCollapsed;
    setSidebarPreference(next);
    try {
      localStorage.setItem("shiguang-chatdraw-sidebar-collapsed", String(next));
    } catch {
      /* Still support toggling when browser storage is unavailable. */
    }
  }

  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  function returnToLogin() {
    setToken("");
    setAuthenticated(false);
    setNav("overview");
    setDetail(null);
    setEditor(null);
    setCampaignId("");
    setSidebar(false);
    setToast("");
    clearTimeout(toastTimer.current);
    window.history.replaceState(null, "", "/");
  }
  useEffect(() => {
    window.addEventListener(ADMIN_AUTH_EXPIRED, returnToLogin);
    if (!hasToken()) returnToLogin();
    // Validate saved credentials even on pages that do not load admin data.
    else void api("/overview").catch(() => {});
    return () => window.removeEventListener(ADMIN_AUTH_EXPIRED, returnToLogin);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);
  useEffect(() => {
    function sync() {
      const value = location.hash.slice(1);
      if (
        ["overview", "campaigns", "records", "audits", "settings"].includes(
          value,
        )
      )
        setNav(value as Nav);
    }
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  function notify(s: string) {
    setToast(s);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 3500);
  }
  function navigate(n: Nav) {
    setEditor(null);
    setNav(n);
    location.hash = n;
    setSidebar(false);
  }
  function startEditing(campaign: Campaign | "new") {
    setNav("campaigns");
    setSidebar(false);
    setEditor(campaign);
  }
  function refresh() {
    setRevision((x) => x + 1);
  }
  async function open(c: Campaign) {
    try {
      setDetail(await api<Campaign>(`/campaigns/${c.id}`));
    } catch (e) {
      notify(errorText(e));
    }
  }
  if (!authenticated) return <Login onLogin={() => setAuthenticated(true)} />;
  return (
    <div
      className={`app-shell ${editor ? "workspace-mode" : ""} ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}
    >
      {sidebar && (
        <button
          className="sidebar-backdrop"
          aria-label="关闭导航"
          onClick={() => setSidebar(false)}
        />
      )}
      <aside
        id="primary-sidebar"
        className={`sidebar ${sidebar ? "open" : ""}`}
      >
        <Brand />
        <IconButton
          className="sidebar-toggle"
          label={sidebarCollapsed ? "展开侧边栏" : "收起侧边栏"}
          aria-expanded={!sidebarCollapsed}
          aria-controls="primary-sidebar"
          onClick={toggleSidebar}
        >
          {sidebarCollapsed ? (
            <ChevronRight size={15} />
          ) : (
            <ChevronLeft size={15} />
          )}
        </IconButton>
        <span className="nav-caption">工作空间</span>
        <nav>
          {navigation.map((item) => (
            <button
              className={nav === item.id ? "nav-item selected" : "nav-item"}
              key={item.id}
              aria-label={
                item.id === "campaigns" ? `${item.label} 管理` : item.label
              }
              title={item.label}
              onClick={() => navigate(item.id)}
            >
              <item.icon size={19} />
              <span className="nav-label">{item.label}</span>
              {item.id === "campaigns" && <span className="nav-tag">管理</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-help">
            <span>
              <Sparkles size={18} />
              让幸运，有序发生
            </span>
            <p>
              一个活动，一份期待。
              <br />
              用心对待每一次参与。
            </p>
            <button onClick={() => navigate("settings")}>
              查看设置
              <ExternalLink size={13} />
            </button>
          </div>
          <button
            className={`nav-item ${nav === "settings" ? "selected" : ""}`}
            aria-label="设置"
            title="设置"
            onClick={() => navigate("settings")}
          >
            <Settings2 size={19} />
            <span className="nav-label">设置</span>
          </button>
          <div className="operator">
            <span className="operator-avatar">A</span>
            <div>
              <strong>运营管理员</strong>
              <small>当前管理会话</small>
            </div>
            <IconButton label="退出管理台" onClick={returnToLogin}>
              <LogOut size={17} />
            </IconButton>
          </div>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumb">
            <IconButton
              label="打开导航"
              className="mobile-menu"
              onClick={() => setSidebar(true)}
            >
              <Menu size={20} />
            </IconButton>
            <span>工作空间</span>
            <ChevronRight size={13} />
            <strong>
              {
                [...navigation, { id: "settings", label: "设置" }].find(
                  (n) => n.id === nav,
                )?.label
              }
            </strong>
          </div>
          <div className="topbar-right">
            <span className="timezone">
              <CalendarDays size={14} />
              {new Intl.DateTimeFormat("zh-CN", {
                dateStyle: "medium",
                timeZone: "Asia/Hong_Kong",
              }).format(new Date())}
            </span>
            <span className="topbar-separator" />
            <IconButton
              label="刷新数据"
              onClick={() => {
                refresh();
                notify("已请求最新数据");
              }}
            >
              <RefreshCw size={17} />
            </IconButton>
            <IconButton label="查看设置" onClick={() => navigate("settings")}>
              <CircleHelp size={18} />
            </IconButton>
            <span className="top-avatar">A</span>
          </div>
        </header>
        <main className={editor ? "content editor-content" : "content"}>
          {editor ? (
            <CampaignEditor
              campaign={editor === "new" ? undefined : editor}
              onClose={() => {
                setEditor(null);
                navigate("campaigns");
              }}
              onSaved={() => {
                setEditor(null);
                setDetail(null);
                refresh();
                notify("活动已保存为草稿");
                navigate("campaigns");
              }}
            />
          ) : (
            <>
              {nav === "overview" && (
                <OverviewPage
                  revision={revision}
                  onCreate={() => startEditing("new")}
                  onOpen={open}
                  onNavigate={navigate}
                />
              )}{" "}
              {nav === "campaigns" && (
                <CampaignsPage
                  revision={revision}
                  onCreate={() => startEditing("new")}
                  onOpen={open}
                />
              )}{" "}
              {nav === "records" && (
                <RecordsPage
                  revision={revision}
                  campaignId={campaignId}
                  setCampaignId={setCampaignId}
                  onChanged={refresh}
                  notify={notify}
                />
              )}{" "}
              {nav === "audits" && <AuditsPage revision={revision} />}{" "}
              {nav === "settings" && <SettingsPage />}
              <footer className="page-footer">
                <span>拾光 ChatDraw</span>
                <span>
                  认真对待每一份幸运。<span className="footer-divider">/</span>
                  时间均以北京时间展示
                </span>
              </footer>
            </>
          )}
        </main>
      </div>
      {detail && (
        <CampaignDetail
          campaign={detail}
          onClose={() => setDetail(null)}
          onEdit={() => {
            startEditing(detail);
            setDetail(null);
          }}
          onChanged={() => {
            setDetail(null);
            refresh();
          }}
          onRecords={() => {
            setCampaignId(detail.id);
            setDetail(null);
            navigate("records");
          }}
          notify={notify}
        />
      )}{" "}
      {toast && (
        <div className="toast" role="status">
          <span>
            <Check size={15} />
          </span>
          {toast}
          <IconButton label="关闭提示" onClick={() => setToast("")}>
            <X size={14} />
          </IconButton>
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
