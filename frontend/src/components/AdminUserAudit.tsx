import React, { useEffect, useRef, useState } from 'react';
import { apiAdmin } from '../api';
import { AdminUserItem, AdminTaskItem, AdminPage, AdminConversation, AdminLogin, ChatMessage, AdminIPBan, AdminAccessEvent } from '../types';

const button = 'shrink-0 whitespace-nowrap rounded-lg border border-white/15 bg-slate-800 px-3 py-2 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed';
const auditTabButton = button + ' aria-pressed:border-purple-400 aria-pressed:bg-purple-500/20 aria-pressed:text-purple-200';
const input = 'rounded-lg border border-white/15 bg-slate-950 px-3 py-2 text-sm text-slate-100 min-w-0';
const dialogStyle = 'fixed inset-0 m-auto h-fit w-[96vw] max-w-6xl max-h-[90dvh] rounded-2xl border border-white/15 bg-slate-900 p-0 text-slate-100 shadow-2xl backdrop:bg-black/80';

export function formatAuditTime(value?: string | null): string {
  if (!value) return '尚无记录';
  const normalized = value.trim().replace(' ', 'T');
  const utc = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized) ? normalized : normalized + 'Z';
  const date = new Date(utc);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
}

function Pager({ data, onChange, disabled }: {
  data: { page: number; page_size: number; total: number } | null;
  onChange: (page: number) => void; disabled?: boolean;
}) {
  if (!data) return null;
  const pages = Math.max(1, Math.ceil(data.total / data.page_size));
  return <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
    <span>{data.total} 条 · 第 {data.page}/{pages} 页</span>
    <div className="flex gap-2">
      <button className={button} disabled={disabled || data.page <= 1} onClick={() => onChange(data.page - 1)}>上一页</button>
      <button className={button} disabled={disabled || data.page >= pages} onClick={() => onChange(data.page + 1)}>下一页</button>
    </div>
  </div>;
}

function banReason(subject: string): string | null {
  const value = window.prompt('请输入封禁 ' + subject + ' 的原因（最多 500 字）');
  if (value === null) return null;
  if (!value.trim() || value.trim().length > 500) {
    window.alert('请填写 1–500 字的封禁原因');
    return null;
  }
  return value.trim();
}

