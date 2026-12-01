import React, { useState, useEffect, useRef } from 'react';
import { X, Send, MessageSquare, ShieldCheck, Megaphone, Loader2, Sparkles, CheckCircle2 } from 'lucide-react';
import { User, DirectMessage } from '../types';
import { messageApi } from '../api';

interface DirectMessageModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  onUnreadClear?: () => void;
  onMessageSent?: () => void;
}

export const DirectMessageModal: React.FC<DirectMessageModalProps> = ({
  isOpen,
  onClose,
  user,
  onUnreadClear,
  onMessageSent,
}) => {
  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [inputText, setInputText] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [sentTip, setSentTip] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const pollTimerRef = useRef<number | null>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const loadHistory = async (isSilent = false) => {
    if (!isOpen || !user) return;
    if (!isSilent) setLoading(true);
    try {
      const res = await messageApi.getHistory();
      setMessages(res.messages || []);
      if (!isSilent) {
        messageApi.markBroadcastRead().catch(() => {});
        if (onUnreadClear) {
          onUnreadClear();
        }
      }
    } catch (err: any) {
      console.error('Failed to load messages', err);
      if (!isSilent) setErrorMsg(err.message || '加载消息失败');
    } finally {
      if (!isSilent) setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadHistory();
      pollTimerRef.current = window.setInterval(() => {
        loadHistory(true);
      }, 5000);
    } else {
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      setMessages([]);
      setInputText('');
      setErrorMsg('');
    }

    return () => {
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
      }
    };
  }, [isOpen, user]);

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const text = inputText.trim();
    if (!text || sending) return;

    setSending(true);
    setErrorMsg('');
    try {
      const res = await messageApi.sendMessage(text);
      if (res.success && res.message) {
        setMessages((prev) => [...prev, res.message]);
        setInputText('');
        setSentTip('✅ 私信已成功送达管理员！管理员回复后页面将通过红点与弹窗提醒您。');
        setTimeout(() => setSentTip(null), 5000);
        if (onMessageSent) onMessageSent();
      }
    } catch (err: any) {
      setErrorMsg(err.message || '发送失败，请稍后重试');
    } finally {
      setSending(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative flex flex-col w-full max-w-lg h-[85vh] max-h-[640px] bg-[#101722] border border-white/10 rounded-2xl shadow-2xl shadow-black/80 overflow-hidden">
        
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 bg-slate-900/90 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-purple-500/20 border border-purple-500/30 flex items-center justify-center text-purple-400">
              <MessageSquare className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">私信管理员</h3>
              <p className="text-[11px] text-slate-400">向管理员发送问题反馈与使用建议</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-white/10 transition-colors"
            title="关闭窗口"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Sent Success Tip Banner */}
        {sentTip && (
          <div className="px-4 py-2.5 bg-emerald-500/15 border-b border-emerald-500/30 text-emerald-300 text-xs flex items-center gap-2 animate-in fade-in duration-200">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            <span className="flex-1 font-medium leading-tight">{sentTip}</span>
          </div>
        )}

        {/* Message Stream */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3.5 min-h-0 bg-[#0b0f17]/60">
          {loading ? (
            <div className="flex flex-col items-center justify-center h-full text-slate-500 gap-2">
              <Loader2 className="w-6 h-6 animate-spin text-purple-400" />
              <span className="text-xs">加载历史消息中...</span>
            </div>
          ) : messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-center px-6 text-slate-400 space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-purple-300">
                <Sparkles className="w-6 h-6" />
              </div>
              <p className="text-xs font-semibold text-slate-200">欢迎向管理员留言！</p>
              <p className="text-[11px] text-slate-400 leading-relaxed max-w-xs">
                您可以在此直接发送任何建议、使用中遇到的问题，管理员收到后会在此处回复您。
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              if (msg.message_type === 'broadcast') {
                return (
                  <div key={msg.id} className="flex justify-center my-3">
                    <div className="max-w-[90%] bg-gradient-to-r from-amber-500/10 via-amber-400/15 to-orange-500/10 border border-amber-500/30 rounded-xl p-3 shadow-lg">
                      <div className="flex items-center gap-1.5 text-amber-300 text-[11px] font-bold mb-1">
                        <Megaphone className="w-3.5 h-3.5 shrink-0" />
                        <span>全员系统公告</span>
                        <span className="text-[10px] text-amber-400/60 font-normal ml-auto font-mono">
                          {msg.created_at}
                        </span>
                      </div>
                      <p className="text-xs text-amber-100 whitespace-pre-wrap leading-relaxed">
                        {msg.content}
                      </p>
                    </div>
                  </div>
                );
              }

              if (msg.is_from_me) {
                return (
                  <div key={msg.id} className="flex flex-col items-end">
                    <div className="flex items-end gap-1.5 max-w-[85%]">
                      <div className="bg-gradient-to-br from-purple-600 to-indigo-600 text-white text-xs px-3.5 py-2.5 rounded-2xl rounded-tr-xs shadow-md whitespace-pre-wrap leading-relaxed break-words">
                        {msg.content}
                      </div>
                    </div>
                    <span className="text-[10px] text-slate-500 font-mono mt-1 mr-1">
                      {msg.created_at}
                    </span>
                  </div>
                );
              }

              return (
                <div key={msg.id} className="flex flex-col items-start">
                  <div className="flex items-start gap-2 max-w-[85%]">
                    <div className="w-7 h-7 rounded-lg bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-300 shrink-0 mt-0.5" title="管理员">
                      <ShieldCheck className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5 mb-0.5">
                        <span className="text-[11px] font-bold text-amber-300">管理员</span>
                      </div>
                      <div className="bg-slate-800/90 border border-white/10 text-slate-200 text-xs px-3.5 py-2.5 rounded-2xl rounded-tl-xs shadow-md whitespace-pre-wrap leading-relaxed break-words">
                        {msg.content}
                      </div>
                      <span className="text-[10px] text-slate-500 font-mono block mt-1 ml-1">
                        {msg.created_at}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Error banner if any */}
        {errorMsg && (
          <div className="px-4 py-1.5 bg-red-500/10 border-t border-red-500/20 text-red-300 text-[11px] text-center">
            {errorMsg}
          </div>
        )}

        {/* Input Bar */}
        <form onSubmit={handleSend} className="p-3 bg-slate-900/95 border-t border-white/10 flex gap-2 items-center shrink-0">
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder="输入您想对管理员说的话... (Enter 发送)"
            disabled={sending}
            maxLength={2000}
            className="flex-1 bg-slate-800/80 border border-white/10 focus:border-purple-500 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none transition-colors"
          />
          <button
            type="submit"
            disabled={!inputText.trim() || sending}
            className="px-4 py-2.5 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 disabled:opacity-40 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-md shadow-purple-600/30 transition-all cursor-pointer active:scale-95 shrink-0"
          >
            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            <span>发送</span>
          </button>
        </form>

      </div>
    </div>
  );
};
