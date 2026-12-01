import React, { useState, useEffect, useCallback, useRef } from 'react';
import { MessageSquare, X } from 'lucide-react';
import { Navbar } from './components/Navbar';
import { ImageStudio } from './components/ImageStudio';
import { VideoStudio } from './components/VideoStudio';
import { VideoEditor } from './components/VideoEditor';
import { Gallery } from './components/Gallery';
import { AdminPanel } from './components/AdminPanel';
import { ChatStudio } from './components/ChatStudio';
import { AuthModal } from './components/AuthModal';
import { ChangePasswordModal } from './components/ChangePasswordModal';
import { DirectMessageModal } from './components/DirectMessageModal';
import { VipModal } from './components/VipModal';
import { apiAuth, apiGenerate, removeToken, setToken, messageApi } from './api';
import { User } from './types';

export const App: React.FC = () => {
  const [currentTab, setCurrentTab] = useState<'chat' | 'image' | 'video' | 'editor' | 'gallery' | 'admin'>('chat');
  const [user, setUser] = useState<User | null>(null);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState(false);
  const [isVipModalOpen, setIsVipModalOpen] = useState(false);
  const [isDMOpen, setIsDMOpen] = useState(false);
  const [adminTab, setAdminTab] = useState<'overview' | 'users' | 'audit' | 'providers' | 'settings' | 'cdk' | 'invitation' | 'access' | 'messages'>('overview');
  const [unreadMessages, setUnreadMessages] = useState(0);
  const lastUnreadCountRef = useRef<number | null>(null);
  const [notificationToast, setNotificationToast] = useState<{ title: string; content: string } | null>(null);

  const checkUnreadMessages = useCallback(async () => {
    if (!user) {
      setUnreadMessages(0);
      lastUnreadCountRef.current = 0;
      return;
    }
    try {
      const res = await messageApi.getUnreadCount();
      const newCount = res.unread_count || 0;
      setUnreadMessages(newCount);

      const prevCount = lastUnreadCountRef.current;
      if (prevCount !== null && newCount > prevCount) {
        const diff = newCount - prevCount;
        if (user.role === 'admin') {
          setNotificationToast({
            title: '📬 收到用户新私信',
            content: `收到 ${diff} 条新的用户私信，点击前往查看`
          });
        } else {
          if (res.broadcast_unread && res.broadcast_unread > 0) {
            setNotificationToast({
              title: '📢 收到系统广播公告',
              content: res.latest_broadcast?.content || '管理员发布了新的系统公告，点击即可查看'
            });
          } else {
            setNotificationToast({
              title: '📬 管理员回复了您的私信',
              content: '管理员已向您发送了新消息，点击即可查看'
            });
          }
        }
      } else if (prevCount === null && newCount > 0 && user.role !== 'admin' && res.broadcast_unread && res.broadcast_unread > 0) {
        setNotificationToast({
          title: '📢 收到系统广播公告',
          content: res.latest_broadcast?.content || '您有未读的系统广播公告，点击前往查看'
        });
      }
      lastUnreadCountRef.current = newCount;
    } catch {}
  }, [user]);

  useEffect(() => {
    checkUnreadMessages();
    const interval = setInterval(checkUnreadMessages, 10000);
    return () => clearInterval(interval);
  }, [checkUnreadMessages]);

  useEffect(() => {
    if (notificationToast) {
      const timer = setTimeout(() => setNotificationToast(null), 8000);
      return () => clearTimeout(timer);
    }
  }, [notificationToast]);
  const [models, setModels] = useState<{ image_models: string[]; video_models: string[] }>({
    image_models: [],
    video_models: []
  });
  const [quotaCosts, setQuotaCosts] = useState<{ image_cost: number; video_cost: number }>({
    image_cost: 1,
    video_cost: 5
  });

  // Cross-tab transfer from Chat to Image / Video Studio
  const [imageInitialPrompt, setImageInitialPrompt] = useState<string>('');
  const [videoInitialImage, setVideoInitialImage] = useState<string | null>(null);
  const [videoInitialPrompt, setVideoInitialPrompt] = useState<string>('');
  const [imageModeModels, setImageModeModels] = useState({ textToImageModel: 'gpt-image-2', imageToImageModel: 'gpt-image-2' });

  const refreshUser = async () => {
    try {
      const u = await apiAuth.me();
      setUser(u);
    } catch {
      setUser(null);
    }
  };

  const loadModels = async () => {
    try {
      const m = await apiGenerate.getModels();
      setModels({
        image_models: m.image_models,
        video_models: m.video_models
      });
      if (m.image_quota_cost !== undefined && m.video_quota_cost !== undefined) {
        setQuotaCosts({
          image_cost: m.image_quota_cost,
          video_cost: m.video_quota_cost
        });
      }
      const legacy = m.force_image_model && m.force_image_model !== 'none' ? m.force_image_model : 'gpt-image-2';
      setImageModeModels({
        textToImageModel: m.text_to_image_model || legacy,
        imageToImageModel: m.image_to_image_model || legacy,
      });
    } catch {} finally {
      window.dispatchEvent(new CustomEvent('chat:reload-models'));
    }
  };

  useEffect(() => {
    if (currentTab === 'chat') {
      window.dispatchEvent(new CustomEvent('chat:reload-models'));
    } else if (currentTab === 'image' || currentTab === 'video') {
      loadModels();
    }
  }, [currentTab]);

  useEffect(() => {
    const handleReload = () => {
      loadModels();
    };
    window.addEventListener('generate:reload-models', handleReload);
    return () => window.removeEventListener('generate:reload-models', handleReload);
  }, []);

  useEffect(() => {
    // Check for OAuth callback parameters (?token=... or ?oauth_error=...)
    const params = new URLSearchParams(window.location.search);
    const urlToken = params.get('token');
    const oauthError = params.get('oauth_error');

    if (urlToken) {
      setToken(urlToken);
      window.history.replaceState({}, document.title, window.location.pathname);
      refreshUser();
    } else if (oauthError) {
      window.history.replaceState({}, document.title, window.location.pathname);
      alert(`登录提示: ${oauthError}`);
      refreshUser();
    } else {
      refreshUser();
    }
    loadModels();

    const handleUnauthorized = (e: any) => {
      const msg = e?.detail?.message || '您尚未登录或登录已失效，请重新登录';
      setUser(null);
      setIsAuthOpen(true);
      if (msg.includes('另一台设备') || msg.includes('下线')) {
        alert(msg);
      }
    };
    window.addEventListener('auth:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('auth:unauthorized', handleUnauthorized);
  }, []);

  // Reload available models whenever user authentication status or role changes
  useEffect(() => {
    loadModels();
  }, [user?.id, user?.role]);

  // Real-time user online presence heartbeat
  useEffect(() => {
    if (!user) return;

    // Send immediate heartbeat on mount / login
    apiAuth.heartbeat().catch(() => {});

    // Periodic heartbeat every 30 seconds
    const interval = setInterval(() => {
      apiAuth.heartbeat().catch(() => {});
    }, 30000);

    // Tab visibility change: immediately ping when tab becomes active again
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        apiAuth.heartbeat().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [user?.id]);

  const handleLogout = () => {
    apiAuth.logout().catch(() => {});
    removeToken();
    setUser(null);
    setCurrentTab('chat');
  };

  const handleSendToImage = (prompt: string) => {
    setImageInitialPrompt(prompt);
    setCurrentTab('image');
  };

  const handleSendToVideo = (imageUrl: string | null, prompt: string) => {
    setVideoInitialImage(imageUrl);
    setVideoInitialPrompt(prompt ? (prompt.startsWith('摄像机') ? prompt : `摄像机缓慢推移，自然动态: ${prompt}`) : '');
    setCurrentTab('video');
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#0b0f17] text-slate-100">
      {/* Top Navigation */}
      <Navbar
        currentTab={currentTab}
        onTabChange={setCurrentTab}
        user={user}
        imageCost={quotaCosts.image_cost}
        videoCost={quotaCosts.video_cost}
        onOpenAuth={() => setIsAuthOpen(true)}
        onOpenChangePassword={() => setIsChangePasswordOpen(true)}
        onOpenDirectMessage={() => {
          if (user?.role === 'admin') {
            setAdminTab('messages');
            setCurrentTab('admin');
          } else {
            setIsDMOpen(true);
          }
        }}
        unreadMessageCount={unreadMessages}
        onOpenVipModal={() => setIsVipModalOpen(true)}
        onLogout={handleLogout}
      />

      {/* Main Studio Views */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-2 sm:px-6 lg:px-8 py-2.5 sm:py-6 pb-20 xl:pb-6">

        <div className={currentTab === 'chat' ? 'block' : 'hidden'}>
          <ChatStudio
            userQuotaRemaining={user?.remaining_quota ?? 0}
            quotaCost={0}
            onRefreshUser={refreshUser}
            onSendToImage={handleSendToImage}
            onSendToVideo={handleSendToVideo}
          />
        </div>

        <div className={currentTab === 'image' ? 'block' : 'hidden'}>
          <ImageStudio
            models={models.image_models}
            userId={user?.id}
            textToImageModel={imageModeModels.textToImageModel}
            imageToImageModel={imageModeModels.imageToImageModel}
            userQuotaRemaining={user?.remaining_quota ?? 0}
            quotaCost={quotaCosts.image_cost}
            initialPrompt={imageInitialPrompt}
            onRefreshUser={refreshUser}
            onSendToVideo={(imgUrl, p) => handleSendToVideo(imgUrl, p)}
            onRequireAuth={() => setIsAuthOpen(true)}
          />
        </div>

        <div className={currentTab === 'video' ? 'block' : 'hidden'}>
          <VideoStudio
            models={models.video_models}
            userId={user?.id}
            userQuotaRemaining={user?.remaining_quota ?? 0}
            quotaCost={quotaCosts.video_cost}
            initialReferenceImage={videoInitialImage}
            initialPrompt={videoInitialPrompt}
            onRefreshUser={refreshUser}
            onRequireAuth={() => setIsAuthOpen(true)}
          />
        </div>

        <div className={currentTab === 'editor' ? 'block' : 'hidden'}>
          <VideoEditor
            onRefreshUser={refreshUser}
            onNavigateToGallery={() => setCurrentTab('gallery')}
          />
        </div>


        <div className={currentTab === 'gallery' ? 'block' : 'hidden'}>
          <Gallery isActive={currentTab === 'gallery'} onSendToVideo={handleSendToVideo} isAdmin={user?.role === 'admin'} />
        </div>

        {user?.role === 'admin' && (
          <div className={currentTab === 'admin' ? 'block' : 'hidden'}>
            <AdminPanel key={user.id} initialTab={adminTab} onSettingsUpdated={loadModels} />
          </div>
        )}
        <p className="mt-6 text-center text-xs text-slate-400">数据使用说明：对话、上传文件和生成记录保存在本站，管理员可查看。请勿提交个人敏感信息。</p>
      </main>

      {/* Footer (Hidden on small mobile to give clean native app feel) */}
      <footer className="w-full border-t border-white/5 py-4 text-center text-xs text-slate-500 hidden sm:block">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-2">
          <div>
            <span className="font-semibold text-slate-400">Suberguo AI</span> · 专属图片与视频视觉生成系统
          </div>
          <div className="text-[11px] text-slate-600">
            聚合多 OpenAI 兼容上游 · 每日额度安全守护
          </div>
        </div>
      </footer>

      {/* Direct Message Modal */}
      <DirectMessageModal
        isOpen={isDMOpen}
        onClose={() => setIsDMOpen(false)}
        user={user}
        onUnreadClear={() => {
          setUnreadMessages(0);
          lastUnreadCountRef.current = 0;
        }}
        onMessageSent={() => {
          setNotificationToast({
            title: '✅ 私信发送成功',
            content: '已送达管理员，管理员回复时将通过红点与弹窗提醒您！'
          });
        }}
      />

      {/* Auth Modal */}
      <AuthModal
        isOpen={isAuthOpen}
        onClose={() => setIsAuthOpen(false)}
        onSuccess={(newUser) => {
          setUser(newUser);
          loadModels();
        }}
      />

      {/* Change Password Modal */}
      <ChangePasswordModal
        isOpen={isChangePasswordOpen}
        onClose={() => setIsChangePasswordOpen(false)}
      />

      {/* VIP Modal */}
      <VipModal
        isOpen={isVipModalOpen}
        onClose={() => setIsVipModalOpen(false)}
        user={user}
        onSuccess={(updatedUser) => {
          if (updatedUser) setUser(updatedUser);
          refreshUser();
        }}
      />

      {/* Floating Notification Toast */}
      {notificationToast && (
        <div
          onClick={() => {
            setNotificationToast(null);
            if (user?.role === 'admin') {
              setAdminTab('messages');
              setCurrentTab('admin');
            } else {
              setIsDMOpen(true);
            }
          }}
          className="fixed top-16 right-3 sm:right-6 z-[100] max-w-sm w-[90%] sm:w-auto bg-[#161c28]/95 border border-purple-500/50 shadow-2xl shadow-purple-950/60 rounded-2xl p-3.5 backdrop-blur-md text-white animate-in slide-in-from-top-3 flex items-center justify-between gap-3 cursor-pointer hover:border-purple-400 transition-all active:scale-95"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-purple-500/20 border border-purple-500/40 flex items-center justify-center text-purple-400 shrink-0 animate-bounce">
              <MessageSquare className="w-4 h-4" />
            </div>
            <div>
              <div className="text-xs font-bold text-purple-300">{notificationToast.title}</div>
              <div className="text-[11px] text-slate-300 line-clamp-1">{notificationToast.content}</div>
            </div>
          </div>
          <button
            onClick={(e) => {
              e.stopPropagation();
              setNotificationToast(null);
            }}
            className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};

export default App;
