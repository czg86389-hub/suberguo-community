import React, { useState, useEffect, useRef } from 'react';
import { 
  MessageSquare, Send, Megaphone, RefreshCw, User as UserIcon, 
  ShieldCheck, Loader2, Sparkles, CheckCheck, X, Search 
} from 'lucide-react';
import { ConversationSummary, DirectMessage } from '../types';
import { messageApi } from '../api';

export const AdminMessagesPanel: React.FC = () => {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [loadingConversations, setLoadingConversations] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [selectedUser, setSelectedUser] = useState<{ user_id: number; username: string; role?: string } | null>(null);
  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [searchFilter, setSearchFilter] = useState('');

  // Broadcast Modal State
  const [isBroadcastModalOpen, setIsBroadcastModalOpen] = useState(false);
  const [broadcastText, setBroadcastText] = useState('');
  const [sendingBroadcast, setSendingBroadcast] = useState(false);
  const [broadcastSuccess, setBroadcastSuccess] = useState(false);

  // Chat container ref for scrolling ONLY inner chatbox, never the whole page
  const chatScrollContainerRef = useRef<HTMLDivElement>(null);
  const autoPollRef = useRef<number | null>(null);
  const searchFilterRef = useRef(searchFilter);
  searchFilterRef.current = searchFilter;

  const scrollToBottom = () => {
    if (chatScrollContainerRef.current) {
      chatScrollContainerRef.current.scrollTop = chatScrollContainerRef.current.scrollHeight;
    }
  };

  const loadConversations = async (searchKw?: string, isSilent = false) => {
    if (!isSilent) setLoadingConversations(true);
    try {
      const q = searchKw !== undefined ? searchKw : (searchFilterRef.current.trim() || undefined);
      const res = await messageApi.getConversations(q);
      setConversations(res.conversations || []);
    } catch (err) {
      console.error('Failed to load conversations', err);
    } finally {
      if (!isSilent) setLoadingConversations(false);
    }
  };

  const loadMessages = async (userId: number, isSilent = false) => {
    if (!isSilent) setLoadingMessages(true);
    try {
      const res = await messageApi.getHistory(userId);
      setMessages(res.messages || []);
      setConversations((prev) =>
        prev.map((c) => (c.user_id === userId ? { ...c, unread_count: 0 } : c))
      );
    } catch (err) {
      console.error('Failed to load message history', err);
    } finally {
      if (!isSilent) setLoadingMessages(false);
    }
  };

  // Real-time search debounce (searches entire user base automatically)
  useEffect(() => {
    const timer = setTimeout(() => {
      loadConversations(searchFilter.trim() || undefined, false);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchFilter]);

  // Periodic polling (preserves active search query)
  useEffect(() => {
    autoPollRef.current = window.setInterval(() => {
      loadConversations(searchFilterRef.current.trim() || undefined, true);
      if (selectedUserId) {
        loadMessages(selectedUserId, true);
      }
    }, 6000);

    return () => {
      if (autoPollRef.current) clearInterval(autoPollRef.current);
    };
  }, [selectedUserId]);

  useEffect(() => {
    if (selectedUserId) {
      loadMessages(selectedUserId);
    } else {
      setMessages([]);
    }
  }, [selectedUserId]);

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  const handleSendReply = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const text = replyText.trim();
    if (!text || !selectedUserId || sendingReply) return;

    setSendingReply(true);
    try {
      const res = await messageApi.sendMessage(text, selectedUserId, 'direct');
      if (res.success && res.message) {
        setMessages((prev) => [...prev, res.message]);
        setReplyText('');
        setConversations((prev) =>
          prev.map((c) =>
            c.user_id === selectedUserId
              ? { ...c, last_message: text, last_message_at: '刚刚' }
              : c
          )
        );
      }
    } catch (err: any) {
      alert(err.message || '回复发送失败');
    } finally {
      setSendingReply(false);
    }
  };

  const handleSendBroadcast = async () => {
    const text = broadcastText.trim();
    if (!text || sendingBroadcast) return;

    setSendingBroadcast(true);
    try {
      await messageApi.broadcast(text);
      setBroadcastSuccess(true);
      setTimeout(() => {
        setBroadcastSuccess(false);
        setIsBroadcastModalOpen(false);
        setBroadcastText('');
      }, 1200);
    } catch (err: any) {
      alert(err.message || '全员广播发送失败');
    } finally {
      setSendingBroadcast(false);
    }
  };

  const currentChatUser = selectedUser || conversations.find((c) => c.user_id === selectedUserId);

  return (
    <div className="space-y-4">
      {/* Top Banner & Actions */}
      <div className="glass-panel rounded-2xl p-4 shadow-xl flex flex-col sm:flex-row justify-between sm:items-center gap-3">
        <div>
          <div className="flex items-center gap-2">
            <MessageSquare className="w-5 h-5 text-purple-400" />
            <h3 className="text-sm font-bold text-white">用户私信消息 & 全员公告群发</h3>
            <span className="text-[10px] bg-purple-500/20 text-purple-300 px-2 py-0.5 rounded-full font-mono">
              {searchFilter ? `搜索结果: ${conversations.length} 人` : `${conversations.length} 个对话`}
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            查阅所有给管理员发来私信的用户并直接回复，输入任意用户名可主动搜索全站用户发起私信
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => loadConversations(searchFilter.trim() || undefined, false)}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors"
            title="刷新会话"
          >
            <RefreshCw className={`w-4 h-4 ${loadingConversations ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={() => setIsBroadcastModalOpen(true)}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 text-xs font-bold shadow-md shadow-amber-500/20 transition-all cursor-pointer active:scale-95"
          >
            <Megaphone className="w-4 h-4 text-slate-950" />
            <span>发布全员公告</span>
          </button>
        </div>
      </div>

      {/* Main Dual Pane */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 h-[620px]">
        {/* Left Pane: Conversation List */}
        <div className="glass-panel rounded-2xl flex flex-col overflow-hidden border border-white/10 shadow-xl bg-[#0b0f17]/80">
          {/* Search bar */}
          <div className="p-3 border-b border-white/10 bg-slate-900/60">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                placeholder="搜索全站用户名 (可搜任意用户发起私信)..."
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                className="w-full bg-slate-800/80 border border-white/10 rounded-xl pl-8 pr-8 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-purple-500"
              />
              {searchFilter && (
                <button
                  type="button"
                  onClick={() => setSearchFilter('')}
                  className="absolute right-2.5 top-2 text-slate-400 hover:text-white p-0.5 rounded"
                  title="清除搜索，返回所有留言会话"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            {searchFilter && (
              <div className="flex items-center justify-between text-[11px] text-purple-300 mt-2 px-1">
                <span>正在全站检索: &quot;{searchFilter}&quot;</span>
                <button
                  type="button"
                  onClick={() => setSearchFilter('')}
                  className="text-slate-400 hover:text-white underline text-[10px]"
                >
                  查看历史留言
                </button>
              </div>
            )}
          </div>

          {/* List */}
          <div className="flex-1 overflow-y-auto divide-y divide-white/5">
            {loadingConversations && conversations.length === 0 ? (
              <div className="flex items-center justify-center h-40 text-slate-500 text-xs gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-purple-400" />
                <span>加载用户列表中...</span>
              </div>
            ) : conversations.length === 0 ? (
              <div className="p-6 text-center text-slate-500 text-xs">
                {searchFilter ? '未找到该用户' : '暂无用户留言'}
              </div>
            ) : (
              conversations.map((c) => {
                const isSelected = c.user_id === selectedUserId;
                return (
                  <button
                    key={c.user_id}
                    onClick={() => {
                      setSelectedUserId(c.user_id);
                      setSelectedUser({ user_id: c.user_id, username: c.username, role: c.role });
                    }}
                    className={`w-full p-3.5 text-left transition-all flex items-start gap-3 cursor-pointer ${
                      isSelected
                        ? 'bg-purple-600/20 border-l-4 border-purple-500'
                        : 'hover:bg-white/5'
                    }`}
                  >
                    <div className="w-8 h-8 rounded-xl bg-slate-800 border border-white/10 flex items-center justify-center text-slate-300 font-bold text-xs shrink-0 mt-0.5">
                      {c.username.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-semibold text-white truncate">
                          {c.username}
                        </span>
                        <span className="text-[10px] text-slate-500 font-mono shrink-0 ml-1">
                          {c.last_message_at ? c.last_message_at.split(' ')[0] : ''}
                        </span>
                      </div>
                      <p className="text-[11px] truncate">
                        {c.last_message ? (
                          <span className="text-slate-400">{c.last_message}</span>
                        ) : (
                          <span className="text-purple-400 font-medium">尚未留言 · 点此发起私信 →</span>
                        )}
                      </p>
                    </div>
                    {c.unread_count > 0 && (
                      <span className="min-w-[18px] h-[18px] px-1 bg-red-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center shrink-0 animate-pulse">
                        {c.unread_count}
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Pane: Chat Window */}
        <div className="md:col-span-2 glass-panel rounded-2xl flex flex-col overflow-hidden border border-white/10 shadow-xl bg-[#0b0f17]/90">
          {!selectedUserId ? (
            <div className="flex flex-col items-center justify-center h-full text-slate-500 text-center p-8 space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-purple-400">
                <MessageSquare className="w-7 h-7" />
              </div>
              <h4 className="text-sm font-semibold text-slate-300">私信工作台</h4>
              <p className="text-xs text-slate-400 max-w-xs leading-relaxed">
                请在左侧列表中点击选择一位用户，即可查阅对方完整历史留言并直接打字回复。
              </p>
            </div>
          ) : (
            <>
              {/* Active User Header */}
              <div className="px-5 py-3.5 bg-slate-900/90 border-b border-white/10 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-purple-500/20 border border-purple-500/30 flex items-center justify-center text-purple-300 font-bold text-xs">
                    {currentChatUser?.username ? currentChatUser.username.slice(0, 2).toUpperCase() : 'U'}
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-white flex items-center gap-2">
                      <span>{currentChatUser?.username}</span>
                      <span className="text-[10px] font-normal text-slate-400 font-mono">
                        (UID: {selectedUserId})
                      </span>
                    </h4>
                    <p className="text-[10px] text-slate-400">一对一私信沟通</p>
                  </div>
                </div>
                <button
                  onClick={() => loadMessages(selectedUserId)}
                  className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-white/10 transition-colors"
                  title="刷新此会话"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingMessages ? 'animate-spin' : ''}`} />
                </button>
              </div>

              {/* Message Stream */}
              <div ref={chatScrollContainerRef} className="flex-1 overflow-y-auto p-4 space-y-3 min-h-0 bg-[#070a0f]/80">
                {loadingMessages ? (
                  <div className="flex items-center justify-center h-full text-slate-500 text-xs gap-2">
                    <Loader2 className="w-5 h-5 animate-spin text-purple-400" />
                    <span>加载消息流水中...</span>
                  </div>
                ) : messages.length === 0 ? (
                  <div className="flex flex-col items-center justify-center h-full text-slate-400 text-xs gap-2 p-6 text-center">
                    <div className="w-12 h-12 rounded-2xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-purple-400">
                      <MessageSquare className="w-6 h-6" />
                    </div>
                    <p className="font-bold text-white text-sm">向用户 {currentChatUser?.username} 发送第一条私信</p>
                    <p className="text-[11px] text-slate-400 max-w-xs leading-relaxed">
                      该用户尚未向管理员留言。您可以在下方直接打字发送私信，用户在网站上将立即收到红点与弹窗提醒。
                    </p>
                  </div>
                ) : (
                  messages.map((m) => {
                    if (m.is_from_me) {
                      return (
                        <div key={m.id} className="flex flex-col items-end">
                          <div className="flex items-end gap-1.5 max-w-[80%]">
                            <div className="bg-gradient-to-br from-purple-600 to-indigo-600 text-white text-xs px-3.5 py-2 rounded-2xl rounded-tr-xs shadow-md whitespace-pre-wrap leading-relaxed">
                              {m.content}
                            </div>
                          </div>
                          <span className="text-[10px] text-slate-500 font-mono mt-1 mr-1">
                            {m.created_at}
                          </span>
                        </div>
                      );
                    }

                    return (
                      <div key={m.id} className="flex flex-col items-start">
                        <div className="flex items-start gap-2 max-w-[80%]">
                          <div className="w-6 h-6 rounded-lg bg-slate-800 border border-white/10 flex items-center justify-center text-slate-400 shrink-0 mt-0.5 text-[10px]">
                            {m.sender_username.slice(0, 1).toUpperCase()}
                          </div>
                          <div>
                            <div className="bg-slate-800/90 border border-white/10 text-slate-200 text-xs px-3.5 py-2 rounded-2xl rounded-tl-xs shadow-md whitespace-pre-wrap leading-relaxed">
                              {m.content}
                            </div>
                            <span className="text-[10px] text-slate-500 font-mono block mt-1 ml-1">
                              {m.created_at}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Quick Reply Tags */}
              <div className="px-3 py-1.5 bg-slate-900/60 border-t border-white/5 flex gap-1.5 overflow-x-auto text-[11px] shrink-0">
                <button
                  type="button"
                  onClick={() => setReplyText('您好！收到您的反馈，正在为您排查处理。')}
                  className="px-2 py-0.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 whitespace-nowrap transition-colors"
                >
                  快捷回复: 正在处理
                </button>
                <button
                  type="button"
                  onClick={() => setReplyText('已为您处理生效，请刷新页面查看！')}
                  className="px-2 py-0.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 whitespace-nowrap transition-colors"
                >
                  快捷回复: 已处理生效
                </button>
                <button
                  type="button"
                  onClick={() => setReplyText('感谢您的宝贵建议，已记录！')}
                  className="px-2 py-0.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 whitespace-nowrap transition-colors"
                >
                  快捷回复: 感谢反馈
                </button>
              </div>

              {/* Input Area */}
              <form
                onSubmit={handleSendReply}
                className="p-3 bg-slate-900/95 border-t border-white/10 flex gap-2 items-center shrink-0"
              >
                <input
                  type="text"
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder={messages.length === 0 ? `向 ${currentChatUser?.username} 发送第一条私信...` : `回复 ${currentChatUser?.username}... (Enter 发送)`}
                  disabled={sendingReply}
                  maxLength={2000}
                  className="flex-1 bg-slate-800/80 border border-white/10 focus:border-purple-500 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none transition-colors"
                />
                <button
                  type="submit"
                  disabled={!replyText.trim() || sendingReply}
                  className="px-4 py-2.5 bg-purple-600 hover:bg-purple-500 disabled:opacity-40 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-md shadow-purple-600/30 transition-all cursor-pointer active:scale-95 shrink-0"
                >
                  {sendingReply ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  <span>{messages.length === 0 ? '发送' : '回复'}</span>
                </button>
              </form>
            </>
          )}
        </div>
      </div>

      {/* Broadcast Announcement Modal */}
      {isBroadcastModalOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="relative w-full max-w-md bg-[#101722] border border-amber-500/30 rounded-2xl shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-amber-300 font-bold text-sm">
                <Megaphone className="w-5 h-5" />
                <span>发布全员公告</span>
              </div>
              <button
                onClick={() => setIsBroadcastModalOpen(false)}
                className="p-1 text-slate-400 hover:text-white rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-400">
              此公告消息将即时下发至全站所有用户，用户打开“私信管理员”窗口即可看到置顶公告。
            </p>

            <textarea
              rows={4}
              value={broadcastText}
              onChange={(e) => setBroadcastText(e.target.value)}
              placeholder="请输入公告内容..."
              maxLength={2000}
              className="w-full bg-slate-800/80 border border-white/10 focus:border-amber-400 rounded-xl p-3 text-xs text-white placeholder-slate-500 focus:outline-none"
            />

            {broadcastSuccess && (
              <div className="p-2 bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 text-xs rounded-xl text-center font-semibold">
                公告已成功发送给所有用户！
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsBroadcastModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSendBroadcast}
                disabled={!broadcastText.trim() || sendingBroadcast || broadcastSuccess}
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 text-xs font-bold shadow-md shadow-amber-500/20 disabled:opacity-40 flex items-center gap-1.5"
              >
                {sendingBroadcast ? <Loader2 className="w-4 h-4 animate-spin" /> : <Megaphone className="w-4 h-4" />}
                <span>立即全员发送</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