export function AdminUserAudit({ user, onClose, onChanged, onOpenVip }: {
  user: AdminUserItem; onClose: () => void; onChanged: () => void; onOpenVip?: (u: AdminUserItem) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<'chat' | 'logins' | 'images' | 'videos'>('chat');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [cPage, setCPage] = useState(1);
  const [mPage, setMPage] = useState(1);
  const [lPage, setLPage] = useState(1);
  const [tPage, setTPage] = useState(1);
  const [tasks, setTasks] = useState<AdminPage<AdminTaskItem> | null>(null);
  const [referenceTask, setReferenceTask] = useState<AdminTaskItem | null>(null);
  const [conversations, setConversations] = useState<AdminPage<AdminConversation> | null>(null);
  const [conversation, setConversation] = useState<AdminConversation | null>(null);
  const [messages, setMessages] = useState<AdminPage<ChatMessage> | null>(null);
  const [logins, setLogins] = useState<AdminPage<AdminLogin> | null>(null);
  const [error, setError] = useState('');
  const [messageError, setMessageError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => { const node = dialog.current!; node.showModal(); return () => node.close(); }, []);
  useEffect(() => {
    if (tab !== 'chat') return;
    let alive = true;
    setConversations(null); setError('');
    apiAdmin.getConversations(user.id, cPage, search).then(data => { if (alive) setConversations(data); })
      .catch(e => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [user.id, cPage, search, tab]);
  useEffect(() => {
    setMessages(null); setMessageError('');
    if (!conversation || tab !== 'chat') return;
    let alive = true;
    apiAdmin.getMessages(conversation.id, mPage).then(data => { if (alive) setMessages(data); })
      .catch(e => { if (alive) setMessageError(e.message); });
    return () => { alive = false; };
  }, [conversation?.id, mPage, tab]);
  useEffect(() => {
    if (tab !== 'logins') return;
    let alive = true;
    setLogins(null); setError('');
    apiAdmin.getLogins(user.id, lPage).then(data => { if (alive) setLogins(data); })
      .catch(e => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [user.id, lPage, tab, revision]);
  useEffect(() => {
    if (tab !== 'images' && tab !== 'videos') return;
    let alive = true;
    setTasks(null); setError('');
    apiAdmin.getTasks({ user_id: user.id, type: tab === 'images' ? 'image' : 'video', page: tPage, page_size: 12 })
      .then(data => { if (alive) setTasks(data); })
      .catch(e => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [user.id, tab, tPage, revision]);
  async function act(action: () => Promise<{ message: string }>) {
    setBusy(true); setNotice(''); setError('');
    try { const result = await action(); setNotice(result.message); setRevision(n => n + 1); onChanged(); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }
  function toggleAccount() {
    const reason = user.is_banned ? '' : banReason('账号「' + user.username + '」');
    if (reason === null) return;
    if (!window.confirm(user.is_banned ? '解封此账号？用户需要重新登录。IP 封禁不会自动解除。' :
      '封禁此账号？现有登录立即失效，后续请求被拒绝。已提交的生成结果保留。')) return;
    void act(() => apiAdmin.setAccountBan(user.id, !user.is_banned, reason));
  }
  function toggleIP(item: AdminLogin) {
    if (!item.ip) return;
    const ip = item.ip;
    const reason = item.ip_banned ? '' : banReason('IP ' + ip);
    if (reason === null || !window.confirm(item.ip_banned ? '解封 IP ' + ip + '？账号封禁不会自动解除。' :
      '封禁 IP ' + ip + '？共用此地址的所有用户均会被限制，请确认不是共享网络误封。')) return;
    void act(() => item.ip_banned ? apiAdmin.unbanIP(ip) : apiAdmin.banIP(ip, reason));
  }
  return <><dialog ref={dialog} className={dialogStyle} aria-label="用户聊天与登录审核" onCancel={e => { e.preventDefault(); onClose(); }}>
    <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-slate-900 p-4">
      <div>
        <div className="flex items-center gap-2">
          <h2 className="font-bold text-base text-white">{user.username} <span className="text-xs text-slate-500 font-mono">ID {user.id}</span></h2>
          {user.role === 'admin' ? (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30">👑 永久管理员</span>
          ) : user.is_vip ? (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
              ⚡ VIP 有效 · {user.vip_remaining_label || '-'} (到期: {user.vip_expires_at?.slice(0, 16) || '-'})
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-500/20 text-rose-300 border border-rose-500/30">
              ⚠️ 会员已到期 / 未开通
            </span>
          )}
        </div>
        <p className="mt-1 text-xs text-slate-400">账号巡检 · 聊天、登录记录与参考图的查看会留有管理员操作记录</p>
      </div>
      <div className="flex items-center gap-2">
        {onOpenVip && (
          <button
            type="button"
            className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white font-bold text-xs flex items-center gap-1.5 shadow-lg shadow-indigo-600/30 transition-all cursor-pointer"
            onClick={() => onOpenVip(user)}
            title="设置此用户会员任意时长"
          >
            <span>👑 设置会员时长</span>
          </button>
        )}
        {user.role !== 'admin' && <button className={button + (user.is_banned ? ' text-emerald-300' : ' text-red-300')} disabled={busy} onClick={toggleAccount}>{user.is_banned ? '解封账号' : '封禁账号'}</button>}
        <button className={button} onClick={onClose} autoFocus>关闭</button>
      </div>
    </div>
    <div className="p-4 space-y-4">
      {!!user.is_banned && <p className="rounded-xl bg-red-500/10 p-3 text-sm text-red-300">账号已封禁 · {user.ban_reason} · {formatAuditTime(user.banned_at)}</p>}
      <div className="flex flex-wrap gap-2">
        <button className={auditTabButton} aria-pressed={tab === 'chat'} onClick={() => setTab('chat')}>AI 聊天记录</button>
        <button className={auditTabButton} aria-pressed={tab === 'logins'} onClick={() => setTab('logins')}>登录 IP 与历史</button>
        <button className={auditTabButton} aria-pressed={tab === 'images'} onClick={() => { setTab('images'); setTPage(1); }}>图片巡检</button>
        <button className={auditTabButton} aria-pressed={tab === 'videos'} onClick={() => { setTab('videos'); setTPage(1); }}>视频巡检</button>
      </div>
      {notice && <p role="status" className="text-sm text-emerald-300">{notice}</p>}
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {tab === 'chat' ? <div className="grid gap-4 md:grid-cols-[280px_1fr]">
        <section>
          <form className="flex gap-2" onSubmit={e => { e.preventDefault(); setSearch(searchInput.trim()); setCPage(1); setConversation(null); }}>
            <input aria-label="搜索会话标题" className={input + ' w-full'} maxLength={200} value={searchInput} onChange={e => setSearchInput(e.target.value)} placeholder="搜索会话标题" />
            <button className={button}>搜索</button>
          </form>
          {!conversations && !error && <p role="status" className="p-4 text-sm text-slate-400">正在读取会话…</p>}
          {conversations?.total === 0 && <p className="p-4 text-sm text-slate-400">没有找到已保存的会话。</p>}
          <div className="mt-3 max-h-[45dvh] space-y-2 overflow-y-auto">
            {conversations?.items.map(c => <button key={c.id} className={button + ' w-full text-left ' + (conversation?.id === c.id ? ' border-purple-400 bg-purple-500/10' : '')}
              onClick={() => { setConversation(c); setMPage(1); }}>
              <span className="block truncate">{c.title}</span>
              <span className="mt-1 block text-[11px] text-slate-400">{c.message_count} 条消息 · {formatAuditTime(c.updated_at)}</span>
            </button>)}
          </div>
          <Pager data={conversations} onChange={page => { setCPage(page); setConversation(null); }} />
        </section>
        <section className="min-w-0 rounded-xl border border-white/10 bg-slate-950 p-3">
          {!conversation ? <p className="p-6 text-sm text-slate-400">选择会话查看完整消息。内容以纯文本展示，不执行消息中的链接或指令。</p> : <>
            <h3 className="break-words font-semibold">{conversation.title}</h3>
            <p className="mb-3 mt-1 text-xs text-slate-500">{conversation.model} · 按发送时间顺序显示</p>
            {messageError && <p role="alert" className="text-red-300">{messageError}</p>}
            {!messages && !messageError && <p role="status" className="text-slate-400">正在读取消息…</p>}
            {messages?.total === 0 && <p className="text-slate-400">此会话没有已保存的消息。</p>}
            <div className="max-h-[49dvh] space-y-3 overflow-y-auto">
              {messages?.items.map(m => <article key={m.id} className="rounded-lg border border-white/10 bg-slate-900 p-3">
                <header className="mb-2 text-xs text-purple-300">{m.role === 'user' ? '用户' : m.role === 'assistant' ? 'AI 助手' : '系统'} · {formatAuditTime(m.created_at)}</header>
                <div className="whitespace-pre-wrap break-words text-sm leading-relaxed">{m.content}</div>
                {m.attachments?.map((a, index) => <p className="mt-2 break-words text-xs text-slate-400" key={index}>附件：{typeof a.original_name === 'string' ? a.original_name : '未命名附件'}</p>)}
              </article>)}
            </div>
            <Pager data={messages} onChange={setMPage} />
          </>}
        </section>
      </div> : tab === 'logins' ? <section>
        <p className="mb-3 text-xs text-slate-400">只记录功能上线后的成功登录（含注册和 LINUX DO），不是心跳次数；时间为本地时间。共享 IP 的封禁会影响该地址下所有用户。</p>
        {!logins && !error && <p role="status">正在读取登录记录…</p>}
        {logins?.total === 0 && <p className="p-6 text-slate-400">尚无登录 IP 记录。此前历史无法补录，用户下次重新登录后会显示。</p>}
        <p className="mb-2 text-xs text-slate-500 md:hidden">左右滑动查看完整登录记录与操作。</p>
        <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-left text-sm">
          <thead className="text-xs text-slate-400"><tr><th className="p-2">登录时间</th><th className="p-2">IP 地址</th><th className="p-2">方式 / 来源</th><th className="p-2">状态 / 操作</th></tr></thead>
          <tbody>{logins?.items.map(item => <tr key={item.id} className="border-t border-white/10">
            <td className="p-2 whitespace-nowrap">{formatAuditTime(item.created_at)}</td><td className="p-2 font-mono">{item.ip || '入口未提供真实 IP'}</td>
            <td className="p-2 text-xs">{({ password: '密码登录', register: '注册登录', linuxdo: 'LINUX DO' } as Record<string, string>)[item.method] || item.method}<span className="block text-slate-500">{item.ip_source}</span></td>
            <td className="p-2">{item.ip && <button className={button} disabled={busy} onClick={() => toggleIP(item)}>{item.ip_banned ? '解封 IP' : '封禁 IP'}</button>}
              {item.ip_banned && <p className="mt-1 max-w-xs break-words text-xs text-red-300">{item.ban_reason}</p>}</td>
          </tr>)}</tbody>
        </table></div><Pager data={logins} onChange={setLPage} disabled={busy} />
      </section> : <section aria-label={tab === 'images' ? '用户图片巡检' : '用户视频巡检'}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-400">仅显示 {user.username}（ID {user.id}）的{tab === 'images' ? '图片' : '视频'}记录，时间按本机时区显示。</p>
          <button className={button} onClick={() => setRevision(n => n + 1)}>刷新生成记录</button>
        </div>
        {!tasks && !error && <p role="status" className="py-6 text-sm text-slate-400">正在读取生成记录…</p>}
        {tasks?.total === 0 && <p className="py-6 text-sm text-slate-400">该账号暂无{tab === 'images' ? '图片' : '视频'}生成记录。</p>}
        <div className="grid max-h-[55dvh] grid-cols-1 gap-3 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
          {tasks?.items.map(item => {
            const result = /^\/api\/media\/[\w.-]+$/.test(item.result_url || '') ? item.result_url : undefined;
            const resultLink = result || (/^https?:\/\/\S+$/i.test(item.result_url || '') ? item.result_url : undefined);
            const status = ({ pending: '排队中', processing: '生成中', completed: '已完成', failed: '已失败', cancelled: '已取消' })[item.status] || item.status;
            return <article key={item.id} className="min-w-0 rounded-xl border border-white/10 bg-slate-950 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className={item.status === 'failed' ? 'text-red-300' : item.status === 'completed' ? 'text-emerald-300' : 'text-amber-300'}>{status}{item.status === 'processing' ? ' · ' + Math.round(item.progress || 0) + '%' : ''}</span>
                <span className="text-slate-500">消耗 {item.quota_spent} 点</span>
              </div>
              <div className="flex aspect-video items-center justify-center overflow-hidden rounded-lg bg-black/60">
                {result ? item.type === 'image' ? <a href={result} target="_blank" rel="noopener noreferrer" className="h-full w-full" aria-label="查看生成图片原图">
                  <img src={result} alt="生成图片" loading="lazy" className="h-full w-full object-contain" />
                </a> : <video src={result} controls playsInline preload="metadata" aria-label="播放生成视频" className="h-full w-full object-contain" /> :
                  <p className="p-3 text-center text-xs text-slate-500">{resultLink ? '此成品为链接，点击下方查看' : item.status === 'pending' || item.status === 'processing' ? '等待生成结果' : '暂无可用成品'}</p>}
              </div>
              <p className="text-[11px] text-slate-400">{formatAuditTime(item.created_at)}</p>
              <p className="truncate text-xs text-purple-300" title={item.model}>{item.model}</p>
              <p className="truncate font-mono text-[10px] text-slate-500" title={item.id}>{item.id}</p>
              {item.error_message && <p className="break-words text-xs text-red-300">{item.error_message}</p>}
              <details className="text-xs text-slate-300"><summary className="cursor-pointer text-slate-400">查看提示词</summary><p className="mt-2 whitespace-pre-wrap break-words">{item.prompt || '无提示词'}</p></details>
              <div className="flex flex-wrap gap-2">
                {resultLink && <a href={resultLink} target="_blank" rel="noopener noreferrer" className={button}>查看成品</a>}
                {!!item.has_reference_image && <button className={button} onClick={() => setReferenceTask(item)}>查看上传参考图</button>}
              </div>
            </article>;
          })}
        </div>
        <Pager data={tasks} onChange={setTPage} />
      </section>}
    </div>
  </dialog>{referenceTask && <AdminReferencePreview task={referenceTask} onClose={() => setReferenceTask(null)} />}</>;
}

export function AdminReferencePreview({ task, onClose }: { task: AdminTaskItem; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [extension, setExtension] = useState('png');
  useEffect(() => { const node = dialog.current!; node.showModal(); return () => node.close(); }, []);
  useEffect(() => {
    let alive = true, objectUrl = '';
    setUrl(''); setError('');
    apiAdmin.referenceBlob(task.id).then(blob => {
      if (!alive) return;
      objectUrl = URL.createObjectURL(blob); setUrl(objectUrl);
      setExtension(blob.type.split('/')[1] || 'png');
    }).catch(e => { if (alive) setError(e.message); });
    return () => { alive = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [task.id]);
  return <dialog ref={dialog} className={dialogStyle + ' max-w-4xl'} aria-label="任务参考图片" onCancel={e => { e.preventDefault(); onClose(); }}>
    <div className="flex items-center justify-between gap-3 border-b border-white/10 p-4">
      <h2 className="font-semibold">{task.username} · {task.type === 'image' ? '图生图' : '图生视频'}参考图</h2>
      <button className={button} onClick={onClose} autoFocus>关闭</button>
    </div>
    <div className="p-4 text-center">
      <p className="mb-3 break-all text-xs text-slate-400">{task.id} · 原始参考图，不是生成结果</p>
      {error ? <p role="alert" className="p-6 text-red-300">{error}</p> : url ?
        <img src={url} alt="该任务实际提交的参考图片" className="mx-auto max-h-[65dvh] max-w-full object-contain" onError={() => setError('图片文件损坏或浏览器不支持此图片')} /> :
        <p role="status" className="p-8 text-slate-400">正在鉴权读取参考图…</p>}
      {url && !error && <a href={url} download={task.id + '-reference.' + extension} className={button + ' mt-4 inline-block'}>下载参考图</a>}
    </div>
  </dialog>;
}

const actionLabels: Record<string, string> = {
  'account.ban': '封禁账号', 'account.unban': '解封账号', 'ip.ban': '封禁 IP', 'ip.unban': '解封 IP',
  'messages.view': '查看聊天消息', 'conversations.view': '查看会话列表', 'logins.view': '查看登录记录',
  'reference.view': '查看参考图', 'ip_bans.view': '查看 IP 封禁列表',
};

export function AdminAccessPanel() {
  const [tab, setTab] = useState<'ips' | 'accounts' | 'events'>('ips');
  const [page, setPage] = useState(1);
  const [bans, setBans] = useState<AdminPage<AdminIPBan> | null>(null);
  const [accounts, setAccounts] = useState<AdminPage<AdminUserItem> | null>(null);
  const [events, setEvents] = useState<AdminPage<AdminAccessEvent> | null>(null);
  const [currentIP, setCurrentIP] = useState<string | null>(null);
  const [ip, setIP] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let alive = true;
    apiAdmin.accessContext().then(data => { if (alive) setCurrentIP(data.ip); }).catch(e => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    let alive = true; setError(''); setBans(null); setAccounts(null); setEvents(null);
    if (tab === 'ips') apiAdmin.getIPBans(page).then(data => { if (alive) setBans(data); }).catch(e => { if (alive) setError(e.message); });
    else if (tab === 'accounts') apiAdmin.getUsers().then(users => {
      // ponytail: reuse the admin-only user list; add server-side filtering/pagination when the user count grows.
      const banned = users.filter(u => u.is_banned && u.role !== 'admin')
        .sort((a, b) => (b.banned_at || '').localeCompare(a.banned_at || ''));
      if (alive) {
        const lastPage = Math.max(1, Math.ceil(banned.length / 30));
        if (page > lastPage) setPage(lastPage);
        else setAccounts({ items: banned.slice((page - 1) * 30, page * 30), total: banned.length, page, page_size: 30 });
      }
    }).catch(e => { if (alive) setError(e.message); });
    else apiAdmin.getAccessEvents(page).then(data => { if (alive) setEvents(data); }).catch(e => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [tab, page, revision]);
  async function act(action: () => Promise<{ message: string }>) {
    setBusy(true); setError(''); setNotice('');
    try { const data = await action(); setNotice(data.message); setPage(1); setRevision(n => n + 1); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <section className="glass-panel rounded-2xl p-4 sm:p-6 space-y-4">
    <h2 className="font-bold">账号 / IP 封禁与管理员操作记录</h2>
    <p className="text-xs leading-relaxed text-slate-400">精确匹配 IPv4 / IPv6，不封整个网段。共用此 IP 的所有用户均受限制；账号与 IP 的解封互不替代。管理员账号、本机地址和管理员当前 IP 有防误封保护。</p>
    <p className="text-xs text-slate-500">当前管理员 IP：{currentIP || '入口未提供真实 IP'}</p>
    <div className="flex flex-wrap gap-2">
      <button className={button + (tab === 'ips' ? ' border-purple-400 text-purple-200' : '')} aria-pressed={tab === 'ips'} disabled={busy} onClick={() => { setTab('ips'); setPage(1); }}>IP 封禁列表</button>
      <button className={button + (tab === 'accounts' ? ' border-purple-400 text-purple-200' : '')} aria-pressed={tab === 'accounts'} disabled={busy} onClick={() => { setTab('accounts'); setPage(1); }}>已封禁账号</button>
      <button className={button + (tab === 'events' ? ' border-purple-400 text-purple-200' : '')} aria-pressed={tab === 'events'} disabled={busy} onClick={() => { setTab('events'); setPage(1); }}>管理员操作记录</button>
      <button className={button} disabled={busy} onClick={() => setRevision(n => n + 1)}>刷新</button>
    </div>
    {notice && <p role="status" className="text-sm text-emerald-300">{notice}</p>}
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    {tab === 'ips' ? <>
      <form className="grid gap-3 md:grid-cols-[1fr_2fr_auto]" onSubmit={e => {
        e.preventDefault();
        if (!ip.trim() || !reason.trim()) return;
        if (window.confirm('封禁 IP ' + ip.trim() + '？该地址下所有用户都会受影响。')) void act(() => apiAdmin.banIP(ip.trim(), reason.trim()));
      }}>
        <input className={input} aria-label="要封禁的 IP 地址" placeholder="完整 IPv4 或 IPv6 地址" maxLength={64} value={ip} onChange={e => setIP(e.target.value)} required />
        <input className={input} aria-label="IP 封禁原因" placeholder="封禁原因（必填）" maxLength={500} value={reason} onChange={e => setReason(e.target.value)} required />
        <button className={button + ' text-red-300'} disabled={busy}>封禁 IP</button>
      </form>
      {!bans && !error && <p role="status" className="text-sm text-slate-400">正在读取…</p>}
      {bans?.total === 0 && <p className="py-6 text-sm text-slate-400">目前没有被封禁的 IP。</p>}
      <div className="overflow-x-auto"><table className="w-full text-left text-sm">
        <thead className="text-xs text-slate-500"><tr><th className="p-2">IP 地址</th><th className="p-2">原因</th><th className="p-2">操作人 / 时间</th><th className="p-2">操作</th></tr></thead>
        <tbody>{bans?.items.map(b => <tr key={b.ip} className="border-t border-white/10">
          <td className="p-2 font-mono">{b.ip}</td><td className="p-2 max-w-md break-words">{b.reason}</td>
          <td className="p-2 text-xs text-slate-400">{b.admin_username}<br />{formatAuditTime(b.banned_at)}</td>
          <td className="p-2"><button className={button} disabled={busy} onClick={() => {
            if (window.confirm('解封 IP ' + b.ip + '？账号封禁状态保持不变。')) void act(() => apiAdmin.unbanIP(b.ip));
          }}>解封 IP</button></td>
        </tr>)}</tbody>
      </table></div><Pager data={bans} onChange={setPage} disabled={busy} />
    </> : tab === 'accounts' ? <>
      <p className="text-xs text-slate-400">仅显示当前被封禁的普通账号。解封后用户需要重新登录；已封禁的 IP 需另行解封。</p>
      {!accounts && !error && <p role="status" className="text-sm text-slate-400">正在读取已封禁账号…</p>}
      {accounts?.total === 0 && <p className="py-6 text-sm text-slate-400">目前没有被封禁的账号。</p>}
      <p className="text-xs text-slate-500 md:hidden">左右滑动查看完整账号信息与解封按钮。</p>
      <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-left text-sm">
        <thead className="text-xs text-slate-500"><tr><th className="p-2">账号 / ID</th><th className="p-2">封禁原因</th><th className="p-2">封禁时间（本机）</th><th className="p-2">操作</th></tr></thead>
        <tbody>{accounts?.items.map(account => <tr key={account.id} className="border-t border-white/10">
          <td className="p-2 break-words">{account.username}<span className="block text-xs text-slate-500">ID {account.id}</span></td>
          <td className="p-2 max-w-md break-words">{account.ban_reason || '未填写'}</td>
          <td className="p-2 text-xs text-slate-400 whitespace-nowrap">{formatAuditTime(account.banned_at)}</td>
          <td className="p-2"><button className={button + ' text-emerald-300'} disabled={busy} onClick={() => {
            if (window.confirm('解封账号「' + account.username + '」？用户需要重新登录。IP 封禁不会自动解除。')) void act(() => apiAdmin.setAccountBan(account.id, false));
          }}>解封账号</button></td>
        </tr>)}</tbody>
      </table></div><Pager data={accounts} onChange={setPage} disabled={busy} />
    </> : <>
      <p className="text-xs text-slate-400">记录谁在何时查看聊天、登录 IP、参考图或执行封禁/解封；不复制聊天正文、图片数据或登录令牌。</p>
      {!events && !error && <p role="status" className="text-sm text-slate-400">正在读取…</p>}
      {events?.total === 0 && <p className="py-6 text-sm text-slate-400">暂无管理员操作记录。</p>}
      <div className="overflow-x-auto"><table className="w-full text-left text-sm">
        <thead className="text-xs text-slate-500"><tr><th className="p-2">时间</th><th className="p-2">管理员</th><th className="p-2">动作</th><th className="p-2">对象</th><th className="p-2">说明</th></tr></thead>
        <tbody>{events?.items.map(e => <tr key={e.id} className="border-t border-white/10">
          <td className="p-2 whitespace-nowrap text-xs">{formatAuditTime(e.created_at)}</td>
          <td className="p-2">{e.admin_username || e.admin_id}<span className="block text-xs text-slate-500">{e.ip}</span></td>
          <td className="p-2 whitespace-nowrap">{actionLabels[e.action] || e.action}</td>
          <td className="p-2 max-w-xs break-all">{e.target_username || e.target_user_id || ''}<span className="block text-xs text-slate-400">{e.target}</span></td>
          <td className="p-2 max-w-md break-words text-xs">{e.detail}</td>
        </tr>)}</tbody>
      </table></div><Pager data={events} onChange={setPage} />
    </>}
  </section>;
}
