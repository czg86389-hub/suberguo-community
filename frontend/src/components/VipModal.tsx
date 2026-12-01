import React, { useState } from 'react';
import { Crown, Sparkles, Check, AlertCircle, X, Clock, ArrowRight, ShieldCheck } from 'lucide-react';
import { User } from '../types';
import { apiInvitation } from '../api';

interface VipModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  onSuccess: (updatedUser?: User) => void;
}

export const VipModal: React.FC<VipModalProps> = ({
  isOpen,
  onClose,
  user,
  onSuccess,
}) => {
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const isAdmin = user?.role === 'admin';
  const isVip = user?.is_vip || isAdmin;

  const handleRedeem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) {
      setError('请输入会员邀请码');
      return;
    }

    setLoading(true);
    setError(null);
    setSuccessMsg(null);

    try {
      const res = await apiInvitation.redeem(code.trim());
      setSuccessMsg(res.message || '🎉 会员兑换成功！');
      setCode('');
      if (res.user) {
        onSuccess(res.user);
      } else {
        onSuccess();
      }
    } catch (err: any) {
      setError(err.message || '兑换失败，请检查邀请码是否有效');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
      <div 
        className="relative w-full max-w-md bg-slate-900 border border-purple-500/30 rounded-2xl p-6 shadow-2xl shadow-purple-950/50 overflow-hidden text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Background glow decoration */}
        <div className="absolute -top-24 -right-24 w-48 h-48 bg-purple-600/20 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -left-24 w-48 h-48 bg-brand-600/20 rounded-full blur-3xl pointer-events-none" />

        {/* Close Button */}
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Header */}
        <div className="flex items-center gap-3 mb-5">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-purple-600 to-indigo-500 p-0.5 shadow-lg shadow-purple-600/30 flex items-center justify-center">
            <div className="w-full h-full bg-slate-900/60 rounded-[14px] flex items-center justify-center backdrop-blur-sm">
              <Crown className="w-6 h-6 text-amber-300" />
            </div>
          </div>
          <div>
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              <span>会员特权中心</span>
              {isAdmin && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-400/20 border border-amber-400/40 text-amber-300 font-semibold">
                  超级管理员
                </span>
              )}
            </h2>
            <p className="text-xs text-slate-400">无限创作 · 高清渲染 · 独享专属算力通道</p>
          </div>
        </div>

        {/* Current VIP Status Card */}
        <div className="mb-5 p-4 rounded-xl bg-slate-950/70 border border-white/10 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-400">当前账号状态</span>
            <span className={`font-semibold px-2 py-0.5 rounded-md text-[11px] ${
              isAdmin
                ? 'bg-amber-500/15 border border-amber-500/30 text-amber-300'
                : isVip
                ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-300'
                : 'bg-red-500/15 border border-red-500/30 text-red-400'
            }`}>
              {isAdmin ? '👑 永久管理员' : isVip ? '⚡ VIP 会员畅享中' : '⚠️ 会员已到期 / 未开通'}
            </span>
          </div>

          <div className="flex items-center justify-between text-xs pt-1 border-t border-white/5">
            <span className="text-slate-400 flex items-center gap-1">
              <Clock className="w-3.5 h-3.5 text-slate-500" />
              <span>会员有效期</span>
            </span>
            <span className="font-mono font-medium text-slate-200">
              {isAdmin ? '永久无限使用' : (user?.vip_expires_at || '未激活')}
            </span>
          </div>

          {!isAdmin && isVip && user?.vip_remaining_label && (
            <div className="text-[11px] text-right text-emerald-400 font-medium">
              ({user.vip_remaining_label})
            </div>
          )}
        </div>

        {/* Privileges List */}
        <div className="mb-5 space-y-2 text-xs">
          <div className="text-slate-400 font-medium mb-1.5 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-purple-400" />
            <span>VIP 会员独享权益</span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-slate-300 text-[11px]">
            <div className="flex items-center gap-1.5 p-2 rounded-lg bg-white/[0.02] border border-white/5">
              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>生图/生视频无限畅用</span>
            </div>
            <div className="flex items-center gap-1.5 p-2 rounded-lg bg-white/[0.02] border border-white/5">
              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>产品自动视频成片</span>
            </div>
            <div className="flex items-center gap-1.5 p-2 rounded-lg bg-white/[0.02] border border-white/5">
              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>免扣除算力点数</span>
            </div>
            <div className="flex items-center gap-1.5 p-2 rounded-lg bg-white/[0.02] border border-white/5">
              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>独享高优先级并发</span>
            </div>
          </div>
        </div>

        {/* Redeem Invitation Code Form */}
        <form onSubmit={handleRedeem} className="space-y-3">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-amber-300" />
              <span>输入会员邀请码 / 续期卡密</span>
            </label>
            <div className="relative">
              <input
                type="text"
                placeholder="例如: VIP-XXXX-YYYY"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                className="w-full bg-slate-950/80 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white font-mono placeholder:text-slate-500 focus:outline-none focus:border-purple-500 uppercase tracking-wider transition-all"
                disabled={loading}
              />
            </div>
            <span className="text-[10px] text-slate-500">
              支持1天、3天、7天、15天、30天等多种时长邀请码，有效期自动顺延累加
            </span>
          </div>

          {error && (
            <div className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs flex items-center gap-2 animate-in fade-in">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center gap-2 animate-in fade-in">
              <Check className="w-4 h-4 shrink-0 text-emerald-400" />
              <span>{successMsg}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading || !code.trim()}
            className="w-full py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-bold text-xs shadow-lg shadow-purple-600/30 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed active:scale-95"
          >
            {loading ? (
              <span>正在激活中...</span>
            ) : (
              <>
                <span>立即激活 / 续期会员</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
};
