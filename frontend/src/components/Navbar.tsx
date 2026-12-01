import React, { useState, useRef, useEffect } from 'react';
import { 
  Sparkles, Image as ImageIcon, Video, FolderHeart, ShieldCheck, 
  LogOut, User as UserIcon, Zap, KeyRound, MessageSquare, ChevronDown, X,
  Scissors, Crown
} from 'lucide-react';
import { User } from '../types';

interface NavbarProps {
  currentTab: 'chat' | 'image' | 'video' | 'editor' | 'gallery' | 'admin';
  onTabChange: (tab: 'chat' | 'image' | 'video' | 'editor' | 'gallery' | 'admin') => void;
  user: User | null;
  imageCost?: number;
  videoCost?: number;
  chatCost?: number;
  onOpenAuth: () => void;
  onOpenChangePassword?: () => void;
  onOpenVipModal?: () => void;
  onOpenDirectMessage?: () => void;
  unreadMessageCount?: number;
  onLogout: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentTab,
  onTabChange,
  user,
  imageCost = 1,
  videoCost = 5,
  chatCost = 0,
  onOpenAuth,
  onOpenChangePassword,
  onOpenVipModal,
  onOpenDirectMessage,
  unreadMessageCount = 0,
  onLogout
}) => {
  const [isMobileUserMenuOpen, setIsMobileUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const dailyRemaining = user ? (user.daily_remaining ?? Math.max(0, user.daily_quota - user.used_quota_today)) : 0;
  const bonusQuota = user?.bonus_quota || 0;

  // Close menu on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      const isInsideTrigger = userMenuRef.current && userMenuRef.current.contains(target);
      const isInsidePopover = popoverRef.current && popoverRef.current.contains(target);
      
      if (!isInsideTrigger && !isInsidePopover) {
        setIsMobileUserMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside, { passive: true });
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, []);

  return (
    <>
      {/* ==================== TOP NAVIGATION HEADER ==================== */}
      <header className="sticky top-0 z-40 w-full border-b border-white/10 bg-[#0b0f17]/90 backdrop-blur-md">
        <div className="w-full max-w-[1550px] mx-auto px-3 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-3">
          
          {/* Brand Logo */}
          <div 
            className="flex items-center gap-2 sm:gap-3 cursor-pointer shrink-0" 
            onClick={() => onTabChange('chat')}
          >
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-tr from-brand-600 to-indigo-500 flex items-center justify-center shadow-lg shadow-brand-500/25">
              <Sparkles className="w-4 h-4 sm:w-5 sm:h-5 text-white animate-pulse" />
            </div>
            <div>
              <span className="font-extrabold text-base sm:text-lg tracking-tight bg-gradient-to-r from-white via-slate-100 to-brand-300 bg-clip-text text-transparent">
                Suberguo AI
              </span>
              <span className="hidden 2xl:inline-block ml-2 text-[10px] sm:text-xs px-2 py-0.5 rounded-full bg-brand-500/10 text-brand-400 border border-brand-500/20 font-medium">
                视觉工坊
              </span>
            </div>
          </div>

          {/* Desktop Navigation Tabs (Hidden on Mobile) */}
          <nav aria-label="主导航" className="hidden xl:flex min-w-0 overflow-x-auto whitespace-nowrap items-center gap-1 p-1 rounded-xl bg-slate-900/60 border border-white/5 [&>button]:shrink-0">
            <button
              onClick={() => onTabChange('chat')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-all ${
                currentTab === 'chat'
                  ? 'bg-brand-600 text-white shadow-md shadow-brand-600/30'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'
              }`}
            >
              <MessageSquare className="w-4 h-4" />
              <span>AI 对话</span>
            </button>

            <button
              onClick={() => onTabChange('image')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-all ${
                currentTab === 'image'
                  ? 'bg-brand-600 text-white shadow-md shadow-brand-600/30'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'
              }`}
            >
              <ImageIcon className="w-4 h-4" />
              <span>图片工坊</span>
            </button>

            <button
              onClick={() => onTabChange('video')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-all ${
                currentTab === 'video'
                  ? 'bg-brand-600 text-white shadow-md shadow-brand-600/30'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'
              }`}
            >
              <Video className="w-4 h-4" />
              <span>视频工坊</span>
            </button>

            <button
              onClick={() => onTabChange('editor')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-all ${
                currentTab === 'editor'
                  ? 'bg-brand-600 text-white shadow-md shadow-brand-600/30'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'
              }`}
            >
              <Scissors className="w-4 h-4" />
              <span>视频剪辑</span>
            </button>

            <button
              onClick={() => onTabChange('gallery')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-all ${
                currentTab === 'gallery'
                  ? 'bg-brand-600 text-white shadow-md shadow-brand-600/30'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'
              }`}
            >
              <FolderHeart className="w-4 h-4" />
              <span>作品画廊</span>
            </button>

            {user && user.role === 'admin' && (
              <button
                onClick={() => onTabChange('admin')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-all ${
                  currentTab === 'admin'
                    ? 'bg-purple-600 text-white shadow-md shadow-purple-600/30'
                    : 'text-slate-400 hover:text-purple-300 hover:bg-purple-500/10'
                }`}
              >
                <ShieldCheck className="w-4 h-4" />
                <span>管理后台</span>
              </button>
            )}
          </nav>

          {/* User Section & Quota */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0" ref={userMenuRef}>
            {user ? (
              <>
                {/* Desktop VIP Status Pill */}
                {user.role === 'admin' ? (
                  <button
                    onClick={onOpenVipModal}
                    className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-amber-500/20 to-purple-500/20 hover:from-amber-500/30 hover:to-purple-500/30 border border-amber-500/40 text-amber-300 hover:text-amber-200 text-xs font-bold shadow-sm transition-all cursor-pointer active:scale-95 shrink-0"
                    title="超级管理员 · 拥有全站永久无限使用权限（点击查看特权）"
                  >
                    <Crown className="w-3.5 h-3.5 text-amber-400 fill-amber-400 shrink-0" />
                    <span>永久管理员 · 无限使用</span>
                  </button>
                ) : user.is_vip ? (
                  <button
                    onClick={onOpenVipModal}
                    className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-emerald-500/15 to-indigo-500/15 hover:from-emerald-500/25 hover:to-indigo-500/25 border border-emerald-500/30 text-emerald-300 hover:text-emerald-200 text-xs font-bold shadow-sm transition-all cursor-pointer active:scale-95 shrink-0"
                    title={`VIP 会员有效至: ${user.vip_expires_at || '有效'}\n点击查看会员详情或输入邀请码续期`}
                  >
                    <Zap className="w-3.5 h-3.5 text-emerald-400 fill-emerald-400 shrink-0" />
                    <span>VIP 会员 · {user.vip_remaining_label || '无限畅用'}</span>
                  </button>
                ) : (
                  <button
                    onClick={onOpenVipModal}
                    className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/40 text-red-300 hover:text-red-200 text-xs font-bold shadow-sm transition-all cursor-pointer active:scale-95 shrink-0"
                    title="会员已到期，点击输入邀请码激活"
                  >
                    <Zap className="w-3.5 h-3.5 text-red-400 shrink-0 animate-pulse" />
                    <span>会员已到期 · 点击激活</span>
                  </button>
                )}

                {/* Mobile VIP Badge (Compact) */}
                <button 
                  onClick={() => setIsMobileUserMenuOpen((prev) => !prev)}
                  className={`flex md:hidden items-center gap-1 px-2.5 py-1 rounded-full text-xs shadow-sm cursor-pointer active:scale-95 transition-transform shrink-0 ${
                    user.role === 'admin'
                      ? 'bg-amber-500/20 border border-amber-500/40 text-amber-300'
                      : user.is_vip
                      ? 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-300'
                      : 'bg-red-500/20 border border-red-500/40 text-red-300 animate-pulse'
                  }`}
                >
                  {user.role === 'admin' ? (
                    <Crown className="w-3 h-3 text-amber-400 fill-amber-400" />
                  ) : (
                    <Zap className="w-3 h-3 text-emerald-400 fill-emerald-400" />
                  )}
                  <span className="font-bold text-[11px]">
                    {user.role === 'admin' ? '管理员' : user.is_vip ? 'VIP' : '已到期'}
                  </span>
                </button>

                {/* Direct Message Button - Visible on both Mobile & Desktop */}
                {onOpenDirectMessage && (
                  <button
                    onClick={onOpenDirectMessage}
                    className="relative flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-xl bg-purple-500/15 hover:bg-purple-500/25 border border-purple-500/40 text-purple-300 hover:text-purple-200 text-xs font-semibold shadow-sm transition-all cursor-pointer active:scale-95 shrink-0"
                    title={user?.role === 'admin' ? '用户私信管理' : '私信管理员'}
                  >
                    <MessageSquare className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                    <span className="hidden sm:inline">{user?.role === 'admin' ? '用户私信' : '私信管理员'}</span>
                    <span className="inline sm:hidden">私信</span>
                    {unreadMessageCount > 0 && (
                      <span className="min-w-[16px] h-4 px-1 bg-red-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center animate-pulse">
                        {unreadMessageCount > 99 ? '99+' : unreadMessageCount}
                      </span>
                    )}
                  </button>
                )}

                {/* Desktop User Avatar & Actions */}
                <div className="hidden md:flex items-center gap-1.5 shrink-0">
                  <div className="w-7 h-7 rounded-full bg-slate-800 border border-white/10 flex items-center justify-center text-slate-300 font-semibold text-xs shrink-0">
                    {user.username.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="hidden 2xl:block text-left text-xs leading-tight">
                    <div className="font-medium text-slate-200 truncate max-w-[90px]">{user.username}</div>
                    <div className="text-[10px] text-brand-400">
                      {user.role === 'admin' ? '管理员' : '创作者'}
                    </div>
                  </div>

                  {onOpenChangePassword && (
                    <button
                      onClick={onOpenChangePassword}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-purple-300 hover:bg-purple-500/10 transition-colors ml-1"
                      title="修改我的登录密码"
                    >
                      <KeyRound className="w-4 h-4" />
                    </button>
                  )}

                  <button
                    onClick={onLogout}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/10 transition-colors ml-1"
                    title="退出登录"
                  >
                    <LogOut className="w-4 h-4" />
                  </button>
                </div>

                {/* Mobile Avatar Button (Toggles dropdown) */}
                <button
                  onClick={() => setIsMobileUserMenuOpen((prev) => !prev)}
                  className="md:hidden flex items-center gap-1 p-1 rounded-full bg-slate-800/80 border border-white/10 active:scale-95 transition-transform"
                >
                  <div className="w-7 h-7 rounded-full bg-gradient-to-tr from-brand-600 to-indigo-600 flex items-center justify-center text-white font-bold text-[11px]">
                    {user.username.slice(0, 2).toUpperCase()}
                  </div>
                  <ChevronDown className="w-3 h-3 text-slate-400 mr-0.5" />
                </button>
              </>
            ) : (
              <div className="flex items-center gap-2">
                <a
                  href="/api/auth/linuxdo/login"
                  className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 sm:py-2 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-amber-500/30 hover:border-amber-400/50 text-amber-300 hover:text-amber-200 text-xs font-semibold shadow-sm transition-all"
                  title="使用 LINUX DO 账号一键授权登录"
                >
                  <div className="w-4 h-4 rounded-full bg-amber-400/20 text-amber-400 flex items-center justify-center text-[9px] font-black font-mono">
                    L
                  </div>
                  <span>LINUX DO 登录</span>
                </a>
                <button
                  onClick={onOpenAuth}
                  className="flex items-center gap-1.5 px-3 py-1.5 sm:px-4 sm:py-2 rounded-xl bg-brand-600 hover:bg-brand-500 text-white text-xs sm:text-sm font-semibold shadow-md shadow-brand-600/30 transition-all hover:scale-[1.02]"
                >
                  <UserIcon className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  <span>登录/注册</span>
                </button>
              </div>
            )}
          </div>

        </div>

        {/* Mobile User Dropdown Popover */}
        {isMobileUserMenuOpen && user && (
          <div 
            ref={popoverRef}
            className="md:hidden absolute top-14 right-3 w-64 glass-panel bg-[#0d121d]/95 border border-white/15 rounded-2xl shadow-2xl p-4 z-50 animate-in fade-in slide-in-from-top-2 duration-150 space-y-3"
          >
            <div className="flex items-center justify-between pb-3 border-b border-white/10">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-brand-600 to-indigo-600 flex items-center justify-center text-white font-bold text-xs shadow-md">
                  {user.username.slice(0, 2).toUpperCase()}
                </div>
                <div>
                  <div className="font-bold text-sm text-white">{user.username}</div>
                  <div className="text-[10px] text-brand-400 font-medium">
                    {user.role === 'admin' ? '系统管理员' : '创作者'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsMobileUserMenuOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* VIP Status Card */}
            <div className="p-3 rounded-xl bg-slate-900/90 border border-purple-500/20 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-medium text-slate-300">
                  {user.role === 'admin' ? (
                    <Crown className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                  ) : (
                    <Zap className="w-3.5 h-3.5 text-emerald-400 fill-emerald-400" />
                  )}
                  会员身份
                </span>
                <span className={`text-[11px] font-bold px-2 py-0.5 rounded ${
                  user.role === 'admin'
                    ? 'bg-amber-500/20 text-amber-300'
                    : user.is_vip
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-red-500/20 text-red-300'
                }`}>
                  {user.role === 'admin' ? '永久管理员' : user.is_vip ? 'VIP 会员' : '已到期'}
                </span>
              </div>
              
              <div className="pt-2 border-t border-white/5 space-y-1 text-[11px]">
                <div className="text-slate-400 text-[10px]">会员有效期至</div>
                <div className="font-mono font-bold text-slate-200">
                  {user.role === 'admin' ? '永久有效 (全功能无限使用)' : (user.vip_expires_at || '未激活')}
                </div>
                {user.is_vip && user.vip_remaining_label && user.role !== 'admin' && (
                  <div className="text-[10px] text-emerald-400 font-medium">
                    ({user.vip_remaining_label})
                  </div>
                )}
              </div>

              {onOpenVipModal && (
                <button
                  type="button"
                  onClick={() => {
                    setIsMobileUserMenuOpen(false);
                    onOpenVipModal();
                  }}
                  className="w-full mt-2 py-2 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-bold text-xs shadow-md shadow-purple-600/30 flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                >
                  <Crown className="w-3.5 h-3.5 text-amber-300" />
                  <span>会员特权中心 / 兑换续期</span>
                </button>
              )}
            </div>

            {/* Direct Message in Mobile Menu */}
            {onOpenDirectMessage && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsMobileUserMenuOpen(false);
                  onOpenDirectMessage();
                }}
                className="w-full flex items-center justify-between p-2.5 rounded-xl bg-purple-500/15 hover:bg-purple-500/25 border border-purple-500/30 text-purple-300 text-xs font-bold active:scale-[0.98] transition-transform cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <MessageSquare className="w-3.5 h-3.5 text-purple-400" />
                  <span>{user?.role === 'admin' ? '用户私信管理' : '私信管理员'}</span>
                </span>
                {unreadMessageCount > 0 ? (
                  <span className="px-2 py-0.5 bg-red-500 text-white text-[10px] font-bold rounded-full animate-pulse">
                    {unreadMessageCount} 条未读
                  </span>
                ) : (
                  <span className="text-[10px] text-purple-400/80">发送私信 →</span>
                )}
              </button>
            )}

            {/* Actions */}
            <div className="space-y-1.5 pt-1">
              {onOpenChangePassword && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsMobileUserMenuOpen(false);
                    onOpenChangePassword();
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs text-slate-300 hover:text-white hover:bg-white/5 active:bg-white/10 transition-colors text-left cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5 text-purple-400" />
                  <span>修改我的登录密码</span>
                </button>
              )}

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsMobileUserMenuOpen(false);
                  onLogout();
                }}
                className="w-full flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs text-red-400 hover:text-red-300 hover:bg-red-500/10 active:bg-red-500/20 transition-colors text-left cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>退出登录</span>
              </button>
            </div>
          </div>
        )}
      </header>

      {/* ==================== MOBILE BOTTOM DOCK NAV BAR ==================== */}
      {/* Fixed bottom navigation for iPhone & Android screen ergonomics */}
      <div className="xl:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#090d15]/95 backdrop-blur-xl border-t border-white/10 px-2 py-1.5 flex items-center justify-around shadow-2xl safe-area-bottom">
        <button
          onClick={() => onTabChange('chat')}
          className={`flex flex-col items-center justify-center flex-1 py-1 rounded-xl transition-all ${
            currentTab === 'chat'
              ? 'text-brand-400 bg-brand-500/10 font-bold'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <MessageSquare className="w-5 h-5 mb-0.5" />
          <span className="text-[10px]">对话</span>
        </button>

        <button
          onClick={() => onTabChange('image')}
          className={`flex flex-col items-center justify-center flex-1 py-1 rounded-xl transition-all ${
            currentTab === 'image'
              ? 'text-brand-400 bg-brand-500/10 font-bold'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <ImageIcon className="w-5 h-5 mb-0.5" />
          <span className="text-[10px]">生图</span>
        </button>

        <button
          onClick={() => onTabChange('video')}
          className={`flex flex-col items-center justify-center flex-1 py-1 rounded-xl transition-all ${
            currentTab === 'video'
              ? 'text-brand-400 bg-brand-500/10 font-bold'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Video className="w-5 h-5 mb-0.5" />
          <span className="text-[10px]">做视频</span>
        </button>

        <button
          onClick={() => onTabChange('editor')}
          className={`flex flex-col items-center justify-center flex-1 py-1 rounded-xl transition-all ${
            currentTab === 'editor'
              ? 'text-brand-400 bg-brand-500/10 font-bold'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Scissors className="w-5 h-5 mb-0.5" />
          <span className="text-[10px]">剪辑</span>
        </button>

        <button
          onClick={() => onTabChange('gallery')}
          className={`flex flex-col items-center justify-center flex-1 py-1 rounded-xl transition-all ${
            currentTab === 'gallery'
              ? 'text-brand-400 bg-brand-500/10 font-bold'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <FolderHeart className="w-5 h-5 mb-0.5" />
          <span className="text-[10px]">画廊</span>
        </button>

        {user && user.role === 'admin' && (
          <button
            onClick={() => onTabChange('admin')}
            className={`flex flex-col items-center justify-center flex-1 py-1 rounded-xl transition-all ${
              currentTab === 'admin'
                ? 'text-purple-400 bg-purple-500/10 font-bold'
                : 'text-slate-400 hover:text-purple-300'
            }`}
          >
            <ShieldCheck className="w-5 h-5 mb-0.5" />
            <span className="text-[10px]">后台</span>
          </button>
        )}
      </div>
    </>
  );
};
