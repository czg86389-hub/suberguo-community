import React, { useState, useEffect } from 'react';
import { Sparkles, X, AlertCircle } from 'lucide-react';
import { apiAuth, setToken } from '../api';
import { User } from '../types';
import { RegistrationChallenge } from './RegistrationChallenge';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (user: User) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({ isOpen, onClose, onSuccess }) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [inviteRequired, setInviteRequired] = useState(true);
  const [inviteCode, setInviteCode] = useState('');
  const [humanToken, setHumanToken] = useState('');
  const [challengeAttempt, setChallengeAttempt] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [linuxdoEnabled, setLinuxdoEnabled] = useState(false);
  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    setLinuxdoEnabled(false);
    fetch('/api/auth/linuxdo/config', { signal: controller.signal })
      .then(r => r.ok ? r.json() : null)
      .then(cfg => { if (!controller.signal.aborted) setLinuxdoEnabled(cfg?.enabled === true); })
      .catch(() => {});
    return () => controller.abort();
  }, [isOpen]);
  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password.trim()) {
      setError('请填写用户名和密码');
      return;
    }

    if (mode === 'register' && inviteRequired && !inviteCode.trim()) {
      setError('平台实行邀请注册制，请输入论坛专属注册邀请码');
      return;
    }

    if (mode === 'register' && !humanToken) {
      setError('请先完成人机验证');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      if (mode === 'login') {
        const res = await apiAuth.login({ username: username.trim(), password });
        setToken(res.access_token);
        onSuccess(res.user);
      } else {
        const res = await apiAuth.register({ 
          username: username.trim(), 
          password,
          invite_code: inviteCode.trim().toUpperCase(),
          turnstile_token: humanToken
        });
        setToken(res.access_token);
        onSuccess(res.user);
      }
      onClose();
    } catch (err: any) {
      setError(err.message || '操作失败');
    } finally {
      setLoading(false);
      if (mode === 'register') {
        setHumanToken('');
        setChallengeAttempt(n => n + 1);
      }
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="glass-panel rounded-xl sm:rounded-2xl max-w-sm w-full p-4 sm:p-6 shadow-2xl space-y-4 sm:space-y-5 relative max-h-[90dvh] overflow-y-auto">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-white transition-colors"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Logo & Title */}
        <div className="text-center space-y-1">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-brand-600 to-indigo-500 flex items-center justify-center shadow-lg shadow-brand-500/25 mx-auto">
            <Sparkles className="w-5 h-5 text-white" />
          </div>
          <h3 className="text-base font-bold text-white tracking-wide">
            {mode === 'login' ? '登录 Suberguo AI' : '开启创作者之旅'}
          </h3>
          <p className="text-xs text-slate-400">
            {mode === 'login' ? '登录以继续创作与使用您的每日额度' : '注册即享每日专属免费视觉创作额度'}
          </p>
        </div>

        {/* Mode Switcher */}
        <div className="flex bg-slate-900/80 p-1 rounded-xl border border-white/5 text-xs font-semibold">
          <button
            type="button"
            onClick={() => { setMode('login'); setError(null); }}
            className={`flex-1 py-1.5 rounded-lg transition-all ${
              mode === 'login' ? 'bg-brand-600 text-white shadow-sm' : 'text-slate-400 hover:text-white'
            }`}
          >
            账号登录
          </button>
          <button
            type="button"
            onClick={() => { setMode('register'); setError(null); }}
            className={`flex-1 py-1.5 rounded-lg transition-all ${
              mode === 'register' ? 'bg-brand-600 text-white shadow-sm' : 'text-slate-400 hover:text-white'
            }`}
          >
            新用户注册
          </button>
        </div>

        

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          <div className="space-y-1">
            <label className="text-slate-300 font-medium">用户名</label>
            <input
              type="text"
              placeholder="请输入您的用户名"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full bg-slate-900/90 border border-white/10 rounded-xl p-2.5 text-white focus:outline-none focus:border-brand-500"
              required
            />
          </div>

          <div className="space-y-1">
            <label className="text-slate-300 font-medium">密码</label>
            <input
              type="password"
              placeholder="请输入密码（至少6位）"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full bg-slate-900/90 border border-white/10 rounded-xl p-2.5 text-white focus:outline-none focus:border-brand-500"
              required
            />
          </div>

          {mode === 'register' && inviteRequired && (
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-slate-300 font-medium">论坛注册邀请码</label>
                <span className="text-[10px] text-amber-400 font-medium">必填 · 专属邀请制</span>
              </div>
              <input
                type="text"
                placeholder="请输入专属邀请码，如 INV-XXXX-XXXX"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                className="w-full bg-slate-900/90 border border-amber-500/30 focus:border-amber-400 rounded-xl p-2.5 text-amber-300 font-mono text-xs uppercase placeholder:normal-case placeholder:font-sans placeholder-slate-500 focus:outline-none"
                required
              />
            </div>
          )}

          {mode === 'register' && <RegistrationChallenge key={challengeAttempt} onToken={setHumanToken} onInviteMode={setInviteRequired} />}

          {error && (
            <div className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 text-red-400" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading || (mode === 'register' && !humanToken)}
            className="w-full py-2.5 rounded-xl bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 text-white font-bold shadow-md shadow-brand-600/30 transition-all text-xs disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {loading ? '请稍候...' : mode === 'login' ? '立即登录' : '立即注册并领取额度'}
          </button>
          <p className="text-xs text-slate-400">数据使用说明：站点会保存创作记录；提交给模型的内容会发送到管理员配置的服务商。</p>
        </form>

        {/* Third-party OAuth Logins */}
        {linuxdoEnabled && <div className="space-y-2.5 pt-1">
          <div className="relative flex py-1 items-center">
            <div className="flex-grow border-t border-white/10"></div>
            <span className="flex-shrink mx-2 text-[11px] text-slate-500 font-medium">或快捷登录</span>
            <div className="flex-grow border-t border-white/10"></div>
          </div>

          <a
            href="/api/auth/linuxdo/login"
            className="w-full py-2.5 px-4 rounded-xl bg-slate-900/90 hover:bg-slate-800/90 border border-amber-500/20 hover:border-amber-400/40 text-slate-200 hover:text-white font-medium shadow-sm transition-all text-xs flex items-center justify-center gap-2 group cursor-pointer"
          >
            <div className="w-5 h-5 rounded-full bg-[#1b2230] border border-amber-400/40 flex items-center justify-center text-[10px] font-black text-amber-400 font-mono group-hover:scale-110 transition-transform">
              L
            </div>
            <span>使用 <strong className="text-amber-300 group-hover:text-amber-200">LINUX DO</strong> 账号一键登录</span>
          </a>
        </div>}

      </div>
    </div>
  );
};
